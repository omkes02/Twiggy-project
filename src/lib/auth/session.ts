import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { authTokens, users, type UserRow } from "@/lib/db/schema";
import { getDb, type AppDb } from "@/lib/db";
import { SESSION_COOKIE_NAME, type Diet } from "@/lib/constants";
import { generateOpaqueToken, hashToken } from "@/lib/auth/crypto";
import { getCityDefaultCoords, normalizeAllergens } from "@/lib/commerce/rules";
import { AppError } from "@/lib/errors";

export type TokenScope = "web" | "mcp" | "eval";

export interface PublicUserProfile {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address_label: string;
  address_lat: number;
  address_lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
}

export function toPublicProfile(user: UserRow): PublicUserProfile {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address_label: user.addressLabel,
    address_lat: user.addressLat,
    address_lng: user.addressLng,
    diet: user.diet,
    allergens: user.allergens,
    default_budget: user.defaultBudget,
    is_eval: user.isEval,
  };
}

export async function mintToken(
  userId: string,
  scope: TokenScope,
  label: string,
  ttlHours = 24 * 30,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: AppDb | any = getDb(),
): Promise<{ token: string; expiresAt: Date; tokenId: string }> {
  const rawToken = generateOpaqueToken(scope === "eval" ? "twge_" : "twg_");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
  const [inserted] = await db
    .insert(authTokens)
    .values({ userId, tokenHash, scope, label, expiresAt })
    .returning({ id: authTokens.id });
  return { token: rawToken, expiresAt, tokenId: inserted.id };
}

export async function resolveUserByToken(
  rawToken: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: AppDb | any = getDb(),
): Promise<{ user: UserRow; scope: TokenScope; tokenId: string } | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const rows = await db
    .select({
      user: users,
      scope: authTokens.scope,
      tokenId: authTokens.id,
    })
    .from(authTokens)
    .innerJoin(users, eq(authTokens.userId, users.id))
    .where(
      and(
        eq(authTokens.tokenHash, tokenHash),
        isNull(authTokens.revokedAt),
        gt(authTokens.expiresAt, now),
      ),
    )
    .limit(1);

  if (rows.length === 0) return null;
  return rows[0];
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function extractCookieToken(req: Request, cookieName = SESSION_COOKIE_NAME): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === cookieName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/** Authenticates via Authorization: Bearer first, then session cookie. */
export async function requireUserFromRequest(
  req: Request,
  options?: { bearerOnly?: boolean },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: AppDb | any = getDb(),
): Promise<{ user: UserRow; scope: TokenScope; token: string; tokenId: string }> {
  const bearer = extractBearerToken(req);
  const rawToken = bearer ?? (options?.bearerOnly ? null : extractCookieToken(req));
  if (!rawToken) {
    throw new AppError("UNAUTHORIZED", "Missing authentication token.", 401);
  }
  const resolved = await resolveUserByToken(rawToken, db);
  if (!resolved) {
    throw new AppError("UNAUTHORIZED", "Invalid, expired, or revoked token.", 401);
  }
  return { ...resolved, token: rawToken };
}

/** Server Component helper to read the signed-in user from Next cookies. */
export async function getSessionUserFromCookies(): Promise<UserRow | null> {
  try {
    const store = await cookies();
    const raw = store.get(SESSION_COOKIE_NAME)?.value;
    if (!raw) return null;
    const resolved = await resolveUserByToken(raw);
    return resolved?.user ?? null;
  } catch {
    return null;
  }
}

export function buildSessionCookieOptions(expiresAt: Date) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  };
}

/** Creates an isolated eval user matching POST /api/eval/token contract. */
export async function createEvalUserWithToken(
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget?: number;
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: AppDb | any = getDb(),
): Promise<{ token: string; user: PublicUserProfile; expiresAt: Date }> {
  const coords = getCityDefaultCoords(profile.city);
  const cleanAllergens = normalizeAllergens(profile.allergens);
  const budget = Math.max(50, Math.min(50_000, Math.round(profile.budget ?? 500)));

  const [created] = await db
    .insert(users)
    .values({
      name: `Eval User (${profile.diet}, ${coords.city})`,
      city: coords.city,
      addressLabel: coords.label,
      addressLat: coords.lat,
      addressLng: coords.lng,
      diet: profile.diet,
      allergens: cleanAllergens,
      defaultBudget: budget,
      isEval: true,
    })
    .returning();

  const { token, expiresAt } = await mintToken(created.id, "eval", "Automated Eval Token", 24, db);
  return { token, user: toPublicProfile(created), expiresAt };
}
