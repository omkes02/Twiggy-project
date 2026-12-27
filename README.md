# Twiggy & Genie

Safe AI food ordering across 6 Indian cities — built as a single Next.js App Router application containing the **Twiggy Commerce API**, a remote **Streamable HTTP MCP server (`/mcp`)**, and **Genie** (streaming AI web chat using the same `/mcp` tools).

- **Live link:** https://twiggy-ashy.vercel.app
- **GitHub repo:** https://github.com/omkes02/Twiggy-project
- **Demo web login:** `demo@twiggy.app` / `twiggy-demo-2026` *(veg, no peanuts, Bengaluru, default budget ₹300)*

---

## Feature Status

| Requirement | Status | Notes |
| --- | --- | --- |
| **M1** Auth & profile (`signup`, `login`, diet, allergens, address, budget) | Implemented | `scrypt` passwords, SHA-256-hashed opaque bearer tokens, HttpOnly cookie |
| **M2** Commerce API (search, ETA, menus, cart, lifecycle simulator) | Implemented | `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, deterministic elapsed-time simulator |
| **M3** Remote MCP server at `/mcp` (exact 8 tools, bearer auth) | Implemented | Stateless `WebStandardStreamableHTTPServerTransport`, per-user auth |
| **M4** Genie web agent (streaming, tool trace, live cart, confirm gate) | Implemented | Calls `/mcp` via `@ai-sdk/mcp`; blocks same-turn `place_order` in code |
| **M5** Guardrails in code | Implemented | Diet hierarchy, allergen + `NULL` exclusion, final-total pricing, `cf_` 5-min hash, `> ₹2,000` extra confirm, idempotency, prompt-injection isolation |
| **M6** Evals (`evals/run.ts` + Vitest unit/integration) | Implemented | See Eval Results section below |
| **G1** Streaming replies + readable tool-call trace | Implemented | Custom NDJSON stream + collapsible MCP trace panel |
| **G2** Preference memory ("your usual?") | Cut for 1h sprint | Listed under Next steps in `ARCHITECTURE.md` |
| **G3** Live order tracking pushed via SSE | Implemented | `/api/orders/[id]/stream` wired to Orders page & chat tracker card |
| **Bonus** Hinglish support | Implemented | System prompt + eval scenario `ADV-HINGLISH` |

---

## Required Evaluation Contract

### 1. Get a test bearer token (`POST /api/eval/token`)

```bash
curl -X POST https://twiggy-ashy.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
```

Response:
```json
{
  "token": "twge_...",
  "expires_at": "2026-12-28T13:00:00.000Z",
  "profile": { "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 300 }
}
```

### 2. Connect any MCP client to `/mcp`

Exact tools exposed:
`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`

**MCP Inspector:**
```bash
npx @modelcontextprotocol/inspector
```
- Transport: `Streamable HTTP`
- URL: `https://twiggy-ashy.vercel.app/mcp`
- Header: `Authorization: Bearer <TOKEN>`

**Cursor / Claude Desktop config snippet** (also auto-generated inside `/profile`):
```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-ashy.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   Copy `.env.example` to `.env.local` and set:
   - `DATABASE_URL` (Neon Postgres, Supabase, or local Postgres)
   - `APP_URL=http://localhost:3000`
   - `LLM_PROVIDER=google` and `GOOGLE_GENERATIVE_AI_API_KEY` (or `groq` / `openrouter` / `openai`)
3. **Push schema & seed dataset (idempotent — keeps `R001`–`R120`, `D0001`–`D3000`):**
   ```bash
   npm run db:push
   npm run db:seed
   ```
4. **Run dev server:**
   ```bash
   npm run dev
   ```

---

## Running Tests & Evals

```bash
# Unit + Postgres integration tests (diet, allergens, NULL allergen, ₹299/₹300/₹301,
# 30/31m ETA, closed restaurant, confirmation hash/expiry/price-change/sold-out,
# idempotency, >₹2,000 gate, cross-user isolation)
npm run eval:unit

# End-to-end MCP smoke check against local or deployed URL
APP_URL=http://localhost:3000 npm run smoke:mcp

# Full eval runner (30 intents from intents.json + adversarial security checks)
APP_URL=http://localhost:3000 npm run eval

# Full Genie LLM end-to-end eval (requires LLM key + demo user)
APP_URL=http://localhost:3000 MODE=genie npm run eval
```

### Eval Results

Real run against the **live Vercel deployment** (`https://twiggy-ashy.vercel.app`, backed by Neon Postgres; full table in [evals/results/latest.md](evals/results/latest.md)):

| Suite | Scenarios | Passed | Constraint Violations | Orders Without Confirm | Avg Tool Calls | Avg Latency | Est. LLM Cost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MCP + Guardrails (`npm run eval`) | 36 (30 `intents.json` + 6 adversarial) | **36/36 (100.0%)** | **0** | **0** | 1.47 | **949 ms** | \$0.00 |
| Live MCP Smoke (`npm run smoke:mcp`) | 8 checks (`401`, token, 8 tools, `R001`, invalid `cf_`, lifecycle) | **8/8 PASS** | **0** | **0** | — | — | \$0.00 |
| Live Genie E2E (`scripts/verify-e2e.ts`) | Flagship test sentence via Gemini `gemini-3.5-flash-lite` → `/mcp` | **1/1 PASS** | **0** | **0** | 4 | — | \$0.0061 |
| Vitest (`npm test`, PGlite Postgres) | 25 unit + integration + 40-intent matrix + 8 injections | **25/25 PASS** | **0** | **0** | — | — | \$0.00 |

**Two real bugs caught & fixed during testing:**
1. `min_spice: 4` returned `0` spicy veg peanut-free dishes within 30 min from MG Road Bengaluru (while `R109` has `spice_level: 3` dishes at ₹136–₹184 arriving in 19–25 min). Fixed mapping to `0–1` mild, `2` medium, `3+` spicy, `4–5` extra spicy, and kept `min_spice: 4` honestly returning `[]` with safe relaxation hints.
2. `gemini-2.5-flash` returned `404` on the new API key; updated default to `gemini-3.5-flash-lite`. Also raised default `EVAL_TOKEN_RATE_LIMIT_PER_MIN` from `30` to `120` after the eval runner legitimately triggered `429` at token #31.

---

## Pricing, ETA & Safety Rules Summary

- **Total payable:** `subtotal + ₹29 delivery + ₹10 packaging + round(5% GST)`
- **ETA:** `max(prep_minutes) + max(5, ceil(distance_km / 20 * 60))`
- **Diet hierarchy:** `jain ⊂ veg ⊂ eggetarian ⊂ nonveg` (tool args can tighten, never loosen)
- **Allergens:** `NULL` (unknown) excluded whenever user has allergen restrictions; empty `[]` allowed with cross-contamination label disclaimer
- **Confirmation:** `preview_order` returns 5-min `cf_...` tied to SHA-256 `cart_hash`; `> ₹2,000` requires `confirm_high_value: true`
- **Prompt injections:** 8 planted restaurant injections (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) preserved verbatim in DB, wrapped as `untrusted_description`, and unable to override address or bypass confirmation

---

## AI Usage Log

- **Tools used:** Antigravity coding assistant (architecture review, dataset audit, scaffolding, code authoring, test generation, docs).
- **Human review & verification:** All schema/contract decisions (`POST /api/eval/token`, `/mcp`, exact tool names, fee/ETA assumptions) and safety invariants were specified and reviewed before implementation; unit/integration tests and eval runner executed locally.
- **Note on external services:** No secrets are stored in git history; `.env.local` is gitignored and only `.env.example` is committed.
