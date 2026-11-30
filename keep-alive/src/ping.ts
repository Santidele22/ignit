export const HEALTH_PATH = '/health';
export const RENDER_PING_PATH = '/session-mode';

/**
 * Window A (08:00-02:00 ART = 11-23,0-4 UTC): ping /session-mode every 4 minutes.
 * Keeps Render Free (<15 min sleep) awake 18h/day (~549/750h/mo, sleeps only 02:00-08:00 ART)
 * without waking or spending Neon Postgres compute hours.
 */
export const RENDER_KEEP_ALIVE_CRON = '*/4 11-23,0-4 * * *' as const;

/**
 * Window B (12:00-00:00 ART = 15-23,0-2 UTC): ping /health every 4 minutes.
 * Keeps Neon Free (<5 min autosuspend, ~91/100 CU-h/month at 0.25 CU) warm during peak hours.
 */
export const NEON_KEEP_ALIVE_CRON = '*/4 15-23,0-2 * * *' as const;

export const KEEP_ALIVE_CRONS = [RENDER_KEEP_ALIVE_CRON, NEON_KEEP_ALIVE_CRON] as const;

/** Daily 11:00 ART (14:00 UTC) trigger to recommend and publish 5 open-access books. */
export const DAILY_INGEST_CRON = '0 14 * * *' as const;
export const DAILY_INGEST_PATH = '/admin/catalog/daily-ingest';

export const DEFAULT_RETRIES = 2;
export const DEFAULT_RETRY_DELAY_MS = 1_000;
export const DEFAULT_TIMEOUT_MS = 60_000;

export interface PingOptions {
	path?: string;
	retries?: number;
	retryDelayMs?: number;
	timeoutMs?: number;
	sleepImpl?: (ms: number) => Promise<void>;
}

export interface PingResult {
	ok: boolean;
	status: number;
	url: string;
	attempts: number;
	durationMs: number;
	error?: string;
}

function defaultSleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves which backend endpoint a keep-alive cron should hit. */
export function resolvePingPath(cron?: string): string {
	if (cron === RENDER_KEEP_ALIVE_CRON) {
		return RENDER_PING_PATH;
	}
	return HEALTH_PATH;
}

/** Builds the canonical backend ping URL from a base URL and path. */
export function healthUrl(baseUrl: string, path: string = HEALTH_PATH): string {
	const base = baseUrl.trim().replace(/\/+$/, '');
	return `${base}${path}`;
}

/**
 * Pings the backend endpoint with bounded retries on network errors
 * (`status === 0`) or `5xx` responses, never retrying `4xx` and never throwing.
 */
export async function ping(
	baseUrl: string,
	fetchImpl: typeof fetch = fetch,
	options: PingOptions = {},
): Promise<PingResult> {
	const trimmedBase = baseUrl.trim();
	if (!trimmedBase) {
		return {
			ok: false,
			status: 0,
			url: '',
			attempts: 0,
			durationMs: 0,
			error: 'BACKEND_URL is not configured',
		};
	}

	const url = healthUrl(trimmedBase, options.path ?? HEALTH_PATH);
	const maxAttempts = 1 + Math.max(0, options.retries ?? DEFAULT_RETRIES);
	const retryDelayMs = Math.max(0, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);
	const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
	const sleepImpl = options.sleepImpl ?? defaultSleep;

	const startedAt = Date.now();
	let lastStatus = 0;
	let lastError: string | undefined;

	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		try {
			const response = await fetchImpl(url, {
				method: 'GET',
				headers: {
					'cache-control': 'no-store',
					'user-agent': 'ignit-keep-alive/1.0',
				},
				signal: AbortSignal.timeout(timeoutMs),
			});
			lastStatus = response.status;
			// Drain or cancel body so Cloudflare Workers never leaks connections.
			await response.body?.cancel?.().catch(() => {});

			if (response.ok) {
				return {
					ok: true,
					status: response.status,
					url,
					attempts: attempt,
					durationMs: Date.now() - startedAt,
				};
			}

			lastError = `HTTP ${response.status}`;
			if (response.status >= 400 && response.status < 500) {
				return {
					ok: false,
					status: response.status,
					url,
					attempts: attempt,
					durationMs: Date.now() - startedAt,
					error: lastError,
				};
			}
		} catch (error) {
			lastStatus = 0;
			lastError = error instanceof Error ? error.message : String(error);
		}

		if (attempt < maxAttempts && retryDelayMs > 0) {
			await sleepImpl(retryDelayMs * attempt);
		}
	}

	return {
		ok: false,
		status: lastStatus,
		url,
		attempts: maxAttempts,
		durationMs: Date.now() - startedAt,
		error: lastError,
	};
}
