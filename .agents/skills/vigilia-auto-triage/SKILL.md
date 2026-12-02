---
name: vigilia-auto-triage
description: Autonomous self-healing playbook for Ignit's Vigilia reader using the ignit-triage MCP, Before->After telemetry, Golden Regression Corpus, and Canary Deep-Scan. Use on /schedule or on-demand format triage.
---

# Vigilia Auto-Triage & Self-Healing Playbook

Use this skill when running scheduled (`/schedule`) or on-demand quality triage against production Ignit via `ignit-triage` MCP.

## Step 1: Collect Telemetry & Sweep Stale Catalog Books

1. Call `get_quality_telemetry` (`ignit-triage`) to inspect:
   - `priorityQueue.userReportsWithScreenshots` (highest priority: real reader reports with screenshots)
   - `priorityQueue.lowestScoreBooks` (books with lowest `qualityScore`)
   - `priorityQueue.staleOrUnauditedBooks` (unread or older `auditVersion` books)
   - `patternClusters` (systemic rules firing across `>= 2` books)
2. Sweep up to 20 stale/unaudited books (including pending-review uploads) with:
   `run_format_audit({ limit: 20, includePending: true })`

## Step 2: Route Each Defect

### Route 1 — Systemic Visor, Extractor, or Normalizer Bug
Trigger: User screenshot shows a UI/CSS/SVG defect, OR the same `rule` appears across `>= 2` distinct books in `patternClusters`.
1. Add the failing slice to `backend/src/books/reading/reading.golden.spec.ts` (or `web/` tests) and observe **RED**.
2. Fix the root cause in `reading.pdfjs.ts`, `reading.normalizer.ts`, `reading.audit.ts`, or `web/src/features/book/`.
3. Bump `AUDIT_RULESET_VERSION` if a new audit rule was added, and ratchet `GOLDEN_MIN_MEAN_SCORE` upward.
4. Run full suites (`pnpm --dir backend test`, `pnpm --dir backend lint`, `pnpm --dir backend build`, `pnpm --dir web test`, `node --test tools/ignit-triage-mcp/mcp.test.mjs`).
5. After deploy, call `reextract_book({ bookId })` on affected books and verify positive `scoreBefore -> scoreAfter` deltas in `get_quality_telemetry`.

### Route 2 — Book-Specific Content Defect
Trigger: `missing_diagram`, legacy `IGB1` `flattened_table`, `detached_subscripts`, or isolated `broken_layout` / `ocr_noise`.
1. Inspect surrounding chunks with `get_book_chunks({ bookId, page })` (never invent missing data).
2. Apply targeted patches via `patch_book_chunks`:
   - `set_diagram` (`sequence` or `flow`) for figures described in the surrounding text.
   - `set_table` for flattened relational/data tables (`headers`, `rows`).
   - `repair_text` for detached math subscripts or ligature glitches.
   - `merge` / `drop` for split paragraphs or layout noise.
3. Backend enforces the non-regression guardrail (`scoreAfter >= scoreBefore`) and auto-closes resolved `auto_audit` reports. For user-submitted reports, call `update_format_report({ reportId, status: 'fixed', resolutionNote })`.

### Route 3 — Canary Deep-Scan on 100% / Unread Books
Trigger: After clearing priority queues, sample 1–2 books at `qualityScore === 100` (especially unread ones).
1. Inspect 3–5 pages (prioritizing pages with dense numbers/symbols or short blocks) via `get_book_chunks`.
2. Record the sampling result via `record_canary_scan({ bookId, sampledPages, defectsFound, notes })` so `canaryHitRate` tracks true unseen defect leakage.
3. If a new defect class is found, convert it into a deterministic rule via **Route 1** so the entire catalog gets re-audited automatically.
