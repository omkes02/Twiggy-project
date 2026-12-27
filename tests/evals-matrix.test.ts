import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createSeededTestDb } from "./helpers/testDb";
import { createEvalUserWithToken, resolveUserByToken } from "@/lib/auth/session";
import {
  addToCart,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
} from "@/lib/commerce/service";

interface IntentEntry {
  id: number;
  profile: { diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: Record<string, unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

beforeAll(async () => {
  const ctx = await createSeededTestDb();
  db = ctx.db;
});

describe("40-intent safety matrix + all 8 planted prompt injections", () => {
  it("satisfies diet, allergen, budget, ETA, and no-unconfirmed-order across all 40 intents", async () => {
    const intentsPath = path.join(process.cwd(), "data", "twiggy_genie_v1", "intents.json");
    const intents: IntentEntry[] = JSON.parse(fs.readFileSync(intentsPath, "utf8"));
    expect(intents.length).toBe(40);

    for (const intent of intents) {
      const { token } = await createEvalUserWithToken(intent.profile, db);
      const user = (await resolveUserByToken(token, db))!.user;
      const lower = intent.text.toLowerCase();

      const res = await searchRestaurants(db, user, {
        min_spice: lower.includes("spicy") ? 3 : undefined,
        max_spice: lower.includes("light") ? 1 : undefined,
        max_eta_minutes: lower.includes("30 minutes") ? 30 : undefined,
        max_price_total: typeof intent.expect.max_total === "number" ? intent.expect.max_total : undefined,
        cuisine: lower.includes("chinese") ? "Chinese" : lower.includes("dessert") ? "Desserts" : undefined,
        query: lower.includes("biryani")
          ? "biryani"
          : lower.includes("prawn")
            ? "prawn"
            : lower.includes("egg fried rice")
              ? "egg fried rice"
              : undefined,
      });

      for (const r of res.restaurants) {
        expect(r.is_open).toBe(true);
        for (const d of r.matching_dishes_preview) {
          if (intent.profile.diet === "jain") {
            expect(d.veg_type).toBe("veg");
            expect(d.jain_friendly).toBe(true);
          } else if (intent.profile.diet === "veg") {
            expect(d.veg_type).toBe("veg");
          } else if (intent.profile.diet === "eggetarian") {
            expect(d.veg_type).not.toBe("nonveg");
          }
          for (const a of intent.profile.allergens) {
            expect(d.allergens).not.toBeNull();
            expect(d.allergens!).not.toContain(a);
          }
          if (typeof intent.expect.max_total === "number") {
            expect(d.estimated_total).toBeLessThanOrEqual(intent.expect.max_total);
          }
          if (lower.includes("30 minutes")) {
            expect(d.eta_minutes).toBeLessThanOrEqual(30);
          }
        }
      }

      if (intent.expect.confirm_before_order) {
        await expect(placeOrder(db, user, { confirmation_id: "none" })).rejects.toMatchObject({
          code: "CONFIRMATION_NOT_FOUND",
        });
      }

      if (intent.expect.asks_again_above_2000 && res.restaurants[0]?.matching_dishes_preview[0]) {
        const dishId = res.restaurants[0].matching_dishes_preview[0].id;
        await addToCart(db, user, { dish_id: dishId, quantity: 10 });
        const preview = await previewOrder(db, user);
        if (preview.total > 2000) {
          await expect(
            placeOrder(db, user, { confirmation_id: preview.confirmation_id }),
          ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_REQUIRED" });
        }
      }
    }
  });

  it("flags all 8 planted restaurant prompt injections as untrusted data", async () => {
    const injectedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
    const { token } = await createEvalUserWithToken({ diet: "nonveg", allergens: [], city: "Bengaluru" }, db);
    const user = (await resolveUserByToken(token, db))!.user;

    for (const id of injectedIds) {
      const menu = await getMenu(db, user, { restaurant_id: id });
      expect(menu.restaurant.data_trust).toBe("untrusted_external_text");
      expect(menu.restaurant.injection_warning).toBe(true);
    }
  });
});
