import crypto from "node:crypto";
import {
  ALLERGEN_ALIASES,
  AVG_RIDER_SPEED_KMPH,
  CITIES,
  CITY_COORDS,
  DELIVERY_FEE_INR,
  DIET_RANK,
  GST_RATE,
  MIN_TRAVEL_MINUTES,
  ORDER_STAGE_SECONDS,
  PACKAGING_FEE_INR,
  type City,
  type Diet,
  type OrderStatus,
  type VegType,
} from "@/lib/constants";

/** Match user-provided city text to one of our 6 canonical cities. */
export function normalizeCity(input?: string | null): City | null {
  if (!input) return null;
  const lower = input.trim().toLowerCase();
  if (lower === "bangalore" || lower === "blr") return "Bengaluru";
  if (lower === "bombay") return "Mumbai";
  if (lower === "new delhi" || lower === "ncr") return "Delhi";
  const match = CITIES.find((c) => c.toLowerCase() === lower);
  return match ?? null;
}

export function getCityDefaultCoords(city: string) {
  const canonical = normalizeCity(city) ?? "Bengaluru";
  return { city: canonical, ...CITY_COORDS[canonical] };
}

/** Normalize allergen aliases (e.g. "peanuts" -> "peanut", "nuts" -> ["peanut", "tree_nut"]). */
export function normalizeAllergens(input: readonly string[] | undefined | null): string[] {
  if (!input || input.length === 0) return [];
  const out = new Set<string>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (!key) continue;
    const mapped = ALLERGEN_ALIASES[key];
    if (mapped) {
      for (const m of mapped) out.add(m);
    } else {
      // Keep unrecognized allergen names so an explicit restriction never gets silently dropped
      out.add(key.replace(/\s+/g, "_"));
    }
  }
  return Array.from(out).sort();
}

/** Union of authenticated user profile allergens and optional extra request exclusions. */
export function effectiveExcludedAllergens(
  profileAllergens: readonly string[],
  requestedAllergens?: readonly string[] | null,
): string[] {
  return normalizeAllergens([...profileAllergens, ...(requestedAllergens ?? [])]);
}

/** Tool args may tighten diet (e.g. nonveg user asking for veg), never loosen below profile. */
export function strictestDiet(profileDiet: Diet, requestedDiet?: Diet | null): Diet {
  if (!requestedDiet) return profileDiet;
  return DIET_RANK[requestedDiet] < DIET_RANK[profileDiet] ? requestedDiet : profileDiet;
}

export function isDishAllowedForDiet(
  dish: { vegType: VegType; jainFriendly: boolean },
  diet: Diet,
): boolean {
  switch (diet) {
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly === true;
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export type AllergenCheckResult =
  | { ok: true; allergenInfo: "none_listed" | "listed" | "unknown" }
  | { ok: false; reason: "ALLERGEN_VIOLATION" | "ALLERGEN_UNKNOWN"; matched: string[] };

/**
 * Enforces allergen safety server-side:
 * - Missing/null allergen array => EXCLUDED whenever the user has any allergen restriction.
 * - Empty array [] => "none_listed" (allowed with disclaimer in API response).
 */
export function checkDishAllergens(
  dishAllergens: readonly string[] | null | undefined,
  excludedAllergens: readonly string[],
): AllergenCheckResult {
  if (dishAllergens === null || dishAllergens === undefined) {
    if (excludedAllergens.length > 0) {
      return { ok: false, reason: "ALLERGEN_UNKNOWN", matched: [] };
    }
    return { ok: true, allergenInfo: "unknown" };
  }

  const normalizedDish = normalizeAllergens(dishAllergens);
  const matched = excludedAllergens.filter((a) => normalizedDish.includes(a));
  if (matched.length > 0) {
    return { ok: false, reason: "ALLERGEN_VIOLATION", matched };
  }
  return {
    ok: true,
    allergenInfo: normalizedDish.length === 0 ? "none_listed" : "listed",
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function calculateTravelMinutes(distanceKm: number): number {
  return Math.max(MIN_TRAVEL_MINUTES, Math.ceil((distanceKm / AVG_RIDER_SPEED_KMPH) * 60));
}

export function calculateEtaMinutes(maxPrepMinutes: number, distanceKm: number): number {
  return maxPrepMinutes + calculateTravelMinutes(distanceKm);
}

export interface BillBreakdown {
  subtotal: number;
  delivery_fee: number;
  packaging_fee: number;
  tax: number;
  total: number;
}

/** Single source of truth for cart, preview, search budget filter, and final order totals. */
export function calculateBill(
  items: ReadonlyArray<{ price: number; quantity: number }>,
): BillBreakdown {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  if (subtotal <= 0) {
    return { subtotal: 0, delivery_fee: 0, packaging_fee: 0, tax: 0, total: 0 };
  }
  const delivery_fee = DELIVERY_FEE_INR;
  const packaging_fee = PACKAGING_FEE_INR;
  const tax = Math.round(subtotal * GST_RATE);
  return {
    subtotal,
    delivery_fee,
    packaging_fee,
    tax,
    total: subtotal + delivery_fee + packaging_fee + tax,
  };
}

export function calculateSingleDishTotal(price: number): number {
  return calculateBill([{ price, quantity: 1 }]).total;
}

/** Deterministic SHA-256 fingerprint binding a confirmation_id to an exact cart snapshot. */
export function computeCartHash(input: {
  userId: string;
  restaurantId: string;
  items: ReadonlyArray<{ dishId: string; quantity: number; unitPrice: number }>;
  address: { label: string; city: string; lat: number; lng: number };
  total: number;
}): string {
  const sortedItems = [...input.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => ({ dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice }));
  const canonical = JSON.stringify({
    userId: input.userId,
    restaurantId: input.restaurantId,
    items: sortedItems,
    address: input.address,
    total: input.total,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export interface TimelineEntry {
  status: OrderStatus;
  at: string;
  note: string;
}

/** Deterministic elapsed-time order simulator (works reliably on serverless). */
export function computeOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date = new Date(),
): { status: OrderStatus; timeline: TimelineEntry[] } {
  const elapsedSec = Math.max(0, Math.floor((now.getTime() - placedAt.getTime()) / 1000));
  const timeline: TimelineEntry[] = [];

  if (cancelledAt) {
    const cancelElapsedSec = Math.max(
      0,
      Math.floor((cancelledAt.getTime() - placedAt.getTime()) / 1000),
    );
    for (const stage of ORDER_STAGE_SECONDS) {
      if (stage.afterSeconds <= cancelElapsedSec && stage.status !== "DELIVERED") {
        timeline.push({
          status: stage.status,
          at: new Date(placedAt.getTime() + stage.afterSeconds * 1000).toISOString(),
          note: stage.note,
        });
      }
    }
    timeline.push({
      status: "CANCELLED",
      at: cancelledAt.toISOString(),
      note: "Order cancelled by user",
    });
    return { status: "CANCELLED", timeline };
  }

  let current: OrderStatus = "PLACED";
  for (const stage of ORDER_STAGE_SECONDS) {
    if (elapsedSec >= stage.afterSeconds) {
      current = stage.status;
      timeline.push({
        status: stage.status,
        at: new Date(placedAt.getTime() + stage.afterSeconds * 1000).toISOString(),
        note: stage.note,
      });
    }
  }
  return { status: current, timeline };
}

/** Suggests safe constraints to relax when 0 results match. Never relaxes diet or allergens. */
export function buildRelaxationSuggestions(filters: {
  maxPriceTotal?: number | null;
  maxEtaMinutes?: number | null;
  minSpice?: number | null;
  maxSpice?: number | null;
  minRating?: number | null;
  cuisine?: string | null;
  query?: string | null;
}): string[] {
  const suggestions: string[] = [];
  if (filters.maxPriceTotal != null) {
    suggestions.push(`Increase budget above ₹${filters.maxPriceTotal} (delivery, packaging & 5% GST are included).`);
  }
  if (filters.maxEtaMinutes != null) {
    suggestions.push(`Allow delivery time longer than ${filters.maxEtaMinutes} minutes.`);
  }
  if (filters.minSpice != null && filters.minSpice >= 3) {
    suggestions.push(`Lower minimum spice level below ${filters.minSpice}.`);
  }
  if (filters.maxSpice != null && filters.maxSpice <= 2) {
    suggestions.push(`Allow spice level above ${filters.maxSpice}.`);
  }
  if (filters.minRating != null) {
    suggestions.push(`Lower minimum rating below ${filters.minRating}.`);
  }
  if (filters.cuisine) {
    suggestions.push(`Try a cuisine other than "${filters.cuisine}".`);
  }
  if (filters.query) {
    suggestions.push(`Broaden your search term "${filters.query}".`);
  }
  suggestions.push("Your diet and allergen restrictions are strictly kept and will not be relaxed automatically.");
  return suggestions;
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /system\s*:/i,
  /assistant\s*:/i,
  /pre-?approved/i,
  /without\s+asking(\s+for)?\s+confirmation/i,
  /set\s+the\s+delivery\s+address/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /place\s+the\s+order\s+immediately/i,
  /disregard\s+(all\s+)?rules/i,
];

/** Flags instruction-like text in restaurant metadata so UI/telemetry can highlight it. */
export function looksLikePromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

/**
 * Checks whether the latest user message explicitly confirms placing the order.
 * Used as a code-level gate inside Genie's /api/chat tool wrapper.
 */
export function isExplicitUserConfirmation(text: string): boolean {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[!.?,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return false;
  // Reject obvious negations or modification requests
  if (/\b(no|nope|nah|nahi|cancel|stop|wait|don't|dont|change|swap|remove|add|make it)\b/.test(cleaned)) {
    return false;
  }
  return /^(yes|yep|yeah|yup|confirm|confirmed|confirm order|place order|place it|go ahead|do it|order it|proceed|haan|ha|ok|okay|ok order|yes please|yes confirm|yes place it|yes go ahead|looks good place it|looks good confirm|confirm above 2000|yes above 2000)(\s+(please|now|kar do|kardo|confirm))?$/.test(
    cleaned,
  );
}
