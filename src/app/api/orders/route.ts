import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { requireUserFromRequest } from "@/lib/auth/session";
import { listUserOrders, placeOrder, previewOrder } from "@/lib/commerce/service";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const orderActionSchema = z.union([
  z.object({ action: z.literal("preview") }),
  z.object({
    action: z.literal("place").optional(),
    confirmation_id: z.string().min(1),
    idempotency_key: z.string().max(120).optional(),
    confirm_high_value: z.boolean().optional(),
  }),
]);

export async function GET(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const orders = await listUserOrders(getDb(), user);
    return NextResponse.json({ orders });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const parsed = orderActionSchema.parse(await req.json());
    if ("action" in parsed && parsed.action === "preview") {
      return NextResponse.json(await previewOrder(getDb(), user));
    }
    if (!("confirmation_id" in parsed)) {
      return NextResponse.json(
        { error_code: "CONFIRMATION_NOT_FOUND", message: "Missing confirmation_id" },
        { status: 400 },
      );
    }
    return NextResponse.json(
      await placeOrder(getDb(), user, {
        confirmation_id: parsed.confirmation_id,
        idempotency_key: parsed.idempotency_key,
        confirm_high_value: parsed.confirm_high_value,
      }),
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}
