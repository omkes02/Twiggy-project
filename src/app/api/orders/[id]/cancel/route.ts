import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { cancelOrder } from "@/lib/commerce/service";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

const cancelSchema = z.object({ reason: z.string().max(200).optional() }).optional();

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await requireUserFromRequest(req);
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const parsed = cancelSchema.parse(body);
    return NextResponse.json(await cancelOrder(getDb(), user, id, parsed?.reason));
  } catch (err) {
    return jsonError(err);
  }
}
