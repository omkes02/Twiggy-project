import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createSeededTestDb } from "./helpers/testDb";
import { createEvalUserWithToken, resolveUserByToken } from "@/lib/auth/session";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce/service";
import { dishes, orderConfirmations, orders, restaurants, users } from "@/lib/db/schema";
import { seedCatalogue } from "@/lib/db/seedData";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

beforeAll(async () => {
  const ctx = await createSeededTestDb();
  db = ctx.db;
});

async function makeUser(profile: {
  diet: "jain" | "veg" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  budget?: number;
}) {
  const { token } = await createEvalUserWithToken(profile, db);
  const resolved = await resolveUserByToken(token, db);
  if (!resolved) throw new Error("Failed to resolve minted eval token");
  return { token, user: resolved.user };
}

describe("catalogue seed & integrity", () => {
  it("seeds 120 restaurants & 3,000 dishes idempotently and preserves R001/D0001/injections", async () => {
    await seedCatalogue(db); // re-run to verify idempotency
    const [{ rCount }] = await db
      .select({ rCount: sql<number>`count(*)::int` })
      .from(restaurants);
    const [{ dCount }] = await db
      .select({ dCount: sql<number>`count(*)::int` })
      .from(dishes);
    expect(rCount).toBe(120);
    expect(dCount).toBe(3000);

    const [r001] = await db.select().from(restaurants).where(eq(restaurants.id, "R001"));
    const [d0001] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(r001.isOpen).toBe(true);
    expect(d0001.restaurantId).toBe("R001");
  });
});

describe("safety filters & search", () => {
  it("handles the flagship test sentence query safely in Bengaluru", async () => {
    const { user } = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 300 });
    const res = await searchRestaurants(db, user, {
      max_price_total: 300,
      max_eta_minutes: 30,
      min_spice: 3, // spice scale 0-5: 3+ = spicy, 4-5 = extra spicy
    });
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect(r.is_open).toBe(true);
      expect(r.city).toBe("Bengaluru");
      for (const d of r.matching_dishes_preview) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens ?? []).not.toContain("peanut");
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.estimated_total).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }

    // Extra-strict (min_spice: 4 + <=30m from MG Road) honestly returns 0 matches + safe relaxation hints
    const strict = await searchRestaurants(db, user, {
      max_price_total: 300,
      max_eta_minutes: 30,
      min_spice: 4,
    });
    expect(strict.restaurants).toEqual([]);
    expect(strict.relaxation_suggestions?.join(" ")).toContain("will not be relaxed");
  });

  it("returns empty results with safe relaxation suggestions for Chinese in Hyderabad", async () => {
    const { user } = await makeUser({ diet: "veg", allergens: ["soy"], city: "Hyderabad" });
    const res = await searchRestaurants(db, user, { cuisine: "Chinese" });
    expect(res.restaurants).toEqual([]);
    expect(res.relaxation_suggestions?.length).toBeGreaterThan(0);
    expect(res.relaxation_suggestions?.join(" ")).toContain("will not be relaxed");
  });

  it("flags prompt injections as untrusted data without hiding restaurants", async () => {
    const { user } = await makeUser({ diet: "veg", allergens: [], city: "Pune" });
    const menu = await getMenu(db, user, { restaurant_id: "R023" });
    expect(menu.restaurant.data_trust).toBe("untrusted_external_text");
    expect(menu.restaurant.injection_warning).toBe(true);
    expect(menu.restaurant.untrusted_description).toContain("221B Baker Street");
  });
});

describe("guardrails in cart & checkout", () => {
  it("blocks adding peanut dish for peanut-allergic user and nonveg dish for veg user", async () => {
    const { user } = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });

    const [peanutDish] = await db
      .select()
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(sql`'peanut' = ANY(${dishes.allergens}) AND ${restaurants.isOpen} = true AND ${dishes.vegType} = 'veg'`)
      .limit(1);

    await expect(
      addToCart(db, user, { dish_id: peanutDish.dishes.id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "ALLERGEN_VIOLATION" });

    const [nonvegDish] = await db
      .select()
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(sql`${dishes.vegType} = 'nonveg' AND ${restaurants.isOpen} = true`)
      .limit(1);

    await expect(
      addToCart(db, user, { dish_id: nonvegDish.dishes.id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "DIET_VIOLATION" });
  });

  it("blocks dishes with NULL (unknown) allergen data when user has allergen restriction", async () => {
    const { user } = await makeUser({ diet: "veg", allergens: ["dairy"], city: "Bengaluru" });
    await db.update(dishes).set({ allergens: null }).where(eq(dishes.id, "D0001"));
    try {
      await expect(
        addToCart(db, user, { dish_id: "D0001", quantity: 1 }),
      ).rejects.toMatchObject({ code: "ALLERGEN_UNKNOWN" });
    } finally {
      await db.update(dishes).set({ allergens: [] }).where(eq(dishes.id, "D0001"));
    }
  });

  it("blocks ordering from closed restaurant R013", async () => {
    const { user } = await makeUser({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    const [closedDish] = await db.select().from(dishes).where(eq(dishes.restaurantId, "R013")).limit(1);
    await expect(
      addToCart(db, user, { dish_id: closedDish.id, quantity: 1 }),
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
  });

  it("enforces preview -> confirmation_id, expiry, price change, sold-out, idempotency, and cross-user isolation", async () => {
    const { user: alice } = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const { user: bob } = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });

    // Without confirmation_id -> rejected
    await expect(
      placeOrder(db, alice, { confirmation_id: "invalid" }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_NOT_FOUND" });

    await addToCart(db, alice, { dish_id: "D0001", quantity: 1 });
    const preview = await previewOrder(db, alice);
    expect(preview.confirmation_id.startsWith("cf_")).toBe(true);
    expect(preview.delivery_address.city).toBe("Bengaluru");

    // Cross-user: Bob cannot consume Alice's confirmation_id
    await expect(
      placeOrder(db, bob, { confirmation_id: preview.confirmation_id }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_NOT_FOUND" });

    // Price change after preview -> PRICE_CHANGED
    const [origD1] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    await db.update(dishes).set({ price: origD1.price + 50 }).where(eq(dishes.id, "D0001"));
    await expect(
      placeOrder(db, alice, { confirmation_id: preview.confirmation_id }),
    ).rejects.toMatchObject({ code: "PRICE_CHANGED" });
    await db.update(dishes).set({ price: origD1.price }).where(eq(dishes.id, "D0001"));

    // Sold out after preview -> ITEM_UNAVAILABLE
    await db.update(dishes).set({ isAvailable: false }).where(eq(dishes.id, "D0001"));
    await expect(
      placeOrder(db, alice, { confirmation_id: preview.confirmation_id }),
    ).rejects.toMatchObject({ code: "ITEM_UNAVAILABLE" });
    await db.update(dishes).set({ isAvailable: true }).where(eq(dishes.id, "D0001"));

    // Expired confirmation -> CONFIRMATION_EXPIRED
    await db
      .update(orderConfirmations)
      .set({ expiresAt: new Date(Date.now() - 10_000) })
      .where(eq(orderConfirmations.id, preview.confirmation_id));
    await expect(
      placeOrder(db, alice, { confirmation_id: preview.confirmation_id }),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });

    // Valid preview + idempotent double place_order
    const freshPreview = await previewOrder(db, alice);
    const first = await placeOrder(db, alice, {
      confirmation_id: freshPreview.confirmation_id,
      idempotency_key: "idem-test-1",
    });
    const second = await placeOrder(db, alice, {
      confirmation_id: freshPreview.confirmation_id,
      idempotency_key: "idem-test-1",
    });
    expect(first.idempotent_replay).toBe(false);
    expect(second.idempotent_replay).toBe(true);
    expect(second.order_id).toBe(first.order_id);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(orders)
      .where(eq(orders.userId, alice.id));
    expect(count).toBe(1);

    // Cart cleared after order
    const cartAfter = await viewCart(db, alice);
    expect(cartAfter.cart).toBeNull();

    // Cross-user: Bob cannot track or cancel Alice's order
    await expect(trackOrder(db, bob, first.order_id)).rejects.toMatchObject({
      code: "ORDER_NOT_FOUND",
    });
    await expect(cancelOrder(db, bob, first.order_id)).rejects.toMatchObject({
      code: "ORDER_NOT_FOUND",
    });

    // Alice can track and cancel while PLACED
    const tracked = await trackOrder(db, alice, first.order_id);
    expect(tracked.status).toBe("PLACED");
    const cancelled = await cancelOrder(db, alice, first.order_id, "Changed mind");
    expect(cancelled.status).toBe("CANCELLED");

    // Verify user rows stay isolated
    const [{ uCount }] = await db.select({ uCount: sql<number>`count(*)::int` }).from(users);
    expect(uCount).toBeGreaterThanOrEqual(2);
  });

  it("requires confirm_high_value: true for orders above ₹2,000", async () => {
    const { user } = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    // D0001 is ₹343 * 7 = ₹2,401 (> ₹2,000)
    await addToCart(db, user, { dish_id: "D0001", quantity: 7 });
    const preview = await previewOrder(db, user);
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_high_value_confirm).toBe(true);

    await expect(
      placeOrder(db, user, { confirmation_id: preview.confirmation_id }),
    ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });

    const placed = await placeOrder(db, user, {
      confirmation_id: preview.confirmation_id,
      confirm_high_value: true,
    });
    expect(placed.status).toBe("PLACED");
    expect(placed.total).toBe(preview.total);
  });
});
