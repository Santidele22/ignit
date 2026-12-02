import { getJson, patchJson, postJsonReturning } from '../../../shared/api/authorizedHttp';
import type { FirewallReport } from './admin-firewall';
import type { AdminQueueBook, AdminQueuePage } from './admin-queue';

/**
 * Client of the admin review surface (S4 endpoints, S5 dashboard).
 *
 * Reuses the authorized fetch helpers (`authorizedHttp.ts` → `http.ts`), so the
 * session cookie and — in managed mode — the bearer token travel exactly like
 * every other authenticated call of the app.
 */
export type ReviewDecision = 'approved' | 'rejected';

export type ReviewRequestBody = {
	decision: ReviewDecision;
	note?: string;
	/** Only an explicit flag publishes the book as part of an approval. */
	publish?: boolean;
};

export type DailyIngestHistoryBook = {
	id: number;
	title: string;
	author: string;
	published: boolean;
	reviewedAt: string;
};

export type DailyIngestHistoryDay = {
	day: string;
	books: DailyIngestHistoryBook[];
};

export type DailyIngestHistory = {
	days: DailyIngestHistoryDay[];
	total: number;
};

export type AdminQueueQuery = {
	page?: number;
	pageSize?: number;
	review?: 'pending' | 'approved' | 'rejected';
	published?: boolean;
};

/** Rows per page of the queue; the backend clamps to the shared window. */
export const ADMIN_QUEUE_PAGE_SIZE = 20;

/** `GET /admin/books` — one page of the review queue or published catalog. */
export function fetchAdminQueue(query: AdminQueueQuery = {}): Promise<AdminQueuePage> {
	const page = Math.max(1, Math.trunc(query.page ?? 1));
	const pageSize = Math.max(1, Math.trunc(query.pageSize ?? ADMIN_QUEUE_PAGE_SIZE));
	const params = new URLSearchParams();
	if (query.published !== undefined) {
		params.set('published', String(query.published));
		if (query.review) params.set('review', query.review);
	} else {
		params.set('review', query.review ?? 'pending');
	}
	params.set('page', String(page));
	params.set('pageSize', String(pageSize));

	return getJson<AdminQueuePage>(`/admin/books?${params.toString()}`);
}

/** `POST /admin/books/:id/review` — records the decision, answers the new row. */
export function submitAdminReview(id: number, body: ReviewRequestBody): Promise<AdminQueueBook> {
	return postJsonReturning<AdminQueueBook>(`/admin/books/${id}/review`, body);
}

/** `POST /admin/books/:id/unpublish` — immediately removes a book from the public catalog. */
export function unpublishAdminBook(id: number, note?: string): Promise<AdminQueueBook> {
	const trimmed = note?.trim();
	return postJsonReturning<AdminQueueBook>(
		`/admin/books/${id}/unpublish`,
		trimmed ? { note: trimmed } : {},
	);
}

/** `GET /admin/books/:id/firewall` — stored pipeline report of one upload. */
export function fetchFirewallReport(id: number): Promise<FirewallReport> {
	return getJson<FirewallReport>(`/admin/books/${id}/firewall`);
}

/** Editorial style reference type served by `GET /admin/ai/style-reference`. */
export type StyleReference = {
	role: string;
	securityBoundary: string;
	qualityLabel: string;
	qualityRubric: Array<{ score: number; description: string }>;
	safetyRule: string;
	outputShape: string;
	inputs: { readingText: string; maxCharacters: number };
	neverJudges: string[];
};

/** `GET /admin/ai/style-reference` — what the LLM actually judges with. */
export function fetchStyleReference(): Promise<StyleReference> {
	return getJson<StyleReference>('/admin/ai/style-reference');
}

export type ClutterItem = {
	id: string;
	page: number;
	text: string;
	reason: string;
	action: 'dropped' | 'recommended';
};

export type BookClutterResponse = {
	bookId: number;
	refinedByAi: boolean;
	clutter: ClutterItem[];
};

export type RefineSummaryResponse = {
	bookId: number;
	applied: boolean;
	model?: string;
	reclassified: number;
	merged: number;
	dropped: number;
	clutter?: ClutterItem[];
};

/** `GET /admin/books/:id/clutter` — AI-detected clutter list for one book. */
export function fetchBookClutter(id: number): Promise<BookClutterResponse> {
	return getJson<BookClutterResponse>(`/admin/books/${id}/clutter`);
}

/** `POST /admin/books/:id/clutter/drop` — drops recommended clutter chunks. */
export function dropBookClutter(
	id: number,
	chunkIds: string[],
): Promise<{ bookId: number; dropped: number; clutter: ClutterItem[] }> {
	return postJsonReturning(`/admin/books/${id}/clutter/drop`, { chunkIds });
}

/** `POST /admin/books/:id/refine` — re-runs LLM structural refiner. */
export function rerunBookRefinement(id: number): Promise<RefineSummaryResponse> {
	return postJsonReturning(`/admin/books/${id}/refine`, {});
}

/** `POST /admin/books/:id/refine/revert` — restores deterministic baseline. */
export function revertBookRefinement(id: number): Promise<{ bookId: number; reverted: boolean }> {
	return postJsonReturning(`/admin/books/${id}/refine/revert`, {});
}

/** `POST /admin/books/:id/reextract` — re-extracts from stored PDF + re-runs LLM refiner. */
export function reextractBookReading(
	id: number,
): Promise<RefineSummaryResponse & { totalChunks: number }> {
	return postJsonReturning(`/admin/books/${id}/reextract`, {});
}

export type AdminChunkType =
	| 'para'
	| 'heading'
	| 'verse'
	| 'toc'
	| 'quote'
	| 'list'
	| 'dedication'
	| 'meta'
	| 'caption'
	| 'code';

export type AdminReadingChunk = {
	id: string;
	page: number;
	type: AdminChunkType;
	level?: 1 | 2 | 3;
	align?: 'left' | 'center' | 'right';
	text: string;
};

export type AdminReadingChunksResponse = {
	bookId: number;
	refinedByAi: boolean;
	totalChunks: number;
	filteredTotal: number;
	chunks: AdminReadingChunk[];
};

export type AdminChunkPatch =
	| { op: 'reclassify'; id: string; type: AdminChunkType; level?: 1 | 2 | 3 }
	| { op: 'drop'; id: string; reason?: string }
	| { op: 'merge'; id: string };

/** `GET /admin/books/:id/chunks` — lists reading.json chunks for manual editing. */
export function fetchBookChunks(
	id: number,
	query: { page?: number; q?: string; offset?: number; limit?: number } = {},
): Promise<AdminReadingChunksResponse> {
	const params = new URLSearchParams();
	if (typeof query.page === 'number' && Number.isFinite(query.page)) {
		params.set('page', String(query.page));
	}
	if (query.q && query.q.trim()) params.set('q', query.q.trim());
	if (typeof query.offset === 'number') params.set('offset', String(query.offset));
	if (typeof query.limit === 'number') params.set('limit', String(query.limit));
	const qs = params.toString();
	return getJson<AdminReadingChunksResponse>(
		`/admin/books/${id}/chunks${qs ? `?${qs}` : ''}`,
	);
}

/** `PATCH /admin/books/:id/chunks` — applies manual structural patches to reading.json. */
export function patchBookChunks(id: number, patches: AdminChunkPatch[]): Promise<void> {
	return patchJson(`/admin/books/${id}/chunks`, { patches });
}

export type AdminAiHealth = {
	configured: boolean;
	primaryHost: string | null;
	model: string | null;
	fallbackConfigured: boolean;
	reachable: boolean;
	latencyMs: number | null;
	error?: string;
};

/** `GET /admin/ai/health` — diagnostic probe for the configured LLM provider. */
export function fetchAdminAiHealth(): Promise<AdminAiHealth> {
	return getJson<AdminAiHealth>('/admin/ai/health');
}

/** `GET /admin/catalog/daily-ingest/history` — recent automated ingestions, grouped by day. */
export function fetchDailyIngestHistory(days = 14): Promise<DailyIngestHistory> {
	const params = new URLSearchParams({ days: String(Math.max(1, Math.trunc(days))) });
	return getJson<DailyIngestHistory>(`/admin/catalog/daily-ingest/history?${params.toString()}`);
}

/** `POST /admin/catalog/daily-ingest` — runs one automated ingestion now (admin session). */
export function runDailyIngest(count = 5): Promise<{ ingestedCount: number }> {
	return postJsonReturning<{ ingestedCount: number }>('/admin/catalog/daily-ingest', { count });
}

export type FormatReportStatus = 'open' | 'in_progress' | 'fixed' | 'wontfix';

export type AdminFormatReport = {
	id: number;
	bookId: number;
	bookTitle: string | null;
	bookAuthor: string | null;
	userId: string;
	chunkId: string;
	page: number;
	reason: string;
	excerpt: string | null;
	description: string | null;
	hasScreenshot: boolean;
	metadata: Record<string, unknown> | null;
	status: FormatReportStatus;
	reportCount: number;
	resolvedAt: string | null;
	resolvedBy: string | null;
	resolutionNote: string | null;
	createdAt: string;
	updatedAt: string;
};

export type AdminFormatReportsPage = {
	items: AdminFormatReport[];
	total: number;
	offset: number;
	limit: number;
};

export type AdminFormatReportsQuery = {
	status?: FormatReportStatus | 'all';
	reason?: string;
	bookId?: number;
	page?: number;
	pageSize?: number;
};

/** `GET /admin/format-reports` — paginated batch of reader error reports. */
export function fetchAdminFormatReports(
	query: AdminFormatReportsQuery = {},
): Promise<AdminFormatReportsPage> {
	const page = Math.max(1, Math.trunc(query.page ?? 1));
	const pageSize = Math.max(1, Math.trunc(query.pageSize ?? ADMIN_QUEUE_PAGE_SIZE));
	const params = new URLSearchParams();
	params.set('status', query.status ?? 'open');
	if (query.reason) params.set('reason', query.reason);
	if (typeof query.bookId === 'number' && Number.isFinite(query.bookId)) {
		params.set('bookId', String(query.bookId));
	}
	params.set('page', String(page));
	params.set('pageSize', String(pageSize));
	return getJson<AdminFormatReportsPage>(`/admin/format-reports?${params.toString()}`);
}

/** `PATCH /admin/format-reports/:id` — updates status and optional resolution note. */
export function updateAdminFormatReport(
	id: number,
	body: { status: FormatReportStatus; resolutionNote?: string },
): Promise<void> {
	return patchJson(`/admin/format-reports/${id}`, body);
}

/** URL of `GET /admin/format-reports/:id/screenshot` respecting `PUBLIC_API_BASE_URL`. */
export function adminFormatReportScreenshotUrl(id: number): string {
	const base = (import.meta.env.PUBLIC_API_BASE_URL || '/api').replace(/\/+$/, '');
	return `${base}/admin/format-reports/${id}/screenshot`;
}

export const FORMAT_REPORT_REASON_LABELS: Record<string, string> = {
	broken_layout: 'Diseño roto',
	ocr_noise: 'Texto / OCR',
	split_code: 'Código cortado',
	bad_heading: 'Título mal',
	missing_content: 'Falta contenido',
	other: 'Otro',
};

export const FORMAT_REPORT_STATUS_LABELS: Record<FormatReportStatus, string> = {
	open: 'Abierto',
	in_progress: 'En progreso',
	fixed: 'Resuelto',
	wontfix: 'Descartado',
};

export type AuditFormatReportsResult = {
	auditedBooks: number;
	issuesFound: number;
	reportsCreated: number;
	reportsUpdated: number;
};

export type ReextractBookReportsResult = {
	bookId: number;
	totalChunks: number;
	resolvedReports: number;
	remainingIssues: number;
};

export type AdminQualityTelemetry = {
	latestAuditVersion: string;
	kpis: {
		totalBooksWithRuns: number;
		totalRuns: number;
		meanQualityScore: number | null;
		booksAbove98Pct: number;
		catalogLatestVersionPct: number;
		canaryHitRate: number | null;
		canaryTotalSampled: number;
		canaryTotalDefects: number;
	};
	priorityQueue: {
		lowestScoreBooks: Array<{
			bookId: number;
			bookTitle: string | null;
			qualityScore: number;
			defectsAfter: number;
		}>;
	};
	recentRuns: Array<{
		id: number;
		bookId: number;
		bookTitle: string | null;
		actor: string;
		scoreBefore: number | null;
		scoreAfter: number;
		delta: number;
		createdAt: string;
	}>;
};

/** `GET /admin/format-reports/telemetry` — catalog quality KPIs and Before->After deltas. */
export function fetchAdminQualityTelemetry(): Promise<AdminQualityTelemetry> {
	return getJson<AdminQualityTelemetry>('/admin/format-reports/telemetry');
}

/** `POST /admin/format-reports/audit` — runs deterministic catalog quality audit. */
export function runAdminFormatAudit(
	body: { bookId?: number; limit?: number } = {},
): Promise<AuditFormatReportsResult> {
	return postJsonReturning<AuditFormatReportsResult>('/admin/format-reports/audit', body);
}

/** `POST /admin/format-reports/books/:bookId/reextract` — re-extracts & auto-resolves fixed reports. */
export function reextractBookAndResolveReports(
	bookId: number,
): Promise<ReextractBookReportsResult> {
	return postJsonReturning<ReextractBookReportsResult>(
		`/admin/format-reports/books/${bookId}/reextract`,
		{},
	);
}
