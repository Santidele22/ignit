# Feature: Vigilia Self-Healing Pipeline (Zero-Touch Quality Gate, PDF Geometry & Closed-Loop Auto-Repair)

- **Objective**: Automate continuous Vigilia reader & extractor self-improvement toward ~100% quality across the entire catalog (including unread books) via the `ignit-triage` MCP, proactive anomaly discovery (`auditVersion` sweeps + statistical outliers + Canary Deep-Scan + SVG/mobile layout checks), and full Before→After traceability (`FormatAuditRun` ledger, Canary Hit Rate, Golden Corpus ratchet, and `/admin` telemetry).
- **Branch**: `feat/vigilia-self-healing-pipeline` (from `main`)
- **Delivery**: Phased work-unit commits (`T1`–`T6`), verified with full backend, web, and MCP test suites before push.
- **Test runners**: `pnpm --dir backend test`, `pnpm --dir backend lint`, `pnpm --dir backend build`, `pnpm --dir web test`, `node --test tools/ignit-triage-mcp/mcp.test.mjs`

## Specs

- **S1 — PDF Geometry & Subscript Preservation at Ingest (`reading.pdfjs.ts` — Ingest-Only Window)**:
  - User context: *"Por ejemplo el nuevo libro subido se subio con muchas fallas"* + *"los pdf/epubs se descartan."* (`backend/src/books/lib/book-file.ts:217` unlinks `file.path` right after `persistBookIgb1`).
  - **S1a — Subscript/Superscript inline attachment** (fixes Screenshot #6, `p0026.1152-1313`: `{(A : D ), ...} 1 1 2 2 n n`):
    - In `groupTextItemsIntoPageText` (`backend/src/books/reading/reading.pdfjs.ts:120-147`), sort items within a line band by ascending `x`, and attach smaller displaced items (`fontSize <= 0.85 * baseFontSize` and `|y - baseY| <= 0.65 * baseFontSize`) directly to their horizontally preceding token at `x` (converting ASCII digits/letters `0-9`, `+-=()`, `i`, `j`, `n`, `m` to Unicode subscripts/superscripts like `A₁`, `D₁`, `Dₙ` when `y < baseY`, or inline `^` / adjacent token when no Unicode glyph exists) instead of flushing them onto a separate trailing line.
  - **S1b — Multi-column & side-by-side table geometry** (fixes Screenshots #1, #2, #3, `p0031.1698`, `p0032.0064`, `p0032.1236`):
    - Lower `needsTab` threshold in `assemblePdfJsLine` (`reading.pdfjs.ts:69-73`) for tabular rows when `>= 3` consecutive lines share `>= 2` X-aligned column starts (supporting compact `8–9pt` academic tables whose column gaps are `6–14pt`).
    - Detect wide vertical gutters splitting two side-by-side blocks/tables on the same page (e.g. `LÍNEAS_FAC` beside `ARTÍCULOS` `stock stock_min dto` on p. 32) so each block is emitted sequentially instead of interleaving horizontally across the gutter.
  - Checks: unit tests in `reading.pdfjs.spec.ts` covering LaTeX out-of-stream subscripts (`{(A₁ : D₁), …, (Aₙ : Dₙ)}`), compact borderless tables (`gap = 8pt`), and side-by-side tabular blocks.

- **S2 — Deterministic Normalizer & Vigilia Reader Typography Cleanups (Works on New Uploads AND Existing `IGB1` via `reextract`)**:
  - **S2a — Unicode-aware de-hyphenation** (`reading.normalizer.ts`):
    - Join intra-paragraph and cross-line hyphenated breaks including Unicode ligatures (`ﬁ`, `ﬂ`, `\uFB00-\uFB04`) and accented letters (`\p{Ll}`), eliminating the 6 `ocr_noise` reports observed on book `#96`.
  - **S2b — Front-matter roman numerals & spaced-dot TOC leaders** (fixes Screenshot #8, `p0004.1019`, `p0005.1459`, `p0007.0229`, `p0007.0533`):
    - Strip standalone lowercase roman page numbers (`^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3}|xiv|xv)$`) at page boundaries in front matter (`page <= 20`).
    - Extend TOC detection and page-number cleanup to match spaced dot leaders (`(?:\.\s*){4,}`) and duplicated PDF hyperref page numbers (`156157` → `156`, `16162` → `161`).
  - **S2c — Arrow/mapping implicit lists & formal tuple line merges** (fixes Screenshots #5 & #7, `p0030.1144`, `p0051.0000`, `p0026.1905-2004`):
    - Detect paragraphs containing `>= 3` repeated mapping clauses (`<ident> (?:−→|->|→) <ident> : ...`) and split them into clean `type: 'list'` items.
    - Merge formal set/tuple expressions split mid-brace across consecutive chunks (`{ (codcli:codcli_dom), ... ,` + `(codpue:codpue_dom) }`).
  - **S2d — Flattened relational-table recovery on existing `IGB1` books** (`reading.normalizer.ts`):
    - Detect flattened relation dumps starting with `<UPPER_TABLE> <col1> <col2> ...` followed by repeating typed tuple patterns (like `FACTURAS`, `CLIENTES`, `VENDEDORES`, `ARTÍCULOS` in `#96`) when column schema is unambiguous, or flag them with a new deterministic audit rule `flattened_table` (`reason: 'broken_layout'`) so the AI auto-healer converts them via `set_table`.
  - **S2e — Vigilia CSS hyphenation restraint & geometric layout checks** (fixes Screenshots #4 & #7 in `web/`):
    - Disable `hyphens: auto` on technical/code-like tokens (words containing `_`, `:`, `/`, digits, or `ALL_CAPS`) and tune paragraph justification/hyphenation in Vigilia reader styles so Spanish technical prose doesn't split almost every line (`identifi-ca`, `(cod-postal)`).
    - Add automated layout/geometry checks in `web/` verifying zero `<text>`/`<rect>` bounding-box collisions in SVG diagrams and legible column widths / zero horizontal overflow in mobile (`375px`) & desktop (`1280px`) viewports (catching pure-UI defects invisible in JSON).
  - Checks: unit tests in `reading.normalizer.spec.ts`, `reading.audit.spec.ts`, and `web/` reader & SVG geometry tests.

- **S3 — Full-Catalog Versioned Audit, Statistical Outliers & Auto-Closure (`book-file.ts` + `reading.audit.ts`)**:
  - User request: *"como podemos lograr la auto-mejora del visor? para que cada error que haya se vaya arreglando automaticamente sin tener que esperar a que yo diga?"* + *"y si hay un libro que tiene errores pero como no se leen estan ahi. como puede saber el visor como mejorar esa pequeño fraccion para llegar al 100%"*
  - **S3a — Versioned `qualityScore` (`0.0–100.0`) & `auditVersion` across 100% of catalog**:
    - Define `AUDIT_RULESET_VERSION` (e.g. `v2`) and compute deterministic `qualityScore`, `defectDensity` (weighted defects per 1,000 chunks), and `byRuleId` counts (including `flattened_table` and `detached_subscripts`).
    - Persist `auditVersion`, `qualityScore`, `defectDensity`, and `outlierCount` per book so books with `0` reads or older `auditVersion` are automatically swept whenever a new rule is added.
  - **S3b — Rule-agnostic Statistical Outlier Detector ("Unknown Unknowns")**:
    - Score every `para` chunk against its own book's baseline distribution (digit/symbol/ALL_CAPS entropy spikes, runs of ultra-short chunks `< 45` chars, and impossible dangling syntactic endings like `,`, `de`, `la`, `(` before a non-continuation block), surfacing anomalous pages even before a named rule exists.
  - **S3c — Zero-touch audit & auto-closure**:
    - Run `auditReadingDocument` automatically inside `attachBookFile`, `reextractReading`, and `patchReadingChunks` (including pending-review books, cap `50`), and auto-close (`status = 'fixed'`, `resolvedBy = 'auto-audit'`) open reports whose rule/excerpt no longer fires.
  - Checks: unit tests in `reading.audit.spec.ts` (known rules, `qualityScore`, statistical outlier detection) and `books-admin.service.spec.ts`.

- **S4 — Traceability Ledger (`FormatAuditRun`), `/admin` Telemetry & `ignit-triage` MCP Upgrade**:
  - User request: *"Como vamos a medir para ver si realmente mejora o no? para tener trazabilidad"*
  - **S4a — Immutable Before→After Ledger (`FormatAuditRun` entity + migration)**:
    - Record an audit/repair run row on every `upload`, `reextract_book`, `patch_book_chunks`, or `canary_scan` storing: `bookId`, `actor` (`ingest` | `normalizer` | `mcp-auto-triage` | `admin`), `auditVersion`, `scoreBefore`, `scoreAfter`, `defectsBefore`, `defectsAfter`, `byRuleDelta` (JSON), `canarySampledPages`, `canaryDefectsFound`, and `createdAt`.
    - Enforce a **non-regression guardrail**: automatic patches that yield `scoreAfter < scoreBefore` or introduce new defects are rejected/rolled back and logged.
  - **S4b — Quality Telemetry API, MCP Tools & `/admin` Dashboard View**:
    - Add `GET /admin/format-reports/telemetry` and `POST /admin/format-reports/canary` (+ `get_quality_telemetry`, `record_canary_scan`, and `includePending` in `tools/ignit-triage-mcp/mcp.mjs`) exposing:
      1. Global catalog KPIs: mean `qualityScore`, `% books >= 98%`, `% catalog on latest auditVersion`, and rolling **Canary Hit Rate** (`defectsFound / sampledPages` on `100%`-scored books),
      2. Priority queues: user reports with screenshots first, unread/stale `auditVersion` books, lowest-score books, and top statistical outlier pages,
      3. Chronological Before→After improvement timeline (`scoreBefore → scoreAfter` deltas),
      4. Pattern clustering (`byRuleId` across distinct books) to flag systemic parser/visor bugs (`>= 2` books),
      5. A concise **"Calidad del Visor"** summary view in `web/` `/admin` displaying these KPIs, worst books, and recent Before→After deltas.
  - **S4c — Guarded `repair_text` op in `patch_book_chunks`**:
    - Add `op: 'repair_text'` (`{ id, text, reason }`) to `ai-refiner.parser.ts` and `tools/ignit-triage-mcp/mcp.mjs` with strict token-preservation / bounded edit-distance validation for repairing broken math/subscripts (`{(A : D )} 1 1` → `{(A₁ : D₁)}`) in `IGB1` books whose source PDF was already discarded.
  - Checks: migration + unit tests in `ai-refiner.parser.spec.ts`, `books-admin.service.spec.ts`, `web/` admin tests, and `tools/ignit-triage-mcp/mcp.test.mjs`.

- **S5 — Autonomous MCP Self-Improvement Loop (Golden Corpus Ratchet + Canary Deep-Scan Skill + `/schedule`)**:
  - User request: *"Ahora planiemos un plan para automatizar la mejora del visor con el mcp + los errores que vayan surgiendo y los errores que te mostre antes"* + *"es algo que se tiene que auto-mejorar todo el tiempo para lograr 100% efectivos."*
  - **S5a — Golden Regression Corpus with Score Ratchet (`reading.golden.spec.ts`)**:
    - Versioned fixture bank under `backend/src/books/reading/__fixtures__/golden/` seeded with the 8 real failure slices from `#96` (*Bases de datos*), `#97` (*AOSA*), `#87` (*Bate-Papo*), `#62`, and `#9`.
    - Enforce a monotonic **ratchet floor** in `pnpm --dir backend test` (corpus mean `qualityScore` and detector recall can only go up, never down, regardless of new books uploaded to production).
  - **S5b — Dedicated `vigilia-auto-triage` Skill (`.agents/skills/vigilia-auto-triage/SKILL.md`) for `/schedule`**:
    1. Call `get_quality_telemetry` + sweep any books behind `AUDIT_RULESET_VERSION` (`run_format_audit({ includePending: true })`).
    2. **Route 1 — Systemic Visor / Extractor / Normalizer Bug** (user screenshot UI bug, SVG/CSS issue, or `ruleId` across `>= 2` books): add fixture to `reading.golden.spec.ts` or `web/*.test.ts` (**RED**) → fix `reading.pdfjs.ts` / `reading.normalizer.ts` / `web/` (**GREEN**) → bump `AUDIT_RULESET_VERSION` + corpus ratchet → deploy → run `reextract_book` on affected books → verify positive `scoreBefore → scoreAfter` delta in ledger.
    3. **Route 2 — Book-Specific Content Defect** (`missing_diagram`, legacy `IGB1` flattened table, detached subscript): apply `patch_book_chunks` (`set_diagram`, `set_table`, `repair_text`, `merge`, `drop`) → verify positive `scoreAfter` delta → close report.
    4. **Route 3 — Canary Deep-Scan on `100%` / Unread Books**: sample top-3 statistical outlier pages + 2 random pages from `100%`-scored books, log result via `record_canary_scan` (updating **Canary Hit Rate**), and convert any newly discovered defect class into a deterministic rule in Route 1 so the entire catalog gets re-scanned.
  - Checks: golden corpus suite (`reading.golden.spec.ts`) + skill validation (`skill-creator` frontmatter/structure).

## Tasks

- `T1` (`S1`) [done] — Fix ingest-time PDF geometry in `reading.pdfjs.ts` (Screenshots #1, #2, #3, #6 for future uploads: inline subscripts/superscripts sorted by `x`, compact table `\t` threshold, side-by-side column gutter splitting) + unit tests (`reading.pdfjs.spec.ts` 8/8).
- `T2` (`S2`) [done] — Fix deterministic normalizer, audit rules, & Vigilia reader CSS/layout (Screenshots #4, #5, #7, #8 + `#96` `IGB1` rules: Unicode de-hyphenation, roman numerals, spaced-dot TOC + `hyperref` duplicate pages, `−→` arrow lists, `{ ... }` tuple merges, `flattened_table` & `detached_subscripts` rules, `web/` CSS `hyphens` restraint, and SVG/mobile geometry checks; `reading.normalizer.spec.ts` 10/10, `reading.audit.spec.ts` 8/8, `diagram.test.ts` 6/6).
- `T3` (`S3`) [done] — Add `AUDIT_RULESET_VERSION`, `qualityScore` (`0–100`), `defectDensity`, and statistical outlier detector in `reading.audit.ts`, plus automatic audit & auto-closure on upload, `reextractReading`, and `patchReadingChunks` (including unread & pending-review books; `reading.audit.spec.ts` 9/9, `format-reports-admin.spec.ts` 6/6, `books-admin.service.spec.ts` 19/19).
- `T4` (`S4`) [done] — Add `FormatAuditRun` traceability ledger (migration + Before→After deltas + non-regression guardrail), `/admin/format-reports/telemetry` & `/canary` endpoints, `/admin` "Calidad del Visor" UI panel, and `ignit-triage` MCP upgrades (`get_quality_telemetry`, `record_canary_scan`, `includePending`, `repair_text`; `format-reports-admin.spec.ts` 6/6, `run-migrations.spec.ts` 6/6, `mcp.test.mjs` 5/5).
- `T5` (`S5`) [done] — Create Golden Regression Corpus with score ratchet (`reading.golden.spec.ts` seeded with `#96` 8 cases + `#9`/`#62`/`#87`/`#97`, 10/10 with `reading.audit.spec.ts`) and `.agents/skills/vigilia-auto-triage/SKILL.md` (Routes 1–3 including Canary Deep-Scan) for `/schedule`.
- `T6` (`S1–S5`) [done] — Full verification suites passed (`backend`: 65/65 files, 504/504 tests, lint 0 errors, `nest build` OK; `web`: 61/61 files, 391/391 tests; `MCP`: 5/5 tests) + independent verifier blockers resolved (`FormatAuditRun.createdAt` SQLite compatibility, `\t` preservation in `reading.chunks.ts`, Spanish dialogue dash guard in `dehyphenateProse`, `reading.pdfjs.ts` gutter/heading bounds, `repair_text` text-only guard, `reading.audit-sync.ts` status deduplication). Ready for merge/deploy & live pass on `#96`/`#97` when user authorizes push.

## Log

- `L1` (2026-12-01): User requested: *"Ahora, como podemos lograr la auto-mejora del visor? para que cada error que haya se vaya arreglando automaticamente sin tener que esperar a que yo diga?"*, shared 8 screenshots of *Bases de datos* (`#96`) with *"Por ejemplo el nuevo libro subido se subio con muchas fallas / es algo que se tiene que auto-mejorar todo el tiempo para lograr 100% efectivos. / primero antes de implementar pensemos bien esto."*, confirmed *"los pdf/epubs se descartan."*, and requested *"Haz una investigacion y crea un odd con lo que veas"*.
- `L2` (2026-12-01): Investigated `book-file.ts`, `reading.pdfjs.ts`, `reading.normalizer.ts`, `reading.audit.ts`, `ai-refiner.service.ts`, `ai-refiner.prompt.ts`, and production chunks of `#96`/`#97`. Confirmed all 8 screenshots stem from 5 root causes + 3 pipeline gaps. Created `odd/tasks/vigilia-self-healing-pipeline.md`.
- `L3` (2026-12-01): User refined direction: *"Ahora planiemos un plan para automatizar la mejora del visor con el mcp + los errores que vayan surgiendo y los errores que te mostre antes"*. Updated specs around MCP-driven closed-loop triage.
- `L4` (2026-12-01): User asked how unread books and hidden edge cases reach 100% (*"y si hay un libro que tiene errores pero como no se leen estan ahi. como puede saber el visor como mejorar esa pequeño fraccion para llegar al 100%"*) and how improvement is measured (*"Como vamos a medir para ver si realmente mejora o no? para tener trazabilidad"*), then confirmed *"Si,"* followed by *"Crea solamente el odd y para en la implementacion"*.
- `L5` (2026-12-01): Finalized `odd/tasks/vigilia-self-healing-pipeline.md` incorporating `AUDIT_RULESET_VERSION` full-catalog sweeps, statistical outlier detection, Canary Deep-Scan + Canary Hit Rate, SVG/mobile geometry checks, `FormatAuditRun` Before→After traceability ledger, and `/admin` telemetry view. Stopped before implementation per user instruction (`T1`–`T6` all `pending`).
