import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import dns from "node:dns/promises";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import { seedCatalogue, seedDemoUser } from "@/lib/db/seedData";

function loadEnvLocal() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}

async function resolveNeonPool(connectionString: string) {
  const parsed = new URL(connectionString);
  const originalHost = parsed.hostname;
  let connectHost = originalHost;

  try {
    await dns.lookup(originalHost);
  } catch {
    // Fallback to public DNS only when the local ISP resolver refuses *.aws.neon.tech
    const resolver = new dns.Resolver();
    resolver.setServers(["1.1.1.1", "8.8.8.8"]);
    const [ip] = await resolver.resolve4(originalHost);
    connectHost = ip;
    console.log(`Local DNS refused ${originalHost}; resolved via 1.1.1.1 -> ${ip} (TLS SNI preserved).`);
  }

  return new Pool({
    host: connectHost,
    port: Number(parsed.port || "5432"),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.slice(1),
    ssl: { rejectUnauthorized: true, servername: originalHost },
    max: 5,
  });
}

async function main() {
  loadEnvLocal();
  const directUrl = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!directUrl) throw new Error("DATABASE_URL_UNPOOLED / DATABASE_URL missing from .env.local");

  const pool = await resolveNeonPool(directUrl);
  const db = drizzle(pool, { schema });

  try {
    // Apply generated Drizzle migration(s) idempotently
    const drizzleDir = resolve(process.cwd(), "drizzle");
    if (existsSync(drizzleDir)) {
      const files = readdirSync(drizzleDir)
        .filter((f) => f.endsWith(".sql"))
        .sort();
      for (const f of files) {
        const raw = readFileSync(resolve(drizzleDir, f), "utf8");
        const statements = raw
          .split("--> statement-breakpoint")
          .map((s) => s.trim())
          .filter(Boolean);
        for (const stmt of statements) {
          try {
            await pool.query(stmt);
          } catch (err: unknown) {
            const code = (err as { code?: string })?.code;
            // Ignore duplicate enum/table/index errors on re-runs
            if (code === "42710" || code === "42P07" || code === "42P16") continue;
            throw err;
          }
        }
        console.log(`Applied migration ${f} (${statements.length} statements)`);
      }
    }

    // Double-seed to prove idempotency on live Neon Postgres
    await seedCatalogue(db);
    await seedCatalogue(db);
    const demo = await seedDemoUser(db);

    const [{ rCount }] = await db
      .select({ rCount: sql<number>`count(*)::int` })
      .from(schema.restaurants);
    const [{ dCount }] = await db
      .select({ dCount: sql<number>`count(*)::int` })
      .from(schema.dishes);
    const [{ uCount }] = await db
      .select({ uCount: sql<number>`count(*)::int` })
      .from(schema.users);

    console.log(
      `Live Neon ready! restaurants=${rCount}, dishes=${dCount}, users=${uCount}, demo=${demo.email}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Neon setup failed:", err);
  process.exit(1);
});
