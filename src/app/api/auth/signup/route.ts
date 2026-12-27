import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { DIETS } from "@/lib/constants";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/crypto";
import {
  buildSessionCookieOptions,
  mintToken,
  toPublicProfile,
} from "@/lib/auth/session";
import { getCityDefaultCoords, normalizeAllergens } from "@/lib/commerce/rules";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { AppError } from "@/lib/errors";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

const signupSchema = z.object({
  email: z.string().email().max(120),
  password: z.string().min(6).max(128),
  name: z.string().min(1).max(80),
  city: z.string().min(2).max(40).default("Bengaluru"),
  address_label: z.string().min(2).max(160).optional(),
  diet: z.enum(DIETS).default("veg"),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  default_budget: z.number().int().min(50).max(50_000).default(500),
});

export async function POST(req: Request) {
  try {
    checkRateLimit(`signup:${getClientIp(req)}`, 15, 60_000);
    const parsed = signupSchema.parse(await req.json());
    const email = parsed.email.trim().toLowerCase();
    const db = getDb();

    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      throw new AppError("EMAIL_EXISTS", "An account with that email already exists.", 409);
    }

    const coords = getCityDefaultCoords(parsed.city);
    const [created] = await db
      .insert(users)
      .values({
        email,
        passwordHash: hashPassword(parsed.password),
        name: parsed.name.trim(),
        city: coords.city,
        addressLabel: parsed.address_label?.trim() || coords.label,
        addressLat: coords.lat,
        addressLng: coords.lng,
        diet: parsed.diet,
        allergens: normalizeAllergens(parsed.allergens),
        defaultBudget: parsed.default_budget,
        isEval: false,
      })
      .returning();

    const { token, expiresAt } = await mintToken(created.id, "web", "Web Session", 24 * 30, db);
    const res = NextResponse.json({ user: toPublicProfile(created) }, { status: 201 });
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt), value: token });
    return res;
  } catch (err) {
    return jsonError(err);
  }
}
