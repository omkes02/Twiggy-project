import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { trackOrder } from "@/lib/commerce/service";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await requireUserFromRequest(req);
    const { id } = await context.params;
    return NextResponse.json(await trackOrder(getDb(), user, id));
  } catch (err) {
    return jsonError(err);
  }
}
