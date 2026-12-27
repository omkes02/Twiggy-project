import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { verifyPassword } from "@/lib/auth/crypto";
import {
  buildSessionCookieOptions,
  mintToken,
  toPublicProfile,
} from "@/lib/auth/session";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { AppError } from "@/lib/errors";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    checkRateLimit(`login:${getClientIp(req)}`, 20, 60_000);
    const parsed = loginSchema.parse(await req.json());
    const email = parsed.email.trim().toLowerCase();
    const db = getDb();

    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || !user.passwordHash || !verifyPassword(parsed.password, user.passwordHash)) {
      throw new AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
    }

    const { token, expiresAt } = await mintToken(user.id, "web", "Web Session", 24 * 30, db);
    const res = NextResponse.json({ user: toPublicProfile(user) }, { status: 200 });
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt), value: token });
    return res;
  } catch (err) {
    return jsonError(err);
  }
}
