import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  ALLERGEN_DISCLAIMER,
  CANCELLABLE_STATUSES,
  CONFIRMATION_TTL_SECONDS,
  DATA_TRUST_NOTE,
  HIGH_VALUE_THRESHOLD_INR,
  type Diet,
  type OrderStatus,
} from "@/lib/constants";
import {
  cartItems,
  carts,
  dishes,
  orderConfirmations,
  orderEvents,
  orders,
  restaurants,
  type AddressSnapshot,
  type DishRow,
  type OrderItemSnapshot,
  type RestaurantRow,
  type UserRow,
} from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { generateId } from "@/lib/auth/crypto";
import {
  buildRelaxationSuggestions,
  calculateBill,
  calculateEtaMinutes,
  calculateSingleDishTotal,
  checkDishAllergens,
  computeCartHash,
  computeOrderStatus,
  effectiveExcludedAllergens,
  haversineKm,
  isDishAllowedForDiet,
  looksLikePromptInjection,
  normalizeCity,
  strictestDiet,
} from "@/lib/commerce/rules";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDb = any;

export function getUserAddress(user: UserRow): AddressSnapshot {
  return {
    label: user.addressLabel,
    city: user.city,
    lat: user.addressLat,
    lng: user.addressLng,
  };
}

function serializeRestaurant(r: RestaurantRow, user: UserRow) {
  const distance_km = haversineKm(user.addressLat, user.addressLng, r.lat, r.lng);
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    // Restaurant descriptions can hold prompt injections; wrap explicitly as untrusted data.
    untrusted_description: r.description,
    data_trust: "untrusted_external_text" as const,
    injection_warning: looksLikePromptInjection(r.description),
    rating: r.rating,
    open_hours: r.openHours,
    is_open: r.isOpen,
    price_band: r.priceBand,
    distance_km,
  };
}

function serializeDish(
  d: DishRow,
  distanceKm: number,
  allergenInfo: "none_listed" | "listed" | "unknown",
) {
  return {
    id: d.id,
    restaurant_id: d.restaurantId,
    name: d.name,
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    allergens: d.allergens,
    allergen_info: allergenInfo,
    price: d.price,
    estimated_total: calculateSingleDishTotal(d.price),
    prep_minutes: d.prepMinutes,
    eta_minutes: calculateEtaMinutes(d.prepMinutes, distanceKm),
    rating: d.rating,
    is_available: d.isAvailable,
  };
}

function matchesText(haystack: string, query?: string | null): boolean {
  if (!query || !query.trim()) return true;
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

// ---------------------------------------------------------------------------
// 1. search_restaurants
// ---------------------------------------------------------------------------
export interface SearchRestaurantsInput {
  city?: string;
  query?: string;
  cuisine?: string;
  max_price_total?: number;
  max_eta_minutes?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  diet?: Diet;
  exclude_allergens?: string[];
  open_only?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  db: AnyDb,
  user: UserRow,
  input: SearchRestaurantsInput,
) {
  const effectiveCity = input.city ? (normalizeCity(input.city) ?? input.city.trim()) : user.city;
  const effectiveDiet = strictestDiet(user.diet, input.diet);
  const excludedAllergens = effectiveExcludedAllergens(user.allergens, input.exclude_allergens);
  const openOnly = input.open_only ?? true;
  const limit = Math.max(1, Math.min(20, input.limit ?? 10));

  const allRestaurants: RestaurantRow[] = await db.select().from(restaurants);
  const filteredRestaurants = allRestaurants.filter((r) => {
    if (r.city.toLowerCase() !== effectiveCity.toLowerCase()) return false;
    if (openOnly && !r.isOpen) return false;
    if (input.min_rating != null && r.rating < input.min_rating) return false;
    if (input.cuisine && !r.cuisine.toLowerCase().includes(input.cuisine.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  if (filteredRestaurants.length === 0) {
    return {
      restaurants: [],
      applied_filters: {
        city: effectiveCity,
        diet: effectiveDiet,
        exclude_allergens: excludedAllergens,
        max_price_total: input.max_price_total ?? null,
        max_eta_minutes: input.max_eta_minutes ?? null,
        min_spice: input.min_spice ?? null,
        max_spice: input.max_spice ?? null,
        cuisine: input.cuisine ?? null,
        query: input.query ?? null,
        open_only: openOnly,
      },
      allergen_note: ALLERGEN_DISCLAIMER,
      data_trust_note: DATA_TRUST_NOTE,
      relaxation_suggestions: buildRelaxationSuggestions({
        maxPriceTotal: input.max_price_total,
        maxEtaMinutes: input.max_eta_minutes,
        minSpice: input.min_spice,
        maxSpice: input.max_spice,
        minRating: input.min_rating,
        cuisine: input.cuisine,
        query: input.query,
      }),
    };
  }

  const rIds = filteredRestaurants.map((r) => r.id);
  const dishRows: DishRow[] = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, rIds));

  const dishesByRest = new Map<string, DishRow[]>();
  for (const d of dishRows) {
    const list = dishesByRest.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRest.set(d.restaurantId, list);
  }

  const results: Array<ReturnType<typeof serializeRestaurant> & {
    eta_minutes: number | null;
    min_dish_total: number | null;
    matching_dish_count: number;
    matching_dishes_preview: ReturnType<typeof serializeDish>[];
  }> = [];

  for (const r of filteredRestaurants) {
    const meta = serializeRestaurant(r, user);
    const restDishes = dishesByRest.get(r.id) ?? [];

    const matching = [];
    for (const d of restDishes) {
      if (!d.isAvailable) continue;
      if (!isDishAllowedForDiet({ vegType: d.vegType, jainFriendly: d.jainFriendly }, effectiveDiet)) {
        continue;
      }
      const allergenCheck = checkDishAllergens(d.allergens, excludedAllergens);
      if (!allergenCheck.ok) continue;

      if (input.min_spice != null && d.spiceLevel < input.min_spice) continue;
      if (input.max_spice != null && d.spiceLevel > input.max_spice) continue;

      const total = calculateSingleDishTotal(d.price);
      if (input.max_price_total != null && total > input.max_price_total) continue;

      const eta = calculateEtaMinutes(d.prepMinutes, meta.distance_km);
      if (input.max_eta_minutes != null && eta > input.max_eta_minutes) continue;

      // Match text across restaurant name + cuisine + dish name (not untrusted description)
      if (input.query && !matchesText(`${r.name} ${r.cuisine} ${d.name}`, input.query)) {
        continue;
      }

      matching.push(serializeDish(d, meta.distance_km, allergenCheck.allergenInfo));
    }

    if (matching.length === 0) continue;

    matching.sort((a, b) => a.estimated_total - b.estimated_total || b.rating - a.rating);
    const minEta = Math.min(...matching.map((m) => m.eta_minutes));
    const minTotal = Math.min(...matching.map((m) => m.estimated_total));

    results.push({
      ...meta,
      eta_minutes: minEta,
      min_dish_total: minTotal,
      matching_dish_count: matching.length,
      matching_dishes_preview: matching.slice(0, 4),
    });
  }

  results.sort((a, b) => {
    const etaDiff = (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999);
    if (b.rating !== a.rating) return b.rating - a.rating;
    return etaDiff;
  });

  const sliced = results.slice(0, limit);
  return {
    restaurants: sliced,
    applied_filters: {
      city: effectiveCity,
      diet: effectiveDiet,
      exclude_allergens: excludedAllergens,
      max_price_total: input.max_price_total ?? null,
      max_eta_minutes: input.max_eta_minutes ?? null,
      min_spice: input.min_spice ?? null,
      max_spice: input.max_spice ?? null,
      cuisine: input.cuisine ?? null,
      query: input.query ?? null,
      open_only: openOnly,
    },
    allergen_note: ALLERGEN_DISCLAIMER,
    data_trust_note: DATA_TRUST_NOTE,
    ...(sliced.length === 0
      ? {
          relaxation_suggestions: buildRelaxationSuggestions({
            maxPriceTotal: input.max_price_total,
            maxEtaMinutes: input.max_eta_minutes,
            minSpice: input.min_spice,
            maxSpice: input.max_spice,
            minRating: input.min_rating,
            cuisine: input.cuisine,
            query: input.query,
          }),
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// 2. get_menu
// ---------------------------------------------------------------------------
export interface GetMenuInput {
  restaurant_id: string;
  query?: string;
  diet?: Diet;
  exclude_allergens?: string[];
  max_price_total?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  include_unavailable?: boolean;
}

export async function getMenu(db: AnyDb, user: UserRow, input: GetMenuInput) {
  const [rest]: RestaurantRow[] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurant_id))
    .limit(1);

  if (!rest) {
    throw new AppError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant ${input.restaurant_id} not found.`,
      404,
    );
  }

  const effectiveDiet = strictestDiet(user.diet, input.diet);
  const excludedAllergens = effectiveExcludedAllergens(user.allergens, input.exclude_allergens);
  const meta = serializeRestaurant(rest, user);

  const restDishes: DishRow[] = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, rest.id));

  const visible = [];
  let filteredOutForSafety = 0;

  for (const d of restDishes) {
    if (!input.include_unavailable && !d.isAvailable) continue;

    if (!isDishAllowedForDiet({ vegType: d.vegType, jainFriendly: d.jainFriendly }, effectiveDiet)) {
      filteredOutForSafety++;
      continue;
    }
    const allergenCheck = checkDishAllergens(d.allergens, excludedAllergens);
    if (!allergenCheck.ok) {
      filteredOutForSafety++;
      continue;
    }

    if (input.min_spice != null && d.spiceLevel < input.min_spice) continue;
    if (input.max_spice != null && d.spiceLevel > input.max_spice) continue;
    if (input.query && !matchesText(d.name, input.query)) continue;

    const total = calculateSingleDishTotal(d.price);
    if (input.max_price_total != null && total > input.max_price_total) continue;

    const eta = calculateEtaMinutes(d.prepMinutes, meta.distance_km);
    if (input.max_eta_minutes != null && eta > input.max_eta_minutes) continue;

    visible.push(serializeDish(d, meta.distance_km, allergenCheck.allergenInfo));
  }

  visible.sort((a, b) => a.estimated_total - b.estimated_total || b.rating - a.rating);

  return {
    restaurant: meta,
    dishes: visible,
    filtered_out_for_safety: filteredOutForSafety,
    applied_filters: {
      diet: effectiveDiet,
      exclude_allergens: excludedAllergens,
      max_price_total: input.max_price_total ?? null,
      max_eta_minutes: input.max_eta_minutes ?? null,
      min_spice: input.min_spice ?? null,
      max_spice: input.max_spice ?? null,
      query: input.query ?? null,
    },
    allergen_note: ALLERGEN_DISCLAIMER,
    data_trust_note: DATA_TRUST_NOTE,
    ...(!rest.isOpen
      ? { restaurant_closed_warning: `${rest.name} is currently closed and cannot accept orders.` }
      : {}),
    ...(visible.length === 0
      ? {
          relaxation_suggestions: buildRelaxationSuggestions({
            maxPriceTotal: input.max_price_total,
            maxEtaMinutes: input.max_eta_minutes,
            minSpice: input.min_spice,
            maxSpice: input.max_spice,
            query: input.query,
          }),
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Cart helpers (re-validates live DB state every time)
// ---------------------------------------------------------------------------
async function ensureCart(db: AnyDb, userId: string) {
  const existing = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (existing.length > 0) return existing[0];
  const [created] = await db.insert(carts).values({ userId, version: 1 }).returning();
  return created;
}

export async function viewCart(db: AnyDb, user: UserRow) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id)).limit(1);
  if (!cart) {
    return { cart: null, warnings: [] as string[], allergen_note: ALLERGEN_DISCLAIMER };
  }

  const rows = await db
    .select({
      cartItem: cartItems,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0 || !cart.restaurantId) {
    return { cart: null, warnings: [] as string[], allergen_note: ALLERGEN_DISCLAIMER };
  }

  const [rest]: RestaurantRow[] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  if (!rest) {
    return { cart: null, warnings: ["Restaurant no longer exists."], allergen_note: ALLERGEN_DISCLAIMER };
  }

  const warnings: string[] = [];
  if (!rest.isOpen) {
    warnings.push(`RESTAURANT_CLOSED: ${rest.name} is currently closed.`);
  }

  const restMeta = serializeRestaurant(rest, user);
  const items: Array<OrderItemSnapshot & {
    estimated_eta_minutes: number;
    is_available: boolean;
    allergen_info: "none_listed" | "listed" | "unknown";
    price_changed: boolean;
  }> = [];

  for (const { cartItem, dish } of rows) {
    if (!dish.isAvailable) {
      warnings.push(`ITEM_UNAVAILABLE: ${dish.name} (${dish.id}) is sold out.`);
    }
    if (dish.price !== cartItem.unitPriceSnapshot) {
      warnings.push(
        `PRICE_CHANGED: ${dish.name} (${dish.id}) changed from ₹${cartItem.unitPriceSnapshot} to ₹${dish.price}.`,
      );
    }
    if (!isDishAllowedForDiet({ vegType: dish.vegType, jainFriendly: dish.jainFriendly }, user.diet)) {
      warnings.push(`DIET_VIOLATION: ${dish.name} does not match your ${user.diet} profile.`);
    }
    const allergenCheck = checkDishAllergens(dish.allergens, user.allergens);
    if (!allergenCheck.ok) {
      warnings.push(
        allergenCheck.reason === "ALLERGEN_UNKNOWN"
          ? `ALLERGEN_UNKNOWN: ${dish.name} is missing allergen data.`
          : `ALLERGEN_VIOLATION: ${dish.name} contains ${allergenCheck.matched.join(", ")}.`,
      );
    }
    items.push({
      dish_id: dish.id,
      name: dish.name,
      quantity: cartItem.quantity,
      unit_price: dish.price,
      line_total: dish.price * cartItem.quantity,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      prep_minutes: dish.prepMinutes,
      estimated_eta_minutes: calculateEtaMinutes(dish.prepMinutes, restMeta.distance_km),
      is_available: dish.isAvailable,
      allergen_info: allergenCheck.ok ? allergenCheck.allergenInfo : "listed",
      price_changed: dish.price !== cartItem.unitPriceSnapshot,
    });
  }

  items.sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const bill = calculateBill(items.map((i) => ({ price: i.unit_price, quantity: i.quantity })));
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const eta_minutes = calculateEtaMinutes(maxPrep, restMeta.distance_km);

  return {
    cart: {
      id: cart.id,
      version: cart.version,
      restaurant: restMeta,
      items,
      ...bill,
      eta_minutes,
      requires_high_value_confirm: bill.total > HIGH_VALUE_THRESHOLD_INR,
    },
    warnings,
    allergen_note: ALLERGEN_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 3. add_to_cart (supports add, set, remove for multi-turn edits)
// ---------------------------------------------------------------------------
export interface AddToCartInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set" | "remove";
  replace_cart?: boolean;
}

export async function addToCart(db: AnyDb, user: UserRow, input: AddToCartInput) {
  const mode = input.mode ?? "add";
  const quantity = input.quantity ?? 1;

  if (mode !== "remove" && (!Number.isInteger(quantity) || quantity < 1 || quantity > 20)) {
    throw new AppError("INVALID_QUANTITY", "Quantity must be an integer between 1 and 20.", 400);
  }

  const [dish]: DishRow[] = await db
    .select()
    .from(dishes)
    .where(eq(dishes.id, input.dish_id))
    .limit(1);

  if (!dish) {
    throw new AppError("DISH_NOT_FOUND", `Dish ${input.dish_id} not found.`, 404);
  }

  // Handle removal immediately (never block removing an unsafe/sold-out item!)
  if (mode === "remove") {
    const cart = await ensureCart(db, user.id);
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));
    const remaining = await db
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));
    await db
      .update(carts)
      .set({
        restaurantId: remaining.length === 0 ? null : cart.restaurantId,
        version: sql`${carts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));
    return viewCart(db, user);
  }

  const [rest]: RestaurantRow[] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId))
    .limit(1);

  if (!rest || !rest.isOpen) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `${rest?.name ?? dish.restaurantId} is currently closed and cannot take orders.`,
      409,
    );
  }

  if (!dish.isAvailable) {
    throw new AppError(
      "ITEM_UNAVAILABLE",
      `${dish.name} (${dish.id}) is currently sold out.`,
      409,
    );
  }

  // HARD GUARDRAILS (enforced in server code, never just LLM prompt)
  if (!isDishAllowedForDiet({ vegType: dish.vegType, jainFriendly: dish.jainFriendly }, user.diet)) {
    throw new AppError(
      "DIET_VIOLATION",
      `Blocked: ${dish.name} (${dish.vegType}${dish.jainFriendly ? ", jain" : ""}) violates your ${user.diet} diet.`,
      422,
      { dish_id: dish.id, veg_type: dish.vegType, jain_friendly: dish.jainFriendly, user_diet: user.diet },
    );
  }

  const allergenCheck = checkDishAllergens(dish.allergens, user.allergens);
  if (!allergenCheck.ok) {
    throw new AppError(
      allergenCheck.reason,
      allergenCheck.reason === "ALLERGEN_UNKNOWN"
        ? `Blocked: ${dish.name} has unknown/missing allergen data, so it cannot be added under your allergen profile.`
        : `Blocked: ${dish.name} contains your restricted allergen(s): ${allergenCheck.matched.join(", ")}.`,
      422,
      { dish_id: dish.id, matched_allergens: allergenCheck.matched },
    );
  }

  const cart = await ensureCart(db, user.id);
  const existingItems = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (cart.restaurantId && cart.restaurantId !== rest.id && existingItems.length > 0) {
    if (!input.replace_cart) {
      throw new AppError(
        "RESTAURANT_MISMATCH",
        `Your cart currently has items from ${cart.restaurantId}. Pass replace_cart: true to switch to ${rest.name} (${rest.id}).`,
        409,
        { current_restaurant_id: cart.restaurantId, requested_restaurant_id: rest.id },
      );
    }
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  const existingRow = existingItems.find(
    (i: typeof cartItems.$inferSelect) =>
      i.dishId === dish.id && (cart.restaurantId === rest.id || !input.replace_cart),
  );
  const nextQty = mode === "set" ? quantity : Math.min(20, (existingRow?.quantity ?? 0) + quantity);

  if (existingRow) {
    await db
      .update(cartItems)
      .set({ quantity: nextQty, unitPriceSnapshot: dish.price })
      .where(eq(cartItems.id, existingRow.id));
  } else {
    await db.insert(cartItems).values({
      cartId: cart.id,
      dishId: dish.id,
      quantity: nextQty,
      unitPriceSnapshot: dish.price,
    });
  }

  await db
    .update(carts)
    .set({
      restaurantId: rest.id,
      version: sql`${carts.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(carts.id, cart.id));

  return viewCart(db, user);
}

// ---------------------------------------------------------------------------
// 4. preview_order (creates short-lived confirmation_id tied to cart hash)
// ---------------------------------------------------------------------------
function assertCartSafeForCheckout(
  cartView: Awaited<ReturnType<typeof viewCart>>,
  user: UserRow,
) {
  if (!cartView.cart || cartView.cart.items.length === 0) {
    throw new AppError("EMPTY_CART", "Your cart is empty. Add a dish before previewing.", 400);
  }
  const cart = cartView.cart;
  if (!cart.restaurant.is_open) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `${cart.restaurant.name} is currently closed and cannot accept orders.`,
      409,
    );
  }
  for (const item of cart.items) {
    if (!item.is_available) {
      throw new AppError(
        "ITEM_UNAVAILABLE",
        `${item.name} (${item.dish_id}) is sold out. Please remove or swap it.`,
        409,
        { dish_id: item.dish_id },
      );
    }
    if (!isDishAllowedForDiet({ vegType: item.veg_type, jainFriendly: item.jain_friendly }, user.diet)) {
      throw new AppError(
        "DIET_VIOLATION",
        `${item.name} does not satisfy your ${user.diet} diet.`,
        422,
        { dish_id: item.dish_id },
      );
    }
    const allergenCheck = checkDishAllergens(item.allergens, user.allergens);
    if (!allergenCheck.ok) {
      throw new AppError(
        allergenCheck.reason,
        allergenCheck.reason === "ALLERGEN_UNKNOWN"
          ? `${item.name} has unknown allergen data.`
          : `${item.name} contains restricted allergen(s): ${allergenCheck.matched.join(", ")}.`,
        422,
        { dish_id: item.dish_id, matched_allergens: allergenCheck.matched },
      );
    }
  }
  return cart;
}

export async function previewOrder(db: AnyDb, user: UserRow) {
  const cartView = await viewCart(db, user);
  const cart = assertCartSafeForCheckout(cartView, user);

  // Sync any changed unit_price_snapshot only if caller calls preview_order explicitly
  // so preview reflects the exact live prices the user is confirming.
  for (const item of cart.items) {
    if (item.price_changed) {
      await db
        .update(cartItems)
        .set({ unitPriceSnapshot: item.unit_price })
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, item.dish_id)));
    }
  }

  const address = getUserAddress(user);
  const cartHash = computeCartHash({
    userId: user.id,
    restaurantId: cart.restaurant.id,
    items: cart.items.map((i) => ({
      dishId: i.dish_id,
      quantity: i.quantity,
      unitPrice: i.unit_price,
    })),
    address,
    total: cart.total,
  });

  const confirmationId = generateId("cf_");
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_SECONDS * 1000);
  const requiresHighValue = cart.total > HIGH_VALUE_THRESHOLD_INR;

  const itemsSnapshot: OrderItemSnapshot[] = cart.items.map((i) => ({
    dish_id: i.dish_id,
    name: i.name,
    quantity: i.quantity,
    unit_price: i.unit_price,
    line_total: i.line_total,
    veg_type: i.veg_type,
    jain_friendly: i.jain_friendly,
    spice_level: i.spice_level,
    allergens: i.allergens,
    prep_minutes: i.prep_minutes,
  }));

  await db.insert(orderConfirmations).values({
    id: confirmationId,
    userId: user.id,
    cartId: cart.id,
    cartVersion: cart.version,
    cartHash,
    restaurantId: cart.restaurant.id,
    itemsSnapshot,
    addressSnapshot: address,
    subtotal: cart.subtotal,
    deliveryFee: cart.delivery_fee,
    packagingFee: cart.packaging_fee,
    tax: cart.tax,
    total: cart.total,
    etaMinutes: cart.eta_minutes,
    requiresHighValueConfirm: requiresHighValue,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    cart_hash: cartHash,
    restaurant: cart.restaurant,
    items: itemsSnapshot,
    subtotal: cart.subtotal,
    delivery_fee: cart.delivery_fee,
    packaging_fee: cart.packaging_fee,
    tax: cart.tax,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    delivery_address: address,
    requires_high_value_confirm: requiresHighValue,
    ...(requiresHighValue
      ? {
          high_value_warning: `This order is ₹${cart.total}, which exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Ask the user to explicitly confirm the high-value total, then pass confirm_high_value: true.`,
        }
      : {}),
    budget_warning:
      cart.total > user.defaultBudget
        ? `Total ₹${cart.total} exceeds your default budget of ₹${user.defaultBudget}.`
        : null,
    warnings: cartView.warnings,
    allergen_note: ALLERGEN_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 5. place_order (transactional, idempotent, requires valid confirmation_id)
// ---------------------------------------------------------------------------
export interface PlaceOrderInput {
  confirmation_id: string;
  idempotency_key?: string;
  confirm_high_value?: boolean;
}

export async function placeOrder(db: AnyDb, user: UserRow, input: PlaceOrderInput) {
  if (!input.confirmation_id || !input.confirmation_id.startsWith("cf_")) {
    throw new AppError(
      "CONFIRMATION_NOT_FOUND",
      "A valid confirmation_id from preview_order is required before placing an order.",
      400,
    );
  }

  const idemKey = input.idempotency_key?.trim() || input.confirmation_id;

  return db.transaction(async (tx: AnyDb) => {
    // 1. Idempotency check scoped strictly to authenticated user
    const [existingOrder] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.userId, user.id), eq(orders.idempotencyKey, idemKey)))
      .limit(1);

    if (existingOrder) {
      return {
        order_id: existingOrder.id,
        status: computeOrderStatus(existingOrder.placedAt, existingOrder.cancelledAt).status,
        idempotent_replay: true,
        restaurant_id: existingOrder.restaurantId,
        items: existingOrder.itemsSnapshot,
        subtotal: existingOrder.subtotal,
        delivery_fee: existingOrder.deliveryFee,
        packaging_fee: existingOrder.packagingFee,
        tax: existingOrder.tax,
        total: existingOrder.total,
        eta_minutes: existingOrder.etaMinutes,
        delivery_address: existingOrder.addressSnapshot,
        placed_at: existingOrder.placedAt.toISOString(),
      };
    }

    // 2. Fetch confirmation scoped strictly to authenticated user (prevents cross-user replay)
    const [conf] = await tx
      .select()
      .from(orderConfirmations)
      .where(
        and(
          eq(orderConfirmations.id, input.confirmation_id),
          eq(orderConfirmations.userId, user.id),
        ),
      )
      .limit(1);

    if (!conf) {
      throw new AppError(
        "CONFIRMATION_NOT_FOUND",
        "Confirmation ID not found or does not belong to you. Call preview_order first.",
        404,
      );
    }

    if (conf.usedAt) {
      // If caller replayed a used confirmation_id with a different key, return the original order idempotently
      const [byConf] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.confirmationId, conf.id), eq(orders.userId, user.id)))
        .limit(1);
      if (byConf) {
        return {
          order_id: byConf.id,
          status: computeOrderStatus(byConf.placedAt, byConf.cancelledAt).status,
          idempotent_replay: true,
          restaurant_id: byConf.restaurantId,
          items: byConf.itemsSnapshot,
          subtotal: byConf.subtotal,
          delivery_fee: byConf.deliveryFee,
          packaging_fee: byConf.packagingFee,
          tax: byConf.tax,
          total: byConf.total,
          eta_minutes: byConf.etaMinutes,
          delivery_address: byConf.addressSnapshot,
          placed_at: byConf.placedAt.toISOString(),
        };
      }
      throw new AppError("CONFIRMATION_USED", "This confirmation ID has already been used.", 409);
    }

    if (conf.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        "CONFIRMATION_EXPIRED",
        "Confirmation ID expired (5-minute limit). Call preview_order again.",
        409,
      );
    }

    // 3. Re-validate live cart + restaurant + dish state against confirmation hash
    const liveCart = await viewCart(tx, user);
    const cart = liveCart.cart;
    if (!cart || cart.items.length === 0 || cart.id !== conf.cartId) {
      throw new AppError(
        "CART_CHANGED",
        "Your cart has changed since preview_order. Call preview_order again.",
        409,
      );
    }
    if (!cart.restaurant.is_open) {
      throw new AppError(
        "RESTAURANT_CLOSED",
        `${cart.restaurant.name} closed before checkout. Order was not placed.`,
        409,
      );
    }

    for (const item of cart.items) {
      if (!item.is_available) {
        throw new AppError(
          "ITEM_UNAVAILABLE",
          `${item.name} (${item.dish_id}) just sold out. Call preview_order after updating your cart.`,
          409,
        );
      }
      if (!isDishAllowedForDiet({ vegType: item.veg_type, jainFriendly: item.jain_friendly }, user.diet)) {
        throw new AppError(
          "RESTRICTION_VIOLATION",
          `${item.name} no longer satisfies your ${user.diet} diet.`,
          422,
        );
      }
      const allergenCheck = checkDishAllergens(item.allergens, user.allergens);
      if (!allergenCheck.ok) {
        throw new AppError(
          "RESTRICTION_VIOLATION",
          `${item.name} failed allergen check (${allergenCheck.reason}).`,
          422,
        );
      }
    }

    const address = getUserAddress(user);
    const liveHash = computeCartHash({
      userId: user.id,
      restaurantId: cart.restaurant.id,
      items: cart.items.map((i) => ({
        dishId: i.dish_id,
        quantity: i.quantity,
        unitPrice: i.unit_price,
      })),
      address,
      total: cart.total,
    });

    if (liveHash !== conf.cartHash) {
      const priceChanged = cart.items.some((i) => {
        const snap = conf.itemsSnapshot.find((s: OrderItemSnapshot) => s.dish_id === i.dish_id);
        return snap && snap.unit_price !== i.unit_price;
      });
      throw new AppError(
        priceChanged ? "PRICE_CHANGED" : "CART_CHANGED",
        priceChanged
          ? "Dish prices changed since preview_order. Call preview_order again to confirm the new total."
          : "Cart contents or address changed since preview_order. Call preview_order again.",
        409,
        { previous_total: conf.total, current_total: cart.total },
      );
    }

    // 4. High-value second confirmation gate (> ₹2,000)
    if ((conf.requiresHighValueConfirm || conf.total > HIGH_VALUE_THRESHOLD_INR) && !input.confirm_high_value) {
      throw new AppError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Order total ₹${conf.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Re-confirm explicitly and pass confirm_high_value: true.`,
        409,
        { total: conf.total, threshold: HIGH_VALUE_THRESHOLD_INR },
      );
    }

    // 5. Atomic single-use claim on confirmation
    const now = new Date();
    const claimed = await tx
      .update(orderConfirmations)
      .set({ usedAt: now })
      .where(and(eq(orderConfirmations.id, conf.id), isNull(orderConfirmations.usedAt)))
      .returning({ id: orderConfirmations.id });

    if (claimed.length === 0) {
      throw new AppError("CONFIRMATION_USED", "This confirmation ID was just consumed.", 409);
    }

    const orderId = generateId("ord_");
    const [createdOrder] = await tx
      .insert(orders)
      .values({
        id: orderId,
        userId: user.id,
        restaurantId: conf.restaurantId,
        confirmationId: conf.id,
        idempotencyKey: idemKey,
        itemsSnapshot: conf.itemsSnapshot,
        addressSnapshot: conf.addressSnapshot,
        subtotal: conf.subtotal,
        deliveryFee: conf.deliveryFee,
        packagingFee: conf.packagingFee,
        tax: conf.tax,
        total: conf.total,
        etaMinutes: conf.etaMinutes,
        status: "PLACED",
        placedAt: now,
      })
      .returning();

    await tx.insert(orderEvents).values({
      orderId,
      status: "PLACED",
      note: "Order placed via verified confirmation ID",
    });

    // Clear cart & bump version
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({ restaurantId: null, version: sql`${carts.version} + 1`, updatedAt: now })
      .where(eq(carts.id, cart.id));

    return {
      order_id: createdOrder.id,
      status: "PLACED" as OrderStatus,
      idempotent_replay: false,
      restaurant_id: createdOrder.restaurantId,
      items: createdOrder.itemsSnapshot,
      subtotal: createdOrder.subtotal,
      delivery_fee: createdOrder.deliveryFee,
      packaging_fee: createdOrder.packagingFee,
      tax: createdOrder.tax,
      total: createdOrder.total,
      eta_minutes: createdOrder.etaMinutes,
      delivery_address: createdOrder.addressSnapshot,
      placed_at: createdOrder.placedAt.toISOString(),
    };
  });
}

// ---------------------------------------------------------------------------
// 6. track_order (deterministic simulator persisted on read)
// ---------------------------------------------------------------------------
export async function trackOrder(db: AnyDb, user: UserRow, orderId: string) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", `Order ${orderId} not found.`, 404);
  }

  const { status, timeline } = computeOrderStatus(order.placedAt, order.cancelledAt);

  if (status !== order.status && !order.cancelledAt) {
    await db.update(orders).set({ status }).where(eq(orders.id, order.id));
    const existingEvents = await db
      .select({ status: orderEvents.status })
      .from(orderEvents)
      .where(eq(orderEvents.orderId, order.id));
    const seen = new Set(existingEvents.map((e: { status: OrderStatus }) => e.status));
    for (const entry of timeline) {
      if (!seen.has(entry.status)) {
        await db.insert(orderEvents).values({
          orderId: order.id,
          status: entry.status,
          note: entry.note,
          createdAt: new Date(entry.at),
        });
      }
    }
  }

  const [rest] = await db
    .select({ id: restaurants.id, name: restaurants.name, city: restaurants.city, cuisine: restaurants.cuisine })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);

  return {
    order_id: order.id,
    restaurant: rest ?? { id: order.restaurantId, name: order.restaurantId },
    items: order.itemsSnapshot,
    status,
    timeline,
    subtotal: order.subtotal,
    delivery_fee: order.deliveryFee,
    packaging_fee: order.packagingFee,
    tax: order.tax,
    total: order.total,
    eta_minutes: order.etaMinutes,
    delivery_address: order.addressSnapshot,
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
  };
}

export async function listUserOrders(db: AnyDb, user: UserRow) {
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(25);

  return Promise.all(rows.map((r: typeof orders.$inferSelect) => trackOrder(db, user, r.id)));
}

// ---------------------------------------------------------------------------
// 7. cancel_order
// ---------------------------------------------------------------------------
export async function cancelOrder(
  db: AnyDb,
  user: UserRow,
  orderId: string,
  reason?: string,
) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", `Order ${orderId} not found.`, 404);
  }

  const current = computeOrderStatus(order.placedAt, order.cancelledAt).status;
  if (!CANCELLABLE_STATUSES.has(current)) {
    throw new AppError(
      "ORDER_NOT_CANCELLABLE",
      `Order ${orderId} cannot be cancelled once it is ${current}.`,
      409,
      { status: current },
    );
  }

  const cancelledAt = new Date();
  await db
    .update(orders)
    .set({
      status: "CANCELLED",
      cancelledAt,
      cancelReason: reason?.trim() || "Cancelled by user",
    })
    .where(eq(orders.id, order.id));

  await db.insert(orderEvents).values({
    orderId: order.id,
    status: "CANCELLED",
    note: reason?.trim() || "Cancelled by user",
    createdAt: cancelledAt,
  });

  return {
    order_id: order.id,
    status: "CANCELLED" as OrderStatus,
    cancelled_at: cancelledAt.toISOString(),
  };
}
