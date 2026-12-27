import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as schema from "./schema";

export type AppDb = ReturnType<typeof createDrizzle>;

function createDrizzle(pool: Pool) {
  return drizzle(pool, { schema });
}

declare global {
  // Reuse connection pool across Next.js dev hot reloads
  var __twiggyPgPool: Pool | undefined;
  var __twiggyDb: AppDb | undefined;
}

export function getDb(): AppDb {
  if (globalThis.__twiggyDb) {
    return globalThis.__twiggyDb;
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add your Postgres connection string to .env.local (see .env.example).",
    );
  }
  const needsSsl =
    connectionString.includes("sslmode=require") ||
    connectionString.includes("neon.tech") ||
    connectionString.includes("supabase");

  const fallbackIp = process.env.NEON_DNS_FALLBACK_IP;
  let config: PoolConfig;

  if (fallbackIp) {
    // Local-only override for networks whose ISP DNS refuses *.aws.neon.tech.
    // Preserves full TLS certificate verification & Neon SNI routing.
    const parsed = new URL(connectionString);
    config = {
      host: fallbackIp,
      port: Number(parsed.port || "5432"),
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.slice(1),
      max: 10,
      ssl: { rejectUnauthorized: true, servername: parsed.hostname },
    };
  } else {
    config = {
      connectionString,
      max: 10,
      ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
    };
  }

  const pool = globalThis.__twiggyPgPool ?? new Pool(config);

  globalThis.__twiggyPgPool = pool;
  globalThis.__twiggyDb = createDrizzle(pool);
  return globalThis.__twiggyDb;
}
