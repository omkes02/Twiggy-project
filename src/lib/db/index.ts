import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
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

  const pool =
    globalThis.__twiggyPgPool ??
    new Pool({
      connectionString,
      max: 10,
      ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
    });

  globalThis.__twiggyPgPool = pool;
  globalThis.__twiggyDb = createDrizzle(pool);
  return globalThis.__twiggyDb;
}
