import { For, Show, createSignal, onMount } from 'solid-js';
import {
	ADMIN_QUEUE_PAGE_SIZE,
	FORMAT_REPORT_REASON_LABELS,
	FORMAT_REPORT_STATUS_LABELS,
	adminFormatReportScreenshotUrl,
	fetchAdminFormatReports,
	fetchAdminQualityTelemetry,
	reextractBookAndResolveReports,
	runAdminFormatAudit,
	updateAdminFormatReport,
	type AdminFormatReport,
	type AdminFormatReportsPage,
	type AdminQualityTelemetry,
	type FormatReportStatus,
} from '../lib/admin-api';
import { adminQueueWindow, formatAdminRelativeTime } from '../lib/admin-queue';

type FilterStatus = FormatReportStatus | 'all';

export interface AdminFormatReportsPanelProps {
	onAnnounce: (msg: string) => void;
	onOpenCountChange?: (total: number) => void;
}

const STATUS_FILTERS: Array<{ value: FilterStatus; label: string }> = [
	{ value: 'open', label: 'Abiertos' },
	{ value: 'in_progress', label: 'En progreso' },
	{ value: 'fixed', label: 'Resueltos' },
	{ value: 'wontfix', label: 'Descartados' },
	{ value: 'all', label: 'Todos' },
];

export function AdminFormatReportsPanel(props: AdminFormatReportsPanelProps) {
	const [statusFilter, setStatusFilter] = createSignal<FilterStatus>('open');
	const [pageData, setPageData] = createSignal<AdminFormatReportsPage | null>(null);
	const [page, setPage] = createSignal(1);
	const [loading, setLoading] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);
	const [busyId, setBusyId] = createSignal<number | null>(null);
	const [notes, setNotes] = createSignal<Record<number, string>>({});
	const [expandedShotId, setExpandedShotId] = createSignal<number | null>(null);
	const [auditing, setAuditing] = createSignal(false);
	const [reextractingBookId, setReextractingBookId] = createSignal<number | null>(null);
	const [telemetry, setTelemetry] = createSignal<AdminQualityTelemetry | null>(null);

	async function loadTelemetry() {
		try {
			const res = await fetchAdminQualityTelemetry();
			setTelemetry(res);
		} catch {
			// Telemetry is advisory; keep reports panel functional even if empty/offline.
		}
	}

	const rows = () => pageData()?.items ?? [];
	const windowView = () =>
		adminQueueWindow(pageData() ?? { total: 0, offset: 0, limit: ADMIN_QUEUE_PAGE_SIZE });

	async function load(targetPage: number, status: FilterStatus = statusFilter()) {
		setLoading(true);
		setError(null);
		try {
			const res = await fetchAdminFormatReports({
				status,
				page: targetPage,
				pageSize: ADMIN_QUEUE_PAGE_SIZE,
			});
			if (res.items.length === 0 && targetPage > 1) {
				await load(targetPage - 1, status);
				return;
			}
			setPageData(res);
			setPage(adminQueueWindow(res).page);
			if (status === 'open') {
				props.onOpenCountChange?.(res.total);
			}
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : 'No se pudieron cargar los reportes.',
			);
		} finally {
			setLoading(false);
		}
	}

	async function changeStatus(report: AdminFormatReport, nextStatus: FormatReportStatus) {
		if (busyId() !== null) return;
		setBusyId(report.id);
		setError(null);
		try {
			const rawNote = notes()[report.id];
			const resolutionNote = rawNote !== undefined ? rawNote.trim() : undefined;
			await updateAdminFormatReport(report.id, {
				status: nextStatus,
				...(resolutionNote !== undefined ? { resolutionNote } : {}),
			});
			props.onAnnounce(
				`Reporte #${report.id} marcado como ${FORMAT_REPORT_STATUS_LABELS[nextStatus]}.`,
			);
			await load(page(), statusFilter());
			void loadTelemetry();
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : 'No se pudo actualizar el reporte.',
			);
		} finally {
			setBusyId(null);
		}
	}

	function setFilter(next: FilterStatus) {
		if (statusFilter() === next) return;
		setStatusFilter(next);
		setPage(1);
		void load(1, next);
	}

	async function handleRunAudit() {
		if (auditing()) return;
		setAuditing(true);
		setError(null);
		try {
			const res = await runAdminFormatAudit({ limit: 20 });
			props.onAnnounce(
				`Auditoría lista: ${res.auditedBooks} libros revisados, ${res.reportsCreated} nuevos errores, ${res.reportsUpdated} actualizados.`,
			);
			await load(1, statusFilter());
			void loadTelemetry();
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : 'No se pudo ejecutar la auditoría.',
			);
		} finally {
			setAuditing(false);
		}
	}

	async function handleReextractBook(bookId: number) {
		if (reextractingBookId() !== null) return;
		setReextractingBookId(bookId);
		setError(null);
		try {
			const res = await reextractBookAndResolveReports(bookId);
			props.onAnnounce(
				`Libro #${bookId} re-extraído (${res.totalChunks} bloques): ${res.resolvedReports} reportes resueltos automáticamente.`,
			);
			await load(page(), statusFilter());
			void loadTelemetry();
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : 'No se pudo re-extraer el libro.',
			);
		} finally {
			setReextractingBookId(null);
		}
	}

	onMount(() => {
		void load(1, 'open');
		void loadTelemetry();
	});

	return (
		<section class="reports-panel" aria-label="Lotes de errores reportados en el visor">
			<Show when={telemetry()}>
				{(t) => (
					<div
						class="reports-telemetry"
						style="display:grid;gap:10px;padding:12px 14px;margin-bottom:14px;border:1px solid var(--border,rgba(255,255,255,.1));border-radius:8px;background:rgba(255,255,255,.02);"
						aria-label="Calidad del Visor"
					>
						<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between;">
							<strong>Calidad del Visor ({t().latestAuditVersion})</strong>
							<div style="display:flex;flex-wrap:wrap;gap:14px;font-size:.9rem;">
								<span>Score medio: <b>{t().kpis.meanQualityScore ?? '—'}%</b></span>
								<span>≥ 98%: <b>{t().kpis.booksAbove98Pct}%</b></span>
								<span>Auditados {t().latestAuditVersion}: <b>{t().kpis.catalogLatestVersionPct}%</b></span>
								<span>Canary Hit Rate: <b>{t().kpis.canaryHitRate !== null ? `${t().kpis.canaryHitRate}%` : '—'}</b></span>
							</div>
						</div>
						<Show when={t().recentRuns.length > 0}>
							<div style="display:flex;flex-wrap:wrap;gap:8px;font-size:.82rem;opacity:.85;">
								<For each={t().recentRuns.slice(0, 4)}>
									{(run) => (
										<span style="padding:2px 8px;border-radius:999px;border:1px solid rgba(255,255,255,.12);">
											#{run.bookId} {run.actor}: {run.scoreBefore ?? run.scoreAfter}% → {run.scoreAfter}%
											{run.delta !== 0 ? ` (${run.delta > 0 ? '+' : ''}${run.delta})` : ''}
										</span>
									)}
								</For>
							</div>
						</Show>
					</div>
				)}
			</Show>
			<div class="reports-toolbar">
				<div class="reports-filters" role="group" aria-label="Filtrar por estado">
					<For each={STATUS_FILTERS}>
						{(item) => (
							<button
								type="button"
								class="admin-tab"
								data-active={String(statusFilter() === item.value)}
								onClick={() => setFilter(item.value)}
							>
								{item.label}
							</button>
						)}
					</For>
				</div>
				<div style="display:flex;gap:8px;flex-wrap:wrap;">
					<button
						type="button"
						class="btn-secondary"
						disabled={auditing() || loading()}
						onClick={() => void handleRunAudit()}
					>
						{auditing() ? 'Auditando catálogo…' : 'Auditar catálogo'}
					</button>
					<button
						type="button"
						class="btn-secondary"
						disabled={loading()}
						onClick={() => void load(page(), statusFilter())}
					>
						{loading() ? 'Actualizando…' : 'Actualizar'}
					</button>
				</div>
			</div>

			<Show when={error()}>
				<p class="admin-error" role="alert">
					{error()}
				</p>
			</Show>

			<Show when={loading() && rows().length === 0}>
				<p class="admin-loading" aria-live="polite">
					Cargando errores reportados…
				</p>
			</Show>

			<Show when={!loading() && rows().length === 0}>
				<section class="empty-state">
					<p class="empty-title">No hay errores en este estado</p>
					<p class="empty-note">
						Cuando los lectores reporten problemas desde Vigilia o corran auditorías automáticas, van a agruparse acá.
					</p>
				</section>
			</Show>

			<Show when={rows().length > 0}>
				<div class="reports-list">
					<For each={rows()}>
						{(report) => {
							const reasonLabel = () =>
								FORMAT_REPORT_REASON_LABELS[report.reason] ?? report.reason;
							const statusLabel = () =>
								FORMAT_REPORT_STATUS_LABELS[report.status] ?? report.status;
							const readerHref = () =>
								`/lecturas/${report.bookId}?page=${report.page}`;

							return (
								<article class="report-card" data-status={report.status}>
									<div class="report-card-head">
										<div class="report-card-title-row">
											<span class="report-id">#{report.id}</span>
											<strong class="report-book">
												{report.bookTitle ?? `Libro #${report.bookId}`}
											</strong>
											<Show when={report.bookAuthor}>
												<span class="report-author">· {report.bookAuthor}</span>
											</Show>
										</div>
										<div class="report-badges">
											<Show when={report.metadata?.source === 'auto_audit'}>
												<span class="metric-pill" title="Detectado por auditoría determinista">
													<strong>Auto</strong>
												</span>
											</Show>
											<Show when={report.reportCount > 1}>
												<span class="metric-pill" title="Reportes agrupados">
													<strong>×{report.reportCount}</strong> reportes
												</span>
											</Show>
											<span class="metric-pill">{reasonLabel()}</span>
											<span class="metric-pill" data-status={report.status}>
												{statusLabel()}
											</span>
										</div>
									</div>

									<p class="row-editorial">
										<span>Pág. {report.page}</span>
										<span>Bloque {report.chunkId}</span>
										<span>{formatAdminRelativeTime(report.updatedAt)}</span>
										<a class="report-jump-link" href={readerHref()} target="_blank" rel="noopener">
											Abrir en Vigilia ↗
										</a>
									</p>

									<Show when={report.description}>
										<p class="report-description">{report.description}</p>
									</Show>

									<Show when={report.excerpt}>
										<blockquote class="report-excerpt">{report.excerpt}</blockquote>
									</Show>

									<Show when={report.metadata}>
										{(meta) => (
											<div class="row-metrics">
												<For each={Object.entries(meta())}>
													{([k, v]) => (
														<span class="metric-pill">
															{k}: <strong>{String(v)}</strong>
														</span>
													)}
												</For>
											</div>
										)}
									</Show>

									<Show when={report.hasScreenshot}>
										<div class="report-shot-wrap">
											<button
												type="button"
												class="btn-secondary"
												onClick={() =>
													setExpandedShotId(
														expandedShotId() === report.id ? null : report.id,
													)
												}
											>
												{expandedShotId() === report.id
													? 'Ocultar captura'
													: 'Ver captura'}
											</button>
											<Show when={expandedShotId() === report.id}>
												<img
													class="report-shot-img"
													src={adminFormatReportScreenshotUrl(report.id)}
													alt={`Captura del reporte #${report.id}`}
													loading="lazy"
												/>
											</Show>
										</div>
									</Show>

									<Show when={report.resolutionNote}>
										<p class="report-resolution-note">
											Nota: {report.resolutionNote}
										</p>
									</Show>

									<div class="report-actions">
										<input
											type="text"
											class="report-note-input"
											placeholder="Nota de resolución (ej. arreglado en v7)…"
											value={notes()[report.id] ?? report.resolutionNote ?? ''}
											onInput={(e) =>
												setNotes((prev) => ({
													...prev,
													[report.id]: e.currentTarget.value,
												}))
											}
										/>
										<Show when={report.status !== 'in_progress'}>
											<button
												type="button"
												class="btn-secondary"
												disabled={busyId() === report.id}
												onClick={() => void changeStatus(report, 'in_progress')}
											>
												En progreso
											</button>
										</Show>
										<Show when={report.status !== 'fixed'}>
											<button
												type="button"
												class="btn-approve"
												disabled={busyId() === report.id}
												onClick={() => void changeStatus(report, 'fixed')}
											>
												Marcar resuelto
											</button>
										</Show>
										<Show when={report.status !== 'wontfix'}>
											<button
												type="button"
												class="btn-ghost"
												disabled={busyId() === report.id}
												onClick={() => void changeStatus(report, 'wontfix')}
											>
												Descartar
											</button>
										</Show>
										<Show when={report.status !== 'open'}>
											<button
												type="button"
												class="btn-ghost"
												disabled={busyId() === report.id}
												onClick={() => void changeStatus(report, 'open')}
											>
												Reabrir
											</button>
										</Show>
										<button
											type="button"
											class="btn-secondary"
											disabled={reextractingBookId() === report.bookId}
											onClick={() => void handleReextractBook(report.bookId)}
										>
											{reextractingBookId() === report.bookId
												? 'Re-extrayendo…'
												: 'Re-extraer libro'}
										</button>
									</div>
								</article>
							);
						}}
					</For>
				</div>

				<Show when={windowView().pageCount > 1}>
					<nav class="admin-pagination" aria-label="Paginación de reportes">
						<button
							type="button"
							class="btn-secondary"
							disabled={page() <= 1 || loading()}
							onClick={() => void load(page() - 1, statusFilter())}
						>
							← Anterior
						</button>
						<span>
							{windowView().rangeLabel} · página {windowView().page} de {windowView().pageCount}
						</span>
						<button
							type="button"
							class="btn-secondary"
							disabled={page() >= windowView().pageCount || loading()}
							onClick={() => void load(page() + 1, statusFilter())}
						>
							Siguiente →
						</button>
					</nav>
				</Show>
			</Show>
		</section>
	);
}
