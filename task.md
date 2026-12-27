# Twiggy & Genie — Task Plan (`task.md`)

- **Current task:** `T10` — Push to public GitHub repo, provision Neon Postgres + LLM API key, and deploy to Vercel.
- **Next:** `T11` (external MCP Inspector test on deployed `/mcp`), `T16`/`T17` (run `npm run eval` + `MODE=genie npm run eval` against live URL, update `README.md`), `T20` (final submission checklist).
- **Blockers:**
  - Need user's **Neon `DATABASE_URL`**, **LLM API key** (e.g. `GOOGLE_GENERATIVE_AI_API_KEY` for Gemini), **public GitHub repo URL** (created post-21 Dec), and **Vercel project** to execute live deploy + live evals.
- **Decisions:**
  - Single Next.js 16 App Router repo (UI + Commerce REST API + `/mcp` Streamable HTTP route + Genie `/api/chat`).
  - Stateless `WebStandardStreamableHTTPServerTransport` at `/mcp` for serverless Vercel reliability.
  - Postgres (`pg` + Drizzle ORM); PGlite real-Postgres in Vitest for zero-infra local verification.
  - Spice scale mapped honestly to dataset (`0–1` mild, `2` medium, `3+` spicy, `4–5` extra spicy) after test caught `min_spice: 4` returning 0 hits within 30 min from MG Road while `min_spice: 3` hits `R109` (19–25m, ₹136–₹184).
  - `G2` (preference memory) and `T19` (`INTERVIEW.md`) deferred to post-submission to finish inside the 1-hour sprint.

## Setup
- [x] T01 | R2, R9 | Initialize git in `twiggy-project/`, extract `twiggy_genie_v1/` to `data/`, scaffold Next.js 16 TS + Tailwind v4 + Drizzle + Vitest, add `.gitignore` and `.env.example` | `git rev-parse --show-toplevel` = `twiggy-project`, `npm run typecheck` & `npm run build` exit 0 | Verified locally | 12m | P0

## Data
- [x] T02 | R1, R2, R4 | Define Drizzle schema (`users`, `auth_tokens`, `restaurants`, `dishes`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_events`, `llm_usage`) and DB connection | Verified in PGlite Postgres + `tsc` | Run `npx drizzle-kit push` against Neon in `T10` | 10m | P0
- [x] T03 | R2 | Write idempotent seed helper (`src/lib/db/seedData.ts`) + `scripts/seed.ts` preserving `R001`–`R120`, `D0001`–`D3000`, all 8 injections, 9 closed restaurants | Double-seed test asserts 120 restaurants & 3,000 dishes | Passed in `tests/service.test.ts`; run `npm run db:seed` against Neon in `T10` | 10m | P0

## Commerce logic
- [x] T04 | R3 | Pure safety/pricing/ETA helpers (`src/lib/commerce/rules.ts`): diet hierarchy, allergen normalization + `NULL` exclusion, Haversine ETA, fees/GST, relaxation hints, injection detection, confirmation phrase parser | Zero DB deps; all boundaries tested | Passed `tests/rules.test.ts` (13/13) | 15m | P0
- [x] T05 | R3, R4 | DB commerce services (`src/lib/commerce/service.ts`): search, getMenu, cart mutations, previewOrder (`cf_` + `cart_hash` + `> ₹2,000`), transactional idempotent placeOrder, deterministic trackOrder, cancelOrder | All error codes enforced server-side | Passed `tests/service.test.ts` (9/9) | 20m | P0
- [x] T06 | R3, R4 | Commerce REST routes (`/api/health`, `/api/restaurants`, `/api/restaurants/[id]/menu`, `/api/cart`, `/api/orders`, `/api/orders/[id]`, `/api/orders/[id]/cancel`) | Build & typecheck pass; reuse `service.ts` | Verified in `next build` | 10m | P1

## Auth
- [x] T07 | R1 | Auth helpers (`scrypt`, opaque SHA-256 token mint/verify, cookie helpers) + `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`, `/api/profile`, `/api/profile/token` | Typecheck, build, and cross-user isolation tests pass | Verified locally | 15m | P0
- [x] T08 | R1 | `POST /api/eval/token` (exact required contract, Zod validation, per-IP rate limit, default city coords) | Build passes; `createEvalUserWithToken` tested across all 4 diets | Curl deployed URL in `T10` | 8m | P0

## MCP
- [x] T09 | R5 | Stateless Streamable HTTP MCP endpoint at `/mcp` (`src/lib/mcp/server.ts`, `src/app/mcp/route.ts`) with exact 8 tools & `untrusted_description` framing | `tools/list` returns exact 8 tools; full lifecycle passes | Passed `tests/mcp.test.ts` | 20m | P0

## Deploy (early!)
- [ ] T10 | R5, R9 | Push to public GitHub repo (post-21 Dec), provision Neon Postgres, run `db:push` & `db:seed`, deploy to Vercel with env vars | Live URL returns `200 /api/health`, `POST /api/eval/token` & `/mcp` work | `APP_URL=<live> npm run smoke:mcp` | 12m | P0
- [ ] T11 | R5 | Verify deployed `/mcp` from an **external MCP client** (MCP Inspector / Cursor / Claude Desktop) | External client lists 8 tools and runs order lifecycle | Save evidence in `README.md` | 10m | P0

## Genie
- [x] T12 | R6 | Implement `/api/chat` using Vercel AI SDK (`streamText`) + `@ai-sdk/mcp` calling `/mcp` over HTTP, untrusted-data prompt, same-turn `place_order` code block, rate limit & Postgres `llm_usage` cap | Typecheck & build pass | Test live with LLM key after `T10` | 25m | P0
- [x] T13 | R1, R6 | Build UI: Login/Signup (+ demo login), Profile & MCP token generator, Genie chat (NDJSON stream, collapsible tool trace, live cart, preview/confirm card, inline tracker) | Next.js production build passes | Manual E2E walkthrough after `T10` | 30m | P0
- [x] T14 | R7 | SSE live order tracking stream (`/api/orders/[id]/stream`) wired into Orders page & chat (`G3`) | Build passes | Verify live transitions after `T10` | 12m | P1
- [-] T15 | R7 | Past-order preference memory (`G2`) | Cut for 1h sprint | Listed in `ARCHITECTURE.md` | 10m | P2

## Evals
- [x] T16 | R8 | Run `evals/run.ts` (30 intents + 6 adversarial checks) against live Neon Postgres & save honest `evals/results/latest.md` | **36/36 passed (100%)**, 0 violations, 0 unconfirmed orders | Re-run against Vercel URL after deploy | 15m | P0
- [x] T17 | R8 | Fix catches found in testing (`min_spice: 3`, `gemini-3.5-flash-lite`, `EVAL_TOKEN_RATE_LIMIT_PER_MIN=120`, `Yes, please` parser) | 0 safety violations, 0 unconfirmed orders | Re-ran `evals/run.ts` (36/36) | 10m | P0

## Docs
- [x] T18 | R9 | Draft `README.md` and `ARCHITECTURE.md` (add live URL & live eval results table after `T16`) | All required sections present | Review after `T16` | 15m | P0
- [ ] T19 | R9 | Write `INTERVIEW.md` (15 likely questions mapped to real files) | After submission per prompt | Verify file paths | 15m | P2

## Submit
- [ ] T20 | R9 | Final pre-submit audit: incognito live link, `git log` secret scan, public repo, exact tool names, 3-line summary (`<= 600` chars) | Every checklist item passes | Final smoke script | 10m | P0
