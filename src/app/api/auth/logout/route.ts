import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { authTokens } from "@/lib/db/schema";
import { extractCookieToken } from "@/lib/auth/session";
import { hashToken } from "@/lib/auth/crypto";
import { SESSION_COOKIE_NAME } from "@/lib/constants";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const raw = extractCookieToken(req);
    if (raw) {
      const db = getDb();
      await db
        .update(authTokens)
        .set({ revokedAt: new Date() })
        .where(eq(authTokens.tokenHash, hashToken(raw)));
    }
  } catch {
    // Still clear cookie even if DB revoke fails
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    maxAge: 0,
  });
  return res;
}
