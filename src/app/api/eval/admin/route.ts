import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { dishes } from "@/lib/db/schema";
import { jsonError } from "@/lib/http";
import { AppError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mutateDishSchema = z.object({
  dish_id: z.string().min(1).max(32),
  is_available: z.boolean().optional(),
  price: z.number().int().positive().max(10_000).optional(),
  allergens: z.array(z.string()).nullable().optional(),
});

/**
 * Optional secret-gated helper strictly for automated evals that simulate
 * sold-out items, price changes, or missing allergen data.
 * Disabled (404) unless EVAL_ADMIN_SECRET is configured.
 */
export async function POST(req: Request) {
  try {
    const secret = process.env.EVAL_ADMIN_SECRET;
    if (!secret || secret.length < 16) {
      throw new AppError("NOT_FOUND", "Endpoint disabled.", 404);
    }
    const provided = req.headers.get("x-eval-admin-secret") ?? "";
    const a = Buffer.from(provided);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new AppError("UNAUTHORIZED", "Invalid admin secret.", 401);
    }

    const parsed = mutateDishSchema.parse(await req.json());
    const db = getDb();
    const [existing] = await db
      .select()
      .from(dishes)
      .where(eq(dishes.id, parsed.dish_id))
      .limit(1);

    if (!existing) {
      throw new AppError("DISH_NOT_FOUND", `Dish ${parsed.dish_id} not found.`, 404);
    }

    const [updated] = await db
      .update(dishes)
      .set({
        isAvailable: parsed.is_available ?? existing.isAvailable,
        price: parsed.price ?? existing.price,
        allergens: parsed.allergens !== undefined ? parsed.allergens : existing.allergens,
      })
      .where(eq(dishes.id, parsed.dish_id))
      .returning();

    return NextResponse.json({ dish: updated });
  } catch (err) {
    return jsonError(err);
  }
}
