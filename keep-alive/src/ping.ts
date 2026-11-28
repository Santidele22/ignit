export const HEALTH_PATH = '/health';

/**
 * 12h ART waking window (10:00-21:59 ART = 13:00-00:59 UTC) every 4 minutes.
 * Keeps both Render Free (<15 min sleep) and Neon Free (<5 min autosuspend,
 * ~93 CU-h/month at 0.25 CU) warm within the 100 CU-h/month free quota.
 */
export const KEEP_ALIVE_CRONS = ['*/4 13-23 * * *', '*/4 0 * * *'] as const;

/** Daily 11:00 ART (14:00 UTC) trigger to recommend and publish 5 open-access books. */
export const DAILY_INGEST_CRON = '0 14 * * *' as const;
export const DAILY_INGEST_PATH = '/admin/catalog/daily-ingest';

export const DEFAULT_RETRIES = 2;
export const DEFAULT_RETRY_DELAY_MS = 1_000;
export const DEFAULT_TIMEOUT_MS = 60_000;

export interface PingOptions {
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

/** Builds the canonical backend health check URL from a base URL. */
export function healthUrl(baseUrl: string): string {
	const base = baseUrl.trim().replace(/\/+$/, '');
	return `${base}${HEALTH_PATH}`;
}

/**
 * Pings the backend `/health` endpoint with bounded retries on network errors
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

	const url = healthUrl(trimmedBase);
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
