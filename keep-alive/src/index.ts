import { DAILY_INGEST_CRON, DAILY_INGEST_PATH, ping, resolvePingPath } from './ping';

export interface Env {
	BACKEND_URL?: string;
	CRON_SECRET?: string;
}

async function runDailyIngest(cron: string | undefined, env: Env): Promise<void> {
	const backendUrl = env.BACKEND_URL?.trim().replace(/\/+$/, '');
	const secret = env.CRON_SECRET?.trim();
	if (!backendUrl || !secret) {
		console.error('[ignit-keep-alive] BACKEND_URL or CRON_SECRET missing for daily ingest');
		return;
	}

	const url = `${backendUrl}${DAILY_INGEST_PATH}`;
	const res = await fetch(url, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'x-cron-secret': secret,
		},
		body: JSON.stringify({ count: 5 }),
		signal: AbortSignal.timeout(60_000),
	});
	const body = await res.text().catch(() => '');
	console.log(
		JSON.stringify({
			event: 'ignit-daily-ingest',
			cron: cron ?? 'manual',
			status: res.status,
			ok: res.ok,
			body: body.slice(0, 500),
		}),
	);
}

async function runScheduledPing(cron: string | undefined, env: Env): Promise<void> {
	const backendUrl = env.BACKEND_URL?.trim();
	if (!backendUrl) {
		console.error('[ignit-keep-alive] BACKEND_URL is not configured');
		return;
	}

	const result = await ping(backendUrl, fetch, { path: resolvePingPath(cron) });
	const logLine = JSON.stringify({
		event: 'ignit-keep-alive',
		cron: cron ?? 'manual',
		...result,
	});

	if (result.ok) {
		console.log(logLine);
	} else {
		console.error(logLine);
	}
}

export default {
	async fetch(): Promise<Response> {
		return new Response('Not Found', {
			status: 404,
			headers: { 'Cache-Control': 'no-store' },
		});
	},

	async scheduled(
		controller: ScheduledController,
		env: Env,
		ctx: ExecutionContext,
	): Promise<void> {
		if (controller.cron === DAILY_INGEST_CRON) {
			ctx.waitUntil(runDailyIngest(controller.cron, env));
			return;
		}
		ctx.waitUntil(runScheduledPing(controller.cron, env));
	},
};
