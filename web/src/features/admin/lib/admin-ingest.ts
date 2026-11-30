/** Pure helpers of the daily-ingest panel, split out for unit testing. */

/** Groups carry ISO local dates (`2026-12-01`); today renders as `Hoy`. */
export function ingestDayLabel(day: string, today = new Date()): string {
	const todayKey = today.toISOString().slice(0, 10);
	if (day === todayKey) return 'Hoy';
	const [y, m, d] = day.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-AR', {
		weekday: 'long',
		day: 'numeric',
		month: 'short',
		timeZone: 'UTC',
	});
}

/** `HH:mm` label of an ISO ingestion timestamp, in the viewer's timezone. */
export function ingestTimeLabel(iso: string): string {
	return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}
