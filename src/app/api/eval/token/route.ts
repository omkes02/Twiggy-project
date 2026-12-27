import { NextResponse } from "next/server";
import { z } from "zod";
import { DIETS } from "@/lib/constants";
import { createEvalUserWithToken } from "@/lib/auth/session";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().min(1).max(40)).max(20).default([]),
  city: z.string().min(2).max(40),
  budget: z.number().finite().positive().max(50_000).optional(),
});

/**
 * Required automated evaluation contract:
 * POST /api/eval/token -> creates a fresh isolated user with the given profile
 * and returns { token } usable as Authorization: Bearer <token> on /mcp.
 */
export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const limit = Number(process.env.EVAL_TOKEN_RATE_LIMIT_PER_MIN ?? "120");
    checkRateLimit(`eval-token:${ip}`, Number.isFinite(limit) ? limit : 120, 60_000);

    const body = await req.json();
    const parsed = evalTokenSchema.parse(body);
    const { token, user, expiresAt } = await createEvalUserWithToken(parsed);

    return NextResponse.json(
      {
        token,
        expires_at: expiresAt.toISOString(),
        profile: {
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          budget: user.default_budget,
        },
      },
      { status: 200 },
    );
  } catch (err) {
    return jsonError(err);
  }
}
