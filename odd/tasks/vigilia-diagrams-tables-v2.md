# Feature: Vigilia Diagrams v2 (Deterministic Detector, SVG Layout Polish & Language Tables)

- **Objective**: (1) Add a zero-cost deterministic diagram detector to surface missing diagrams automatically, (2) fix SVG flow layout overlaps (edge labels & box sizing) observed in production (`Figura 1. Control de versiones local.`) plus `chunk.items` duplicate-glyph repair, and (3) fix tables & bilingual glossaries in language/technical books (e.g. *Bate-Papo* `#87`).
- **Branch**: `feat/vigilia-diagrams-tables-v2` (from `main`)
- **Delivery**: Work-unit commits per track (backend + web + MCP), verified with full suites before push.
- **Test runners**: `pnpm --dir backend test`, `pnpm --dir backend lint`, `pnpm --dir backend build`, `pnpm --dir web test`, `node --test tools/ignit-triage-mcp/mcp.test.mjs`

## Specs

- **S1 — Deterministic Diagram Detector (Priority 1)**:
  - User request: *"No primero el detector determinista de diagramas."* / *"como podemos hacer de esto un modelo determinista que enseguida detecte un diagrama?"*
  - Add a deterministic rule `missing_diagram` (`reason: 'missing_content'`) in `backend/src/books/reading/reading.audit.ts` that flags `caption` or short `para` chunks matching `^(?:Fig\.|Figura|Figure|Diagrama|Esquema)\s+\d+` that are NOT already `type: 'diagram'`.
  - Apply a deterministic negative filter excluding UI screenshots and numeric plots (`captura de pantalla`, `screenshot`, `window`, `dialog`, `GNOME`, `profiling`, `plot`, `graph`, `chart`, `as a function of`).
  - Optional PDF extraction signal: in `reading.pdfjs.ts`, detect pages with vector/image drawing primitives (`OPS.paintImageXObject`, `OPS.stroke`, `OPS.constructPath`) to strengthen diagram candidacy on newly uploaded PDFs.
  - Checks: unit tests in `reading.audit.spec.ts` covering positive captions, already-converted `diagram` chunks (not flagged), and negative UI/plot captions (not flagged).

- **S2 — Diagram SVG Layout Polish & List-Item Glyph Fix (Priority 2)**:
  - User request: *"para mejorar los diagramas por ejemplo (imagen 1)"* — screenshot of `Figura 1. Control de versiones local.` in Pro Git (`#9`, p. 15) shows edge labels (`checkout / checkin`, `parche 1 → 2 → 3`) overflowing the 56px gap and colliding with node boxes and titles (`Base de Versiones Local`).
  - Upgrade `renderFlowSvg` in `web/src/features/book/lib/diagram.ts`:
    - Dynamic node width per node based on `label` and `sub` length (minimum 152px, padding ≥ 28px), with clean 2-line wrapping when a label is long.
    - Dynamic horizontal gap between adjacent `LR` nodes sized from the longest connecting edge label (`Math.max(76, labelWidth + 28)`), with a `var(--w-panel)` pill backdrop behind edge labels so text never collides with lines or boxes.
    - Auto-switch `LR` → `TB` when total `LR` width exceeds a readable threshold (e.g. `> 920px` or `>= 5` wide nodes) so diagrams remain legible on mobile and desktop reading columns.
    - Curved quadratic Bézier arcs (`<path d="M ... Q ...">`) for non-adjacent edges (`a → c` skipping `b`) so arrows never cut through intermediate boxes.
  - Bonus polish in `backend/src/books/reading/reading.normalizer.ts`: when `duplicateGlyphCorrupted` is true, also repair `chunk.items` on `list` chunks (fixes remaining doubled letters in list items like page 20 of book `#62`).
  - Checks: unit tests in `web/src/features/book/lib/diagram.test.ts` (asserting non-overlapping node/edge coordinates, pill backdrop, curved non-adjacent arcs, and auto-TB fallback) + `reading.normalizer.spec.ts` (list `items` repair).

- **S3 — Deterministic Tables & Bilingual Language Glossaries (Priority 3)**:
  - User request: *"que hacemos con las tablas por ejemplo en los libros de portugues?"* (observed in `#87` *Bate-Papo: An Introduction to Portuguese*).
  - **S3a — No false `<thead>` promotion**: in `backend/src/books/reading/reading.epub.ts`, populate `chunk.headers` ONLY when the source HTML table has real `<thead>`/`<th>` cells; in `web/src/features/book/lib/displayItems.ts`, do not auto-promote row 0 to `<thead>` when row 0 matches the same data pattern as subsequent rows (e.g. `Sim – Yes | quando – when`).
  - **S3b — Bilingual glossary table detector**: in `reading.normalizer.ts`, detect prose blocks containing ≥3 repeated `term – translation` pairs separated by en-dash/em-dash (`–` / `—`) and deterministically convert them into 2-column `table` chunks (`headers: []`, `rows: [[term, translation], ...]`).
  - **S3c — PDF multi-column table detection**: in `reading.pdf-layout.ts`, detect ≥3 consecutive lines with ≥2 horizontally aligned segments and emit structured `type: 'table'` rows instead of flattening them into prose.
  - **S3d — Manual/MCP `set_table` patch**: add `op: 'set_table'` (`{ headers?: string[], rows: string[][] }`) with strict validation to `ai-refiner.parser.ts`, `books-admin.service.ts` (persisting to IGB1), and `tools/ignit-triage-mcp/mcp.mjs`.
  - Checks: unit tests in `reading.epub.spec.ts`, `reading.normalizer.spec.ts`, `reading.pdf-layout.spec.ts`, `displayItems.test.ts`, and `tools/ignit-triage-mcp/mcp.test.mjs`.

## Tasks

- `T1` (`S1`) [inline] `done` — Add deterministic `missing_diagram` detector in `reading.audit.ts` + tests (`reading.audit.spec.ts` 7/7)
- `T2` (`S2`) [inline] `done` — Upgrade `renderFlowSvg` in `web/src/features/book/lib/diagram.ts` (dynamic widths/gaps, label pills, curved non-adjacent arcs, auto-TB) + `chunk.items` glyph repair in `reading.normalizer.ts` + tests (`diagram.test.ts` 5/5, `reading.normalizer.spec.ts` 6/6)
- `T3` (`S3a`, `S3b`) [inline] `done` — Fix false `<thead>` promotion in `reading.epub.ts` & `displayItems.ts` + add bilingual glossary table detector + tests (`reading.epub.spec.ts` 20/20, `reading.normalizer.spec.ts` 7/7, `displayItems.test.ts` 11/11)
- `T4` (`S3c`, `S3d`) [inline] `done` — Add PDF aligned-column table detection + `set_table` patch in backend & `ignit-triage` MCP + tests (`reading.pdfjs.spec.ts` 5/5, `reading.normalizer.spec.ts` 8/8, `mcp.test.mjs` 5/5)
- `T5` (`S1–S3`) [inline] `done` — Full backend (`64/64`, `495/495`, lint 0, build OK), web (`61/61`, `390/390`), and MCP (`5/5`) verification green on `feat/vigilia-diagrams-tables-v2` (ready to merge/deploy for live spot-check on `#9` & `#87`).

## Log

- `L1` (2026-12-01): User requested: *"No primero el detector determinista de diagramas."* and *"Crea un odd para los dos tareas y para mejorar los diagramas por ejemplo (imagen 1)"* with screenshot of `Figura 1. Control de versiones local.` showing edge-label/box text collision in `flow` diagrams.
- `L2` (2026-12-01): Created `odd/tasks/vigilia-diagrams-tables-v2.md` and mirrored to Engram (`odd/vigilia-diagrams-tables-v2/tasks`). Ready to start `T1` upon user go-ahead.
