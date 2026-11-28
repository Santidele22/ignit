# Feature: Admin Error Reports — Phase 1

- **Objective**: Allow readers in Vigilia to report formatting/rendering errors (with optional text description, category, screenshot, and automatic context) and surface deduplicated error batches in a new "Errores" tab in `/admin` for continuous triage.
- **Branch**: `feat/admin-error-reports-phase1`
- **Delivery**: Work-unit commits on feature branch; independent verification before close.
- **Test runners**: `pnpm --dir backend test`, `pnpm --dir web test`

## Specs

- **S1 — Extended `BookFormatReport` & DB Migration**:
  - Extend `book_format_reports` (`BookFormatReport` entity + TypeORM migration `1796000000000-FormatReportsBatch.ts` + `BaselineSchema.ts`) with: `status` (`open` | `in_progress` | `fixed` | `wontfix`, default `open`), `description` (`text`, nullable), `screenshotKey` (`varchar(255)`, nullable), `screenshotMime` (`varchar(64)`, nullable), `metadata` (`text`, nullable JSON string for `extractorVersion`, `viewport`, `platform`, `theme`, `fontSize`), `reportCount` (`int`, default `1`), `resolvedAt` (`timestamp`, nullable), `resolvedBy` (`text`, nullable), `resolutionNote` (`text`, nullable), `updatedAt` (`timestamp`).
  - Check: `backend/src/database/run-migrations.spec.ts` and `backend/src/books/format-report.spec.ts`.
- **S2 — Reader Report Submission (`POST /books/:id/format-reports`)**:
  - Accept optional `description` (max 2000 chars), `metadata` (bounded object), and `screenshotDataUrl` (`image/png`, `image/jpeg`, `image/webp`, max 600 KB decoded).
  - Deduplicate open reports on `(bookId, chunkId, reason)`: if an `open` report exists, increment `reportCount`, update `updatedAt`, and attach `description`/`screenshotKey`/`excerpt`/`metadata` if newly provided.
  - Store screenshots via `BookStorage.putBuffer` under `reports/book-<id>/<uuid>.<ext>`.
  - Check: `backend/src/books/format-report.spec.ts`.
- **S3 — Admin Format Reports API (`GET /admin/format-reports`, `PATCH /admin/format-reports/:id`, `GET /admin/format-reports/:id/screenshot`)**:
  - Admin-only (`@Roles(['admin'])`).
  - `GET /admin/format-reports`: paginated (`page`, `pageSize`), filterable by `status` (`open` | `in_progress` | `fixed` | `wontfix` | `all`), `reason`, `bookId`; includes book `title`, `author`, `extractorVersion`.
  - `PATCH /admin/format-reports/:id`: updates `status` and optional `resolutionNote`; sets `resolvedBy` and `resolvedAt` when moving to `fixed`/`wontfix` (clears when reopened).
  - `GET /admin/format-reports/:id/screenshot`: streams screenshot bytes with `Content-Type` and `X-Content-Type-Options: nosniff` (or `404` if missing).
  - Check: `backend/src/books/admin/books-admin.controller.spec.ts` or `backend/src/books/format-report.spec.ts`.
- **S4 — Vigilia Reader UI (Button + Report Modal)**:
  - Add a visible report button in `ReaderTopbar.astro` (usable even without text selection) and keep `#reportFormatBtn` in `ReaderMargins.astro` so both open the report modal in `ReaderVigiliaOverlays.astro`.
  - Modal allows selecting `reason`, writing `description`, uploading or pasting (`Ctrl+V`) an image (client-side compressed to WebP/JPEG <= 500 KB), and automatically attaches `bookId`, `page`, `chunkId`, `excerpt`, and `metadata` (`viewport`, `platform: 'web'`, `theme`, `fontSize`).
  - Check: `web` build/typecheck + unit tests.
- **S5 — Admin "Errores" Tab (`AdminQueueApp.tsx`)**:
  - Add `"Errores"` tab alongside `"Pendientes"` and `"Publicados"` in `AdminQueueApp.tsx`, with open count badge.
  - Display batched reports with status filter, `reportCount` badge, book title + link to `/lecturas/:bookId?page=:page`, `chunkId`, `reason`, `description`, `excerpt`, `metadata`, screenshot preview, and inline status/resolution actions.
  - Check: `web/src/features/admin/lib/*.test.ts` + `pnpm --dir web test`.

## Tasks

- `T1` (`S1-S5`, coordinator): Create branch, feature doc, and Engram mirror — `done`
- `T2` (`S1, S2, S3`, coordinator): Backend entity, migration, storage, service, admin endpoints & tests — `done` (`pnpm --dir backend test && lint && build` green)
- `T3` (`S4`, coordinator): Vigilia reader report button, modal, client compression & API wiring — `done`
- `T4` (`S5`, coordinator): Admin "Errores" tab, API client, UI & tests — `done` (`astro check` 0 errors, `pnpm --dir web test` 57 files / 369 tests green)
- `T5` (`S1-S5`, verifier `pro`): Independent read-only verification & full test suites — `done` (all 4 verifier blockers fixed; `backend test` 60/60, `backend lint` 0 errors, `backend build`, `backend e2e` targeted, `web astro check` 0 errors, `web test` 57/57 green)

## Log

- **L1 (2026-11-28)**: User request: "Me gusta. sumemos al admin un \"errores\" y que se vayan subiendo los lotes de errores ahi. empecemos la tarea por la fase 1"
- **L2 (2026-11-28)**: Explored existing `BookFormatReport`, `ReaderMargins.astro`, `markActions.ts`, `AdminQueueApp.tsx`, `BooksAdminController`, `BookStorage`. Created `feat/admin-error-reports-phase1` and initialized tracking.
- **L3 (2026-11-28)**: Independent `pro` verifier caught 4 blockers (`resolvedAt` timestamp type on SQLite, 100 KB Express JSON limit, `page`/`pageSize` whitelist stripping, Neon Auth screenshot proxy) plus edge cases. All fixed and re-verified.
