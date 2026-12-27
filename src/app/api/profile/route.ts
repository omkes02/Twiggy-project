import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { DIETS } from "@/lib/constants";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { requireUserFromRequest, toPublicProfile } from "@/lib/auth/session";
import { getCityDefaultCoords, normalizeAllergens } from "@/lib/commerce/rules";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateProfileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().min(2).max(40).optional(),
  address_label: z.string().min(2).max(160).optional(),
  address_lat: z.number().min(-90).max(90).optional(),
  address_lng: z.number().min(-180).max(180).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  default_budget: z.number().int().min(50).max(50_000).optional(),
});

export async function GET(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    return NextResponse.json({ user: toPublicProfile(user) });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const parsed = updateProfileSchema.parse(await req.json());
    const db = getDb();

    const coords = parsed.city ? getCityDefaultCoords(parsed.city) : null;
    const [updated] = await db
      .update(users)
      .set({
        name: parsed.name?.trim() ?? user.name,
        city: coords ? coords.city : user.city,
        addressLabel:
          parsed.address_label?.trim() ?? (coords ? coords.label : user.addressLabel),
        addressLat:
          parsed.address_lat ?? (coords ? coords.lat : user.addressLat),
        addressLng:
          parsed.address_lng ?? (coords ? coords.lng : user.addressLng),
        diet: parsed.diet ?? user.diet,
        allergens: parsed.allergens ? normalizeAllergens(parsed.allergens) : user.allergens,
        defaultBudget: parsed.default_budget ?? user.defaultBudget,
      })
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({ user: toPublicProfile(updated) });
  } catch (err) {
    return jsonError(err);
  }
}
