# Feature: Admin Error Reports — Phase 2 (Deterministic Audit & Auto-Batching)

- **Objective**: Add a deterministic post-extraction quality auditor (`auditReadingDocument`) that detects formatting/OCR/layout invariants and pushes deduplicated batches into `book_format_reports`, plus an admin re-extraction trigger that auto-closes resolved issues.
- **Branch**: `feat/admin-error-reports-phase1`
- **Test runners**: `pnpm --dir backend test`, `pnpm --dir web test`

## Specs

- **S1 — Deterministic Auditor (`reading.audit.ts`)**:
  - Pure function `auditReadingDocument(doc)` detecting: `missing_content` (empty doc / `ocrPending` / mid-book empty pages), `ocr_noise` (replacement/PUA chars, mojibake, mid-word hyphen splits), `split_code` (adjacent split code chunks), `bad_heading` (overlong headings >180 chars or repeated running headers >=3 pages), `broken_layout` (unmerged cross-page sentence breaks).
  - Capped at `MAX_AUDIT_ISSUES_PER_BOOK` (15) to keep batches actionable.
- **S2 — Admin Audit & Reprocess Endpoints (`FormatReportsAdminController`)**:
  - `POST /admin/format-reports/audit`: audits one book (`bookId`) or a batch of published books (`limit`, default 20), upserts deduplicated `open` reports (`userId: 'system:audit'`, `metadata.source: 'auto_audit'`), returns `{ auditedBooks, issuesFound, reportsCreated, reportsUpdated }`.
  - `POST /admin/format-reports/books/:bookId/reextract`: runs `reextractReading(bookId)`, re-audits the new document, and auto-marks resolved `open`/`in_progress` reports for that book as `fixed`.
- **S3 — Admin UI (`AdminFormatReportsPanel.tsx`)**:
  - Add `"Auditar catálogo"` button in toolbar, `"Auto"` badge on `auto_audit` reports, and `"Re-extraer libro"` action button on report cards.

## Tasks

- `T1` (`S1`): Implement `reading.audit.ts` + `reading.audit.spec.ts` — `done` (`5` tests green)
- `T2` (`S2`): Implement `auditFormatReports` & `reextractAndResolveBook` in `BooksAdminService` + `FormatReportsAdminController` + specs — `done` (`backend test` 61/61, `lint` 0 errors, `build` green)
- `T3` (`S3`): Wire `audit` & `reextract` in `admin-api.ts`, `AdminFormatReportsPanel.tsx` & tests — `done` (`astro check` 0 errors, `web test` 57/57 green)
- `T4` (`S1-S3`): Full backend & web test/lint/typecheck verification — `done`
