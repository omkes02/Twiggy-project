import { sql, eq } from "drizzle-orm";
import { llmUsage } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import type { AppDb } from "@/lib/db";

interface Bucket {
  timestamps: number[];
}

declare global {
  var __twiggyRateBuckets: Map<string, Bucket> | undefined;
}

const buckets = globalThis.__twiggyRateBuckets ?? new Map<string, Bucket>();
globalThis.__twiggyRateBuckets = buckets;

/**
 * Simple in-memory sliding-window rate limiter per key (burst protection).
 * Good enough for a single serverless instance; durable spend limits live in Postgres.
 */
export function checkRateLimit(key: string, limit: number, windowMs = 60_000): void {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = buckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
  if (bucket.timestamps.length >= limit) {
    throw new AppError(
      "RATE_LIMITED",
      `Too many requests. Limit is ${limit} per ${Math.round(windowMs / 1000)}s.`,
      429,
    );
  }
  bucket.timestamps.push(now);
  buckets.set(key, bucket);

  // Prevent unbounded map growth across long-lived processes
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (v.timestamps.length === 0 || v.timestamps[v.timestamps.length - 1] <= cutoff) {
        buckets.delete(k);
      }
    }
  }
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "local";
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Rough conservative cost estimate (USD) to enforce a durable daily spend cap. */
export function estimateLlmCostUsd(inputTokens: number, outputTokens: number): number {
  const inputRatePerM = 0.30;
  const outputRatePerM = 2.50;
  return (inputTokens / 1_000_000) * inputRatePerM + (outputTokens / 1_000_000) * outputRatePerM;
}

export function getDailySpendCapUsd(): number {
  const parsed = Number(process.env.DAILY_LLM_SPEND_CAP_USD ?? "2.00");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 2.0;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function checkDailySpendCap(db: AppDb | any): Promise<{ spentUsd: number; capUsd: number }> {
  const capUsd = getDailySpendCapUsd();
  const day = todayUtc();
  const [row] = await db
    .select({
      spent: sql<string>`coalesce(sum(${llmUsage.estimatedCostUsd}), 0)::text`,
    })
    .from(llmUsage)
    .where(eq(llmUsage.day, day));

  const spentUsd = Number(row?.spent ?? "0");
  if (spentUsd >= capUsd) {
    throw new AppError(
      "SPEND_CAP_REACHED",
      `Daily Genie spending cap ($${capUsd.toFixed(2)}) has been reached. Try again tomorrow or use the MCP endpoint directly.`,
      429,
      { spent_usd: spentUsd, cap_usd: capUsd },
    );
  }
  return { spentUsd, capUsd };
}

export async function recordLlmUsage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: AppDb | any,
  userId: string | null,
  inputTokens: number,
  outputTokens: number,
): Promise<number> {
  const cost = estimateLlmCostUsd(inputTokens, outputTokens);
  await db.insert(llmUsage).values({
    userId,
    day: todayUtc(),
    inputTokens: Math.max(0, Math.round(inputTokens)),
    outputTokens: Math.max(0, Math.round(outputTokens)),
    estimatedCostUsd: cost.toFixed(6),
  });
  return cost;
}
