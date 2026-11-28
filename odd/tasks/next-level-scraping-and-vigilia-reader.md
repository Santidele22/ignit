# Feature: Next-Level Scraping Pipeline (v7) & Vigilia Semantic Reader

- **Objective**: Close the remaining ~10% quality gap in PDF/EPUB extraction (90% → ~99%) and elevate the Vigilia web reader to native digital-edition fidelity through hypothesis-driven phases: (1) deterministic cross-page unification + native PDF `/Outlines` TOC, (2) Vigilia semantic rendering (`verse`, `table`, `footnote` popovers), reader format-report telemetry, and paginated mode, and (3) native `table`/`footnote` extraction (`IGB1` v7), risk-scored AI refiner prioritization, and selective VLM rescue on low-legibility pages.
- **Branch**: `feat/next-level-scraping-and-vigilia-reader`
- **Delivery strategy**: `feature-branch-chain` (recommended for >400 authored lines; confirm with user before opening PRs)
- **Test runner**: `pnpm --dir backend test`, `pnpm --dir backend lint`, `pnpm --dir backend build`, `pnpm --dir web test`, `ASTRO_TELEMETRY_DISABLED=1 XDG_CONFIG_HOME=/tmp pnpm --dir web exec astro check`

## Specs

### Phase 1 — Deterministic 90% → 95% (Zero API Cost)

- **S1 — Cross-Page Seam Unification (Backend)**:
  - **Hypothesis**: Unifying syntactic continuations across page boundaries (`code` blocks split across `prevChunk.page !== pageNum`, end-of-page hyphenated words, and isolated 1-char dropcaps) eliminates the most visible extraction seams in continuous reading.
  - **Requirements**:
    - Update `backend/src/books/reading/reading.extract.ts` (`L77-L80`) so adjacent `code` chunks merge across consecutive page breaks (`prevChunk.page === pageNum || prevChunk.page + 1 === pageNum`) while preserving indentation and language hints.
    - Extend `backend/src/books/reading/reading.normalizer.ts` with a deterministic cross-page pass for end-of-page hyphenated words (`const-\ntrucción` → `construcción`) and stray 1-char dropcap chunks immediately preceding a lowercase/continuation body paragraph.
    - Preserve strict idempotency (`normalize(normalize(doc)) === normalize(doc)`).
  - **Check**: Unit tests in `reading.normalizer.spec.ts` and `reading.golden-archetypes.spec.ts` (including cross-page code block, hyphenation, and dropcap fixtures) + count of split code blocks/trailing hyphens on existing fixtures.

- **S2 — Native PDF `/Outlines` (Bookmarks) TOC Extraction (Backend)**:
  - **Hypothesis**: Extracting the PDF Document Outline (`/Outlines` bookmarks) before falling back to text-pattern heuristics significantly improves chapter accuracy and reduces false TOC positives on technical and editorial PDFs.
  - **Requirements**:
    - Extract native PDF outline tree (title, target page, nesting depth) via `pdfjs-dist` (or Poppler outline dump) in `backend/src/books/reading/` and pass outline anchors into heading/TOC resolution (`reading.xml-blocks.ts` / `reading.normalizer.ts`).
    - When valid `/Outlines` exist, prefer outline-matched headings for TOC generation; keep current text heuristics as fallback when `/Outlines` is absent or empty.
  - **Check**: Unit tests verifying PDF with `/Outlines` produces exact TOC/heading levels and PDF without `/Outlines` falls back cleanly without regressions.

### Phase 2 — Vigilia Semantic Reader & Quality Telemetry

- **S3 — Semantic Rendering of `verse`, `table`, and `footnote` Popovers (Web)**:
  - **Hypothesis**: Giving `verse` (stanzas + hanging indent), `table` (responsive scrollable `<table>`), and `footnote` (interactive popover without leaving the paragraph) dedicated typography in Vigilia elevates perceived quality from "scraped PDF" to native digital edition.
  - **Requirements**:
    - Update `web/src/widgets/reading/renderItems.ts`, `web/src/features/book/lib/displayItems.ts`, and `web/src/features/book/reader/reader-stage.css`:
      - Add explicit `case 'verse'` rendering preserving stanza breaks and hanging indent for wrapped lines.
      - Add `case 'table'` rendering structured rows/headers inside a horizontally scrollable accessible wrapper (`<div class="reader-table-wrap"><table>...</table></div>`).
      - Add interactive `footnote` reference popover (`<sup>` trigger → accessible tooltip/popover showing linked footnote text, dismissible via Esc/click-outside) while keeping fallback rendering if no footnote target exists.
  - **Check**: Unit tests in `web/src/features/book/lib/displayItems.test.ts` + new rendering tests covering `verse`, `table`, and `footnote` popover DOM output; `pnpm --dir web test` and `astro check` 0 errors.

- **S4 — In-Reader Format Telemetry ("Reportar error de formato") (Backend + Web)**:
  - **Hypothesis**: Letting authenticated readers flag a broken paragraph (`bookId`, `chunkId`, `page`, optional short note/category) from Vigilia's selection menu creates a grounded real-world dataset of the remaining 10% failures and enables targeted single-page re-extraction.
  - **Requirements**:
    - Backend: add authenticated endpoint `POST /books/:id/format-reports` (and admin `GET /admin/books/:id/format-reports` or list) persisting lightweight `book_format_reports` (`bookId`, `userId`, `chunkId`, `page`, `reason`, `excerpt`, `createdAt`) with rate limiting and input validation.
    - Web: add a discreet `"Reportar formato"` action in Vigilia's selection/context menu sending `{ chunkId, page, reason, excerpt }`.
  - **Check**: Backend unit/controller specs for auth, validation, and persistence; web tests for selection action payload; `pnpm --dir backend test` + `pnpm --dir web test`.

- **S5 — True Paginated Mode (`Scroll / Páginas` Toggle) in Vigilia (Web)**:
  - **Hypothesis**: Offering an optional deterministic paginated mode (CSS multi-column or viewport-locked page slices with keyboard/tap page turns) alongside continuous virtualized scroll improves long-session comfort and aligns Web/Desktop with Android's `HorizontalPager`.
  - **Requirements**:
    - Extend Vigilia preferences (`web/src/features/book/lib/prefs.ts`) with `layoutMode: 'scroll' | 'paginated'` (default `'scroll'`, persisted).
    - Add a clean toggle in Reader Decks/Topbar and implement deterministic page-turn navigation (ArrowLeft/ArrowRight, click/tap zones, synced `progress.pct`/`chunkId`) without breaking highlights, marks, or lexicon popovers.
  - **Check**: Unit tests for `prefs.ts` + pagination offset/progress sync; `pnpm --dir web test` and `astro check` 0 errors.

### Phase 3 — 95% → 99% (Tables, Footnotes, Risk-Scored Refiner & Selective VLM)

- **S6 — Native `table` Grid Detection & `footnote` Anchor Linking (`IGB1` v7) (Backend)**:
  - **Hypothesis**: Detecting grid-aligned bounding boxes (`>=3` rows with aligned `x0` columns → `table`) and linking bottom-margin footnotes to inline `<sup>` numeric anchors (`footnote`) eliminates the two biggest structural breakages in academic and technical books.
  - **Requirements**:
    - Bump `READING_EXTRACTOR_VERSION` to `7` in `backend/src/books/reading/reading.types.ts` and extend `ReadingChunkType` with `'table'` and `'footnote'` (backward-compatible with existing `v6` IGB1 blobs in `web/src/entities/book/types.ts`).
    - Implement deterministic bbox grid detection in `backend/src/books/reading/reading.pdf-layout.ts` / `reading.xml-blocks.ts` emitting structured table rows/cells.
    - Replace destructive `isBareFootnoteLine` dropping (`reading.xml-blocks.ts:437`) with footnote extraction + anchor linking (`footnoteId` / `footnoteRef`) for PDF and preserve EPUB `<aside epub:type="footnote">`.
  - **Check**: Golden archetype tests with technical table PDF XML and academic footnote PDF XML verifying structured `table` and linked `footnote` chunks without regressing existing archetypes.

- **S7 — Risk-Scored AI Refiner Prioritization (Backend)**:
  - **Hypothesis**: Ranking refiner candidate batches by anomaly/risk score (punctuation/entropy anomalies, low OCR confidence, mixed-script/broken-line signals) instead of linear page-1-first truncation cleans the broken sections of long books (>100k words) within the same token budget.
  - **Requirements**:
    - Update `backend/src/books/ai/ai-refiner.service.ts` and `ai-refiner.prompt.ts` to compute a deterministic per-chunk risk score and select top-risk windows up to `REFINER_CHAR_BUDGET` (while preserving reading-order reassembly).
  - **Check**: Unit tests in `backend/src/books/ai/ai-refiner.spec.ts` proving a corrupted chunk near the end of a long book is prioritized over clean early pages.

- **S8 — Selective VLM Rescue on Low-Legibility Pages + Golden Benchmark (Backend)**:
  - **Hypothesis**: Escalating only pages that remain below a strict `hOCR x_wconf`/legibility threshold (<5% of pages: degraded scans, mixed 1+2 col layouts, complex tables/formulas) to a Vision-Language Model returning strict JSON blocks closes the final 95% → ~99% gap at negligible cost.
  - **Requirements**:
    - Add an opt-in, config-gated VLM page-rescue provider (`VLM_RESCUE_ENABLED`, API key/model env) in `backend/src/books/reading/reading.vlm-rescue.ts`, invoked only after `hOCR` still fails legibility gates (never on clean native pages), with strict schema validation and deterministic fallback to `hOCR` on timeout/error.
    - Add a reproducible golden benchmark script/suite (`reading.golden-archetypes.spec.ts` + benchmark runner) measuring corrupt-chunk rate, split code blocks, TOC accuracy, and legibility score across representative archetypes.
  - **Check**: Unit tests with mocked VLM responses (valid schema, invalid JSON fallback, timeout fallback, gate not triggered on clean pages) + full backend suite green.

## Tasks

| ID | Spec | Route | Status | Allowed Edit Surfaces | Evidence |
|---|---|---|---|---|---|
| T1 | S1 | worker | done | `backend/src/books/reading/reading.extract.ts`, `backend/src/books/reading/reading.normalizer.ts`, `backend/src/books/reading/*.spec.ts` | `4515115` (`reading.normalizer.spec.ts` 5/5) |
| T2 | S2 | worker | done | `backend/src/books/reading/reading.pdf-outlines.ts`, `backend/src/books/reading/reading.extract.ts`, `backend/src/books/reading/reading.xml-blocks.ts`, `backend/src/books/reading/*.spec.ts` | `f6096d0` (`reading.pdf-outlines.spec.ts` 3/3) |
| T3 | S3 | worker | done | `web/src/entities/book/types.ts`, `web/src/features/book/lib/displayItems.ts`, `web/src/widgets/reading/renderItems.ts`, `web/src/features/book/reader/reader-stage.css`, `web/src/features/book/lib/*.test.ts` | `dc1c7c7` (`displayItems.test.ts` 10/10) |
| T4 | S4 | worker | done | `backend/src/books/entities/format-report.entity.ts`, `backend/src/books/books.controller.ts`, `backend/src/books/books.service.ts`, `backend/src/books/*.spec.ts`, `web/src/features/book/api/books.ts`, `web/src/widgets/reading/*` | `cc70a9a` (`format-report.spec.ts` 6/6) |
| T5 | S5 | worker | done | `web/src/features/book/lib/prefs.ts`, `web/src/widgets/reading/renderWindow.ts`, `web/src/widgets/reading/init.ts`, `web/src/features/book/reader/*`, `web/src/features/book/lib/*.test.ts` | `1f857d8` (`prefs.test.ts` 5/5) |
| T6 | S6 | worker | done | `backend/src/books/reading/reading.types.ts`, `backend/src/books/reading/reading.pdf-layout.ts`, `backend/src/books/reading/reading.xml-blocks.ts`, `backend/src/books/reading/reading.epub.ts`, `backend/src/books/reading/*.spec.ts` | `0b48fdb` (`reading.golden-archetypes.spec.ts` 6/6) |
| T7 | S7 | worker | done | `backend/src/books/ai/ai-refiner.service.ts`, `backend/src/books/ai/ai-refiner.prompt.ts`, `backend/src/books/ai/ai-refiner.spec.ts` | `ai-refiner.spec.ts` 12/12 |
| T8 | S8 | worker | done | `backend/src/books/reading/reading.vlm-rescue.ts`, `backend/src/books/reading/reading.extract.ts`, `backend/src/books/reading/reading.ocr-rescue.ts`, `backend/src/books/reading/*.spec.ts` | `db14b34` (`reading.vlm-rescue.spec.ts` 2/2) |

## Delegation Notes for Next Agent

- **Execution order**: Phase 1 (`T1`, `T2`) → Phase 2 (`T3`, `T4`, `T5`) → Phase 3 (`T6`, `T7`, `T8`). Note that `T3` and `T6` share the `ReadingChunkType` contract (`'table'`, `'footnote'`), so align `web/src/entities/book/types.ts` and `backend/src/books/reading/reading.types.ts` cleanly.
- **TDD & work-unit commits**: Create branch `feat/next-level-scraping-and-vigilia-reader` from `main`, observe RED → GREEN per task, and make one reviewable work-unit commit per completed task (`T1..T8`).
- **Verification gate**: Tasks touching DB schema (`T4`), `IGB1` format (`T6`), or external AI/VLM calls (`T7`, `T8`) are High Risk (items 1, 3) and require an independent read-only `pro` verifier before closing each phase.
- **Mirror**: Refresh Engram `topic_key: odd/next-level-scraping-and-vigilia-reader/tasks` on every task transition.

## Log

- **L1 (2026-11-28)**: User request: `"Bueno como podemos llevar nuestro visor al siguiente nivel? como podemos lograr que el scrapeo sea 100% perfecto. hoy lo veo en un 90%. no tiremos por tirar que cada propuesta este fundada en alguna hipotesis"` → `"Dale, me gusta el orden sugerido y resolvamos todos las hipotesis: genera el odd para delegarse a otro agente"`.
- **L2 (2026-11-28)**: Audited v6 extraction pipeline (`backend/src/books/reading/`), AI refiner (`backend/src/books/ai/`), and Vigilia reader (`web/src/widgets/reading/`, `web/src/features/book/`). Confirmed concrete gaps: cross-page code split (`reading.extract.ts:77-80`), missing `/Outlines` TOC parsing, absent `table`/`footnote` chunk types (`reading.types.ts:5-16`, `reading.xml-blocks.ts:437`), linear-only refiner truncation (`ai-refiner.prompt.ts:6`), missing `verse`/`table`/footnote-popover rendering (`renderItems.ts`), scroll-only `renderWindow.ts`, and no VLM fallback after low-confidence `hOCR`. Created ODD document ready for delegation.
