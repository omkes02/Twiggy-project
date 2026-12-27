import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { addToCart, viewCart } from "@/lib/commerce/service";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cartMutationSchema = z.object({
  dish_id: z.string().min(1).max(32),
  quantity: z.number().int().min(1).max(20).optional(),
  mode: z.enum(["add", "set", "remove"]).optional(),
  replace_cart: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const data = await viewCart(getDb(), user);
    return NextResponse.json(data);
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const parsed = cartMutationSchema.parse(await req.json());
    const data = await addToCart(getDb(), user, parsed);
    return NextResponse.json(data);
  } catch (err) {
    return jsonError(err);
  }
}
