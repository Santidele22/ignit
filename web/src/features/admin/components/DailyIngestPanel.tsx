import { For, Show, createSignal, onMount } from 'solid-js';
import {
	fetchDailyIngestHistory,
	runDailyIngest,
	type DailyIngestHistory,
} from '../lib/admin-api';
import { ingestDayLabel, ingestTimeLabel } from '../lib/admin-ingest';

/**
 * /admin panel for the automated daily catalog ingestion (11:00 ART cron).
 *
 * Shows which open-access books the cron published, grouped by day, so the
 * admin can audit the automatic side of the catalog without opening the
 * database. `Ejecutar ahora` reuses the same `POST /admin/catalog/daily-ingest`
 * endpoint the cron calls, authorized by the admin session instead of
 * `x-cron-secret`.
 *
 * Results are announced by the parent via `onAnnounce`, so the
 * `aria-live="polite"` region stays single-source.
 */
export function DailyIngestPanel(props: { onAnnounce?: (message: string) => void }) {
	const [history, setHistory] = createSignal<DailyIngestHistory | null>(null);
	const [error, setError] = createSignal<string | null>(null);
	const [running, setRunning] = createSignal(false);
	const [open, setOpen] = createSignal(false);

	async function load() {
		setError(null);
		try {
			setHistory(await fetchDailyIngestHistory(14));
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : 'No se pudo cargar el historial de ingesta.',
			);
		}
	}

	async function runNow() {
		if (running()) return;
		setRunning(true);
		setError(null);
		try {
			const result = await runDailyIngest(5);
			props.onAnnounce?.(
				`Ingesta manual completada: ${result.ingestedCount} libro(s) nuevo(s) en el catálogo.`,
			);
			await load();
		} catch (cause) {
			setError(
				cause instanceof Error ? cause.message : 'No se pudo ejecutar la ingesta diaria.',
			);
		} finally {
			setRunning(false);
		}
	}

	onMount(() => {
		void load();
	});

	const dayLabel = (day: string) => ingestDayLabel(day);

	const time = (iso: string) => ingestTimeLabel(iso);

	return (
		<section class="daily-ingest" aria-label="Ingesta automática diaria">
			<button class="style-toggle" type="button" aria-expanded={open()} onClick={() => setOpen(!open())}>
				Ingesta automática diaria
				<Show when={history()}>{(h) => ` · ${h().total} libro(s)`}</Show>
				<span class="style-caret" aria-hidden="true">
					{open() ? '−' : '+'}
				</span>
			</button>
			<Show when={open()}>
				<Show
					when={history() && history()!.days.length > 0}
					fallback={
						<p class="firewall-note">
							Sin ingesta automática todavía. La próxima corrida es a las 11:00 (hora
							Argentina), o podés ejecutar una ahora.
						</p>
					}
				>
					<ul class="daily-ingest-days">
						<For each={history()!.days}>
							{(entry) => (
								<li class="daily-ingest-day">
									<p class="daily-ingest-day-label">
										{dayLabel(entry.day)}{' '}
										<span class="daily-ingest-count">({entry.books.length})</span>
									</p>
									<ul class="daily-ingest-books">
										<For each={entry.books}>
											{(book) => (
												<li class="daily-ingest-book">
													<a href={`/lecturas/${book.id}`}>{book.title}</a>
													<span class="daily-ingest-meta">
														{book.author} · {time(book.reviewedAt)}
														<Show
															when={book.published}
															fallback={<span class="daily-ingest-retired"> · retirado</span>}
														>
															{' · publicado'}
														</Show>
													</span>
												</li>
											)}
										</For>
									</ul>
								</li>
							)}
						</For>
					</ul>
				</Show>
				<Show when={error()}>
					<p class="firewall-note firewall-error">{error()}</p>
				</Show>
				<button type="button" class="btn-secondary" disabled={running()} onClick={() => void runNow()}>
					{running() ? 'Ejecutando ingesta…' : 'Ingesta manual ahora'}
				</button>
			</Show>
		</section>
	);
}
