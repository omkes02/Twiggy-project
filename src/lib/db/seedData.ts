import fs from "node:fs";
import path from "node:path";
import type { VegType } from "@/lib/constants";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { dishes, restaurants, users } from "./schema";
import * as schema from "./schema";
import { getCityDefaultCoords } from "@/lib/commerce/rules";
import { hashPassword } from "@/lib/auth/crypto";
import { eq } from "drizzle-orm";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[] | null;
  price: number;
  prep_minutes: number;
  rating: number;
}

/**
 * Loads twiggy_genie_v1 JSON files and inserts them idempotently.
 * Preserves all original IDs (R001..R120, D0001..D3000), closed flags,
 * and planted prompt-injection descriptions verbatim.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function seedCatalogue(db: NodePgDatabase<typeof schema> | any, dataDir?: string) {
  const dir = dataDir ?? path.join(process.cwd(), "data", "twiggy_genie_v1");
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(dir, "restaurants.json"), "utf8"),
  );
  const rawDishes: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(dir, "dishes.json"), "utf8"),
  );

  for (let i = 0; i < rawRestaurants.length; i += 50) {
    const batch = rawRestaurants.slice(i, i + 50).map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    }));
    await db.insert(restaurants).values(batch).onConflictDoNothing({ target: restaurants.id });
  }

  for (let i = 0; i < rawDishes.length; i += 200) {
    const batch = rawDishes.slice(i, i + 200).map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
      isAvailable: true,
    }));
    await db.insert(dishes).values(batch).onConflictDoNothing({ target: dishes.id });
  }

  return {
    restaurantCount: rawRestaurants.length,
    dishCount: rawDishes.length,
  };
}

/** Seeds a single public demo account (credentials documented in README). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function seedDemoUser(db: NodePgDatabase<typeof schema> | any) {
  const email = "demo@twiggy.app";
  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) return existing[0];

  const coords = getCityDefaultCoords("Bengaluru");
  const [created] = await db
    .insert(users)
    .values({
      email,
      passwordHash: hashPassword("twiggy-demo-2026"),
      name: "Aarav (Demo)",
      city: coords.city,
      addressLabel: coords.label,
      addressLat: coords.lat,
      addressLng: coords.lng,
      diet: "veg",
      allergens: ["peanut"],
      defaultBudget: 300,
      isEval: false,
    })
    .returning();
  return created;
}
