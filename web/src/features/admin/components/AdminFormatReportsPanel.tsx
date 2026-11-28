import { For, Show, createSignal, onMount } from 'solid-js';
import {
	ADMIN_QUEUE_PAGE_SIZE,
	FORMAT_REPORT_REASON_LABELS,
	FORMAT_REPORT_STATUS_LABELS,
	adminFormatReportScreenshotUrl,
	fetchAdminFormatReports,
	updateAdminFormatReport,
	type AdminFormatReport,
	type AdminFormatReportsPage,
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

	onMount(() => {
		void load(1, 'open');
	});

	return (
		<section class="reports-panel" aria-label="Lotes de errores reportados en el visor">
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
				<button
					type="button"
					class="btn-secondary"
					disabled={loading()}
					onClick={() => void load(page(), statusFilter())}
				>
					{loading() ? 'Actualizando…' : 'Actualizar'}
				</button>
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
