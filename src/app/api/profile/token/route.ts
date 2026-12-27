import { NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { authTokens } from "@/lib/db/schema";
import { mintToken, requireUserFromRequest } from "@/lib/auth/session";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mintSchema = z.object({
  label: z.string().min(1).max(60).default("Personal MCP Token"),
});

export async function GET(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const db = getDb();
    const rows = await db
      .select({
        id: authTokens.id,
        label: authTokens.label,
        scope: authTokens.scope,
        expires_at: authTokens.expiresAt,
        created_at: authTokens.createdAt,
      })
      .from(authTokens)
      .where(
        and(
          eq(authTokens.userId, user.id),
          eq(authTokens.scope, "mcp"),
          isNull(authTokens.revokedAt),
        ),
      )
      .orderBy(desc(authTokens.createdAt));

    return NextResponse.json({ tokens: rows });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const parsed = mintSchema.parse(await req.json().catch(() => ({})));
    const { token, expiresAt, tokenId } = await mintToken(
      user.id,
      "mcp",
      parsed.label,
      24 * 30,
    );
    return NextResponse.json(
      { id: tokenId, token, expires_at: expiresAt.toISOString(), label: parsed.label },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const { user } = await requireUserFromRequest(req);
    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error_code: "INVALID_INPUT", message: "Missing token id" }, { status: 400 });
    }
    const db = getDb();
    await db
      .update(authTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(authTokens.id, id), eq(authTokens.userId, user.id)));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
