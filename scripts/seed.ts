import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getDb } from "@/lib/db";
import { dishes, restaurants } from "@/lib/db/schema";
import { seedCatalogue, seedDemoUser } from "@/lib/db/seedData";
import { sql } from "drizzle-orm";

function loadEnvLocal() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}

async function main() {
  loadEnvLocal();
  const db = getDb();
  const seeded = await seedCatalogue(db);
  await seedDemoUser(db);

  const [{ count: rCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(restaurants);
  const [{ count: dCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dishes);

  console.log(
    `Seed complete (input: ${seeded.restaurantCount} restaurants / ${seeded.dishCount} dishes; DB totals: ${rCount} restaurants / ${dCount} dishes).`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
