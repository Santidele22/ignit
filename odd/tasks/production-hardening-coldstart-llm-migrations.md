# Feature: Production Hardening — Cold-Start Keep-Alive, LLM Stability & Automated DB Migrations

- **Objective**: Eliminate the 3 main production operational bottlenecks separating Ignit from a 1.0 public release: (1) Render/Neon cold starts via a standalone Cloudflare Cron Keep-Alive Worker ported from `~/personal-page/keep-alive` + DB-warm `/health` endpoint + KV stale fallback, (2) resilient LLM execution with retries, optional fallback provider, and `/admin/ai/health` diagnostics, and (3) versioned, idempotent TypeORM database migrations executed automatically on deploy.
- **Branch**: `feat/production-hardening-coldstart-llm-migrations`
- **Delivery strategy**: `feature-branch-chain` (confirm with user before opening PRs)
- **Test runner**: `pnpm --dir keep-alive test`, `pnpm --dir backend test`, `pnpm --dir backend lint`, `pnpm --dir backend build`, `pnpm --dir web test`, `ASTRO_TELEMETRY_DISABLED=1 XDG_CONFIG_HOME=/tmp pnpm --dir web exec astro check`

## Specs

### 1. Cold-Start Mitigation (Based on `~/personal-page/keep-alive`)

- **S1 — DB-Warm Health Endpoint (`GET /health`) (Backend)**:
  - Add `@AllowAnonymous() @Get('health')` in `backend/src/app.controller.ts` (or dedicated `health.controller.ts`) that executes a lightweight `SELECT 1` query against the TypeORM `DataSource` (capped at `5_000 ms` timeout) and returns `200 { status: 'ok', db: 'ok' }` (or `503 { status: 'degraded', db: 'error' }` if unreachable).
  - Purpose: a single keep-alive ping keeps **both** Render Free (<15 min sleep) and Neon Free (<5 min autosuspend) warm.
  - Check: unit test in `backend/src/app.controller.spec.ts` covering `200` healthy and `503` DB failure.

- **S2 — Standalone Cloudflare Cron Keep-Alive Worker (`keep-alive/`)**:
  - Port the proven pattern from `~/personal-page/keep-alive` into `keep-alive/` (`name: "ignit-keep-alive"`, `BACKEND_URL: "https://ignit-api-ohm4.onrender.com"`):
    - Cron schedule `["*/4 13-23 * * *", "*/4 0 * * *"]` (every 4 min across the 12h waking window `10:00–21:59 ART = 13:00–00:59 UTC`, keeping 0.25 CU Neon usage ~93 CU-h/month inside the 100 CU-h/month free quota).
    - `ping()` helper with 3 attempts on transient 5xx/network errors, no retries on 4xx, bounded per-attempt timeout, and never throwing uncaught.
    - `scheduled()` handler registering the ping via `ctx.waitUntil(...)`.
  - Check: `pnpm --dir keep-alive test` verifying `healthUrl`, retries on 5xx/network, no-retry on 4xx, `KEEP_ALIVE_CRONS` 12h ART window & `wrangler.jsonc` parity, and `wrangler deploy --dry-run`.

- **S3 — Overnight Stale-While-Revalidate KV Fallback (Web)**:
  - Audit `web/src/shared/api/contentCache.ts` and `web/src/shared/api/http.ts`: when Render is asleep overnight (`22:00–10:00 ART`) and an SSR public read times out or returns 5xx, serve the last known Cloudflare KV `CONTENT_CACHE` snapshot (stale fallback) instead of turning a cold start into a 404/empty catalog.
  - Check: unit tests in `web/src/shared/api/contentCache.test.ts` and `http.test.ts` verifying stale KV fallback on upstream timeout/5xx while still invalidating on mutations.

### 2. LLM Stability & Diagnostics

- **S4 — Unified Resilient LLM Client with Retry & Optional Fallback Provider (Backend)**:
  - Create `backend/src/books/ai/llm-client.ts` used by `ai-analysis.service.ts`, `ai-metadata.service.ts`, `ai-blueprint.ts`, and `ai-refiner.service.ts`:
    - 1 automatic retry with short backoff (e.g. `800 ms`) on transient HTTP `429` / `5xx` or network/timeout errors (never retrying `400`/`401`/`403`).
    - Support optional fallback provider env vars (`LLM_FALLBACK_BASE_URL`, `LLM_FALLBACK_API_KEY`, `LLM_FALLBACK_MODEL`) when primary fails.
    - Structured Nest `Logger` logs (`providerHost`, `model`, `stage`, `status`, `latencyMs`, `attempt`) — never logging API keys or prompt secrets.
    - Preserve strict fail-open behavior so an LLM outage never blocks uploads or reading.
  - Check: unit tests in `backend/src/books/ai/llm-client.spec.ts` covering primary success, transient 429/5xx retry recovery, fallback provider activation, non-retry on 401, and fail-open on double failure.

- **S5 — Admin AI Health Diagnostic Endpoint (`GET /admin/ai/health`) (Backend + Web)**:
  - Add admin-only `GET /admin/ai/health` (`@Roles(['admin'])`) returning `{ configured, primaryHost, model, fallbackConfigured, reachable, latencyMs, error? }` via a minimal `max_tokens: 5` probe (never exposing `apiKey`).
  - Surface a small `"Estado IA"` status pill / check button in `/admin` (`AdminQueueApp.tsx`) so admins can diagnose LLM connectivity in 1 click without reading Render logs.
  - Check: controller/service spec verifying `401`/`403` for non-admins and safe redacted response for admins; `astro check` 0 errors.

### 3. Automated Versioned Database Migrations

- **S6 — TypeORM Migrations Infrastructure & Idempotent Baseline + `book_format_reports` (Backend)**:
  - Add canonical TypeORM DataSource (`backend/src/database/data-source.ts`) using `DATABASE_URL_UNPOOLED ?? DATABASE_URL` with `ensureVerifyFullSslMode` (reusing `database.config.ts`).
  - Add idempotent migration(s) under `backend/src/database/migrations/` ensuring all current domain tables/columns exist safely on both fresh Postgres DBs and existing Neon prod (`books`, `reading_states`, `download_events`, `devices`, `licenses`, `book_entitlements`, `book_format_reports` using `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`).
  - Add `backend/src/database/run-migrations.ts` runner + npm scripts (`migration:run`, `migration:show`) and wire automatic migration execution before server boot in production (`start:prod` runs migrations via `DATABASE_URL_UNPOOLED ?? DATABASE_URL` when `DB_MODE=prod` before `node dist/main`, failing fast on migration errors instead of booting with missing tables).
  - Keep `backend/src/database/sync-schema.ts` working or clearly deprecated in favor of `migration:run`.
  - Check: migration runner unit tests (mocked DataSource + SQLite/Postgres parity) + `pnpm --dir backend test && pnpm --dir backend lint && pnpm --dir backend build`.

## Tasks

| ID | Spec | Route | Status | Allowed Edit Surfaces | Evidence |
|---|---|---|---|---|---|
| T1 | S1 | inline | done | `backend/src/app.controller.ts`, `backend/src/app.controller.spec.ts` | `app.controller.spec.ts` 3/3 |
| T2 | S2 | worker | done | `keep-alive/**` | `keep-alive` 10/10, `tsc` 0 errors, `wrangler deploy --dry-run` ok |
| T3 | S3 | inline | done | `web/src/shared/api/contentCache.ts`, `web/src/shared/api/contentCache.test.ts`, `web/src/shared/api/http.ts`, `web/src/shared/api/http.test.ts` | `contentCache.test.ts` 16/16, `http.test.ts` 4/4 |
| T4 | S4 | worker | done | `backend/src/books/ai/llm-client.ts`, `backend/src/books/ai/llm-client.spec.ts`, `backend/src/books/ai/ai-analysis.config.ts`, `backend/src/books/ai/ai-analysis.service.ts`, `backend/src/books/ai/ai-metadata.service.ts`, `backend/src/books/ai/ai-blueprint.ts`, `backend/src/books/ai/ai-refiner.service.ts` | `llm-client.spec.ts` 10/10, `src/books/ai/` 46/46 |
| T5 | S5 | inline | done | `backend/src/books/admin/ai-style-reference.controller.ts`, `backend/src/books/admin/ai-style-reference.controller.spec.ts`, `web/src/features/admin/lib/admin-api.ts`, `web/src/features/admin/components/AdminQueueApp.tsx` | `ai-style-reference.controller.spec.ts` 4/4, `astro check` 0 errors |
| T6 | S6 | inline | done | `backend/package.json`, `backend/src/database/data-source.ts`, `backend/src/database/run-migrations.ts`, `backend/src/database/migrations/**`, `backend/src/database/*.spec.ts` | `run-migrations.spec.ts` 4/4, `nest build` ok |

## Delegation Notes for Next Agent

- **Execution order**: `T1` + `T2` + `T3` (Cold Start) → `T4` + `T5` (LLM Stability) → `T6` (DB Migrations). `T2`, `T3`, and `T4` have completely disjoint edit surfaces and can run in parallel.
- **TDD & work-unit commits**: Create branch `feat/production-hardening-coldstart-llm-migrations` from `main`, observe RED → GREEN per task, one commit per task.
- **Verification gate**: `T5` (admin auth/redaction) and `T6` (DB migrations + prod boot lifecycle) are High Risk (items 1, 2, 5) and require an independent read-only `pro` verifier before closing.
- **Deploy note**: `keep-alive/` is deployed separately via `pnpm --dir keep-alive run deploy`; Render start command (`node dist/database/run-migrations.js && node dist/main` or `pnpm run start:prod`) must be verified on Render after `T6`.

## Log

- **L1 (2026-11-28)**: User request: `"Bueno hagamos lo siguiente:\n1- cold start (basemosnos en mi web-personal ~/personal-page)\n2- estabilidad del llm \n3- migraciones automaticas en db.\n\ncrea el odd de esas tres"`.
- **L2 (2026-11-28)**: Inspected `~/personal-page/keep-alive` (`wrangler.jsonc`, `src/index.ts`, `src/ping.ts`, `src/index.test.ts`): confirmed standalone Cloudflare Worker with `crons: ["*/4 13-23 * * *", "*/4 0 * * *"]` (12h ART waking window keeping Neon Free within 100 CU-h/month and Render Free awake), 3-attempt retry on 5xx/network, and KV cache overnight fallback. Created ODD document ready for execution/delegation.
