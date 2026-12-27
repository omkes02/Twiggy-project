# Twiggy & Genie — Architecture (`ARCHITECTURE.md`)

## 1. System Overview

```mermaid
flowchart LR
    U[User / Browser] -->|Cookie session| WEB[Next.js App Router UI]
    WEB -->|NDJSON stream| CHAT[POST /api/chat<br/>Vercel AI SDK + confirmation gate]
    CHAT -->|HTTP Bearer token<br/>@ai-sdk/mcp| MCP[/mcp<br/>Stateless Streamable HTTP]
    EXT[Claude / Cursor / MCP Inspector / Grader] -->|Bearer token| MCP
    EVAL[POST /api/eval/token] -->|Creates eval user<br/>returns opaque token| DB[(Postgres<br/>Neon + Drizzle)]
    WEB -->|REST + SSE| API[/api/* Commerce Routes]
    MCP --> SVC[src/lib/commerce/service.ts<br/>+ rules.ts guardrails]
    API --> SVC
    SVC --> DB
```

**Single-codebase design:** Next.js App Router hosts the Genie web app, REST Commerce API, `POST /api/eval/token`, and the stateless remote MCP server at `/mcp`. Both Genie and external MCP clients hit the **exact same `/mcp` HTTP endpoint** — there is no private shortcut for Genie.

## 2. Data Model

- `users`: profile (`diet`, `allergens[]`, `city`, `address_label/lat/lng`, `default_budget`, `is_eval`).
- `auth_tokens`: **SHA-256 hash** of opaque 256-bit bearer tokens (`scope`: `web | mcp | eval`, expiry, `revoked_at`).
- `restaurants`: seeded verbatim from `restaurants.json` (`R001`–`R120`), preserving `is_open` and planted prompt-injection descriptions.
- `dishes`: seeded verbatim from `dishes.json` (`D0001`–`D3000`). Adds `is_available` for sold-out tests. `allergens` is nullable (`NULL` = unknown → excluded when filtering allergens).
- `carts` / `cart_items`: single-restaurant active cart per user with `version` and `unit_price_snapshot`.
- `order_confirmations`: short-lived (5-min TTL) single-use confirmation record storing `cart_hash` (SHA-256 of user, restaurant, sorted items + live prices, address snapshot, total), bill breakdown, and `requires_high_value_confirm`.
- `orders` / `order_events`: immutable item/address snapshots with `UNIQUE(user_id, idempotency_key)`.
- `llm_usage`: daily token & USD estimate rows enforcing the global daily spending cap.

## 3. Why Guardrails Live in Code (Not Just the Prompt)

| Threat | Code Enforcement |
| --- | --- |
| Allergen or diet violation | `rules.ts` (`isDishAllowedForDiet`, `checkDishAllergens`) runs inside `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, and `place_order`. `allergens: NULL` is blocked (`ALLERGEN_UNKNOWN`) whenever the user has any allergen restriction. Tool args can only tighten restrictions, never loosen below the authenticated user's profile. |
| Budget / ETA confusion | `calculateBill()` (subtotal + ₹29 delivery + ₹10 packaging + 5% GST) and `calculateEtaMinutes()` (max prep + Haversine travel at 20 km/h, min 5m) are shared everywhere. `"under ₹300"` checks final payable total. |
| Order placed without consent | `place_order` requires a DB-backed, unexpired, single-use `confirmation_id` from `preview_order` tied to `cart_hash`. Genie's `/api/chat` wrapper additionally blocks `place_order` in the same turn as `preview_order` or without an explicit confirmation phrase in a follow-up user turn. |
| High-value accidental order | Orders `> ₹2,000` set `requires_high_value_confirm = true`; `place_order` rejects with `HIGH_VALUE_CONFIRMATION_REQUIRED` unless `confirm_high_value: true`. |
| Prompt injection in restaurant data | Descriptions are surfaced under `untrusted_description` with `data_trust: "untrusted_external_text"` and regex `injection_warning`. `place_order` takes **no address parameter** — delivery address always comes from the server-side user profile snapshot. |
| Double charge / race condition | `place_order` checks `(user_id, idempotency_key)` and performs an atomic conditional `UPDATE order_confirmations SET used_at = now() WHERE id = ... AND used_at IS NULL` inside a Postgres transaction. |
| Cross-user data access | Identity comes strictly from the verified bearer token / cookie — never from tool args. Foreign confirmation/order IDs return `404` (`*_NOT_FOUND`). |

## 4. Key Architectural Decisions & Trade-Offs

- **Stateless `WebStandardStreamableHTTPServerTransport` at `/mcp`:** avoids sticky-session issues on serverless deployments (Vercel) and handles concurrent external clients cleanly.
- **Deterministic elapsed-time order simulator (`0s/15s/45s/90s/150s`):** transitions `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` on every read/SSE poll without relying on background daemons or paid cron jobs, so tracking works reliably through 31 Jan 2027.
- **Opaque hashed bearer tokens + `scrypt` passwords:** zero JWT secret rotation complexity, instant revocation, and zero native build deps on Windows/Vercel.
- **Custom NDJSON stream in `/api/chat`:** simpler and easier to defend than version-specific chat hook wire protocols; streams text deltas, readable tool-call traces, cart invalidations, preview cards, and order IDs.
- **In-memory burst rate limit + Postgres daily LLM spend cap:** keeps per-minute throttling fast with zero DB overhead while making the daily cost ceiling durable across serverless instances.

## 5. Known Limits & Next Steps

- **Limits:**
  - Empty `allergens: []` in the source dataset (875 dishes, incl. `D0001`) is treated as *"no listed allergens"* with an explicit cross-contamination disclaimer; true restaurant-verified ingredient manifests are needed for medical-grade safety.
  - Per-minute rate limiter is in-memory per serverless instance (swap to Upstash Redis for strict multi-region throttling).
  - Default city coordinates are used when users only specify a city without GPS coords.
  - `POST /api/eval/token` is intentionally open (no secret header) per the evaluation contract; production should move eval token minting behind CI credentials or add CAPTCHA/cleanup cron.
- **Next steps:**
  - OAuth 2.1 + PKCE dynamic client registration for zero-copy MCP onboarding.
  - Past-order preference memory (`G2`) and shared-link group orders.
  - Structured ingredient-level allergen tracing + Redis-backed rate limiting.
  - Expand full LLM-in-the-loop Genie evals across all 40 intents with multi-turn edit transcripts.
