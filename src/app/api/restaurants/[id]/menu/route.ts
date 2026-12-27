import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { getMenu } from "@/lib/commerce/service";
import { DIETS, type Diet } from "@/lib/constants";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function numParam(url: URL, key: string): number | undefined {
  const val = url.searchParams.get(key);
  if (val === null || val === "") return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await requireUserFromRequest(req);
    const { id } = await context.params;
    const url = new URL(req.url);
    const rawDiet = url.searchParams.get("diet");
    const diet = rawDiet && (DIETS as readonly string[]).includes(rawDiet) ? (rawDiet as Diet) : undefined;
    const rawAllergens = url.searchParams.get("exclude_allergens");

    const data = await getMenu(getDb(), user, {
      restaurant_id: id,
      query: url.searchParams.get("query") ?? undefined,
      diet,
      exclude_allergens: rawAllergens ? rawAllergens.split(",").filter(Boolean) : undefined,
      max_price_total: numParam(url, "max_price_total"),
      max_eta_minutes: numParam(url, "max_eta_minutes"),
      min_spice: numParam(url, "min_spice"),
      max_spice: numParam(url, "max_spice"),
      include_unavailable: url.searchParams.get("include_unavailable") === "true",
    });
    return NextResponse.json(data);
  } catch (err) {
    return jsonError(err);
  }
}
