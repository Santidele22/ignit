import { describe, expect, it, vi } from 'vitest';
import worker from './index';
import {
	DAILY_INGEST_CRON,
	DEFAULT_TIMEOUT_MS,
	HEALTH_PATH,
	KEEP_ALIVE_CRONS,
	NEON_KEEP_ALIVE_CRON,
	RENDER_KEEP_ALIVE_CRON,
	RENDER_PING_PATH,
	healthUrl,
	ping,
	resolvePingPath,
} from './ping';

function stripJsonComments(input: string): string {
	return input.replace(/^\s*\/\/.*$/gm, '');
}

async function readWranglerConfig(): Promise<{
	name?: string;
	vars?: { BACKEND_URL?: string };
	triggers?: { crons?: string[] };
}> {
	const fsModule = 'node:fs/promises';
	const { readFile } = (await import(/* @vite-ignore */ fsModule)) as {
		readFile: (path: URL, encoding: 'utf8') => Promise<string>;
	};
	const metaUrl = (import.meta as { url: string }).url;
	const raw = await readFile(new URL('../wrangler.jsonc', metaUrl), 'utf8');
	return JSON.parse(stripJsonComments(raw)) as {
		name?: string;
		vars?: { BACKEND_URL?: string };
		triggers?: { crons?: string[] };
	};
}

describe('healthUrl', () => {
	it('builds the /health URL and trims whitespace and trailing slashes', () => {
		expect(HEALTH_PATH).toBe('/health');
		expect(healthUrl('https://ignit-api-ohm4.onrender.com')).toBe(
			'https://ignit-api-ohm4.onrender.com/health',
		);
		expect(healthUrl('  https://ignit-api-ohm4.onrender.com///  ')).toBe(
			'https://ignit-api-ohm4.onrender.com/health',
		);
	});
});

describe('ping', () => {
	it('succeeds on 200 OK in a single attempt with a 60s timeout signal', async () => {
		let receivedSignal: AbortSignal | undefined;
		const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
			receivedSignal = init?.signal ?? undefined;
			return new Response('{"status":"ok","db":"ok"}', { status: 200 });
		}) as unknown as typeof fetch;

		const result = await ping('https://ignit-api.example/', fetchImpl, {
			retryDelayMs: 0,
		});

		expect(DEFAULT_TIMEOUT_MS).toBe(60_000);
		expect(result.ok).toBe(true);
		expect(result.status).toBe(200);
		expect(result.url).toBe('https://ignit-api.example/health');
		expect(result.attempts).toBe(1);
		expect(receivedSignal).toBeDefined();
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('retries up to 2 times (3 total attempts) on transient 5xx and network errors and recovers', async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
			.mockRejectedValueOnce(new Error('network timeout'))
			.mockResolvedValueOnce(new Response('{"status":"ok","db":"ok"}', { status: 200 })) as unknown as typeof fetch;

		const result = await ping('https://ignit-api.example', fetchImpl, {
			retryDelayMs: 0,
		});

		expect(result.ok).toBe(true);
		expect(result.status).toBe(200);
		expect(result.attempts).toBe(3);
		expect(fetchImpl).toHaveBeenCalledTimes(3);
	});

	it('does not retry on 4xx client errors', async () => {
		const fetchImpl = vi.fn(
			async () => new Response('Not Found', { status: 404 }),
		) as unknown as typeof fetch;

		const result = await ping('https://ignit-api.example', fetchImpl, {
			retryDelayMs: 0,
		});

		expect(result.ok).toBe(false);
		expect(result.status).toBe(404);
		expect(result.attempts).toBe(1);
		expect(result.error).toContain('404');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('returns status 0 without throwing when network errors exhaust all 3 attempts', async () => {
		const fetchImpl = vi.fn(async () => {
			throw new Error('ECONNREFUSED');
		}) as unknown as typeof fetch;

		const result = await ping('https://ignit-api.example', fetchImpl, {
			retryDelayMs: 0,
		});

		expect(result.ok).toBe(false);
		expect(result.status).toBe(0);
		expect(result.attempts).toBe(3);
		expect(result.error).toContain('ECONNREFUSED');
		expect(fetchImpl).toHaveBeenCalledTimes(3);
	});

	it('returns the last 5xx status without throwing when 5xx errors exhaust all 3 attempts', async () => {
		const fetchImpl = vi.fn(
			async () => new Response('Service Unavailable', { status: 503 }),
		) as unknown as typeof fetch;

		const result = await ping('https://ignit-api.example', fetchImpl, {
			retryDelayMs: 0,
		});

		expect(result.ok).toBe(false);
		expect(result.status).toBe(503);
		expect(result.attempts).toBe(3);
		expect(fetchImpl).toHaveBeenCalledTimes(3);
	});
});

describe('KEEP_ALIVE_CRONS & wrangler.jsonc parity', () => {
	it('covers Render 08:00-02:00 ART (/session-mode) and Neon 12:00-00:00 ART (/health) every 4 minutes', () => {
		expect(RENDER_KEEP_ALIVE_CRON).toBe('*/4 11-23,0-4 * * *');
		expect(NEON_KEEP_ALIVE_CRON).toBe('*/4 15-23,0-2 * * *');
		expect(KEEP_ALIVE_CRONS).toEqual([RENDER_KEEP_ALIVE_CRON, NEON_KEEP_ALIVE_CRON]);
		expect(resolvePingPath(RENDER_KEEP_ALIVE_CRON)).toBe(RENDER_PING_PATH);
		expect(resolvePingPath(NEON_KEEP_ALIVE_CRON)).toBe(HEALTH_PATH);
		expect(resolvePingPath(undefined)).toBe(HEALTH_PATH);
		for (const expr of KEEP_ALIVE_CRONS) {
			expect(expr.startsWith('*/4 ')).toBe(true);
		}
	});

	it('matches wrangler.jsonc triggers.crons and worker config', async () => {
		const wrangler = await readWranglerConfig();
		expect(wrangler.name).toBe('ignit-keep-alive');
		expect(wrangler.vars?.BACKEND_URL).toBe('https://ignit-api-ohm4.onrender.com');
		expect(wrangler.triggers?.crons).toEqual([...KEEP_ALIVE_CRONS, DAILY_INGEST_CRON]);
	});
});

describe('scheduled worker handler', () => {
	it('pings /session-mode on RENDER_KEEP_ALIVE_CRON via ctx.waitUntil', async () => {
		const fetchSpy = vi.fn(
			async (_input: RequestInfo | URL, _init?: RequestInit) =>
				new Response('{"mode":"neon"}', { status: 200 }),
		);
		vi.stubGlobal('fetch', fetchSpy);

		try {
			const tasks: Promise<unknown>[] = [];
			const ctx = {
				waitUntil: (promise: Promise<unknown>) => {
					tasks.push(promise);
				},
			} as unknown as ExecutionContext;

			await worker.scheduled(
				{ cron: RENDER_KEEP_ALIVE_CRON, scheduledTime: Date.now() } as ScheduledController,
				{ BACKEND_URL: 'https://ignit-api-ohm4.onrender.com' },
				ctx,
			);

			expect(tasks).toHaveLength(1);
			await Promise.all(tasks);

			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect(fetchSpy.mock.calls[0]?.[0]).toBe(
				'https://ignit-api-ohm4.onrender.com/session-mode',
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('pings /health on NEON_KEEP_ALIVE_CRON via ctx.waitUntil', async () => {
		const fetchSpy = vi.fn(
			async (_input: RequestInfo | URL, _init?: RequestInit) =>
				new Response('{"status":"ok","db":"ok"}', { status: 200 }),
		);
		vi.stubGlobal('fetch', fetchSpy);

		try {
			const tasks: Promise<unknown>[] = [];
			const ctx = {
				waitUntil: (promise: Promise<unknown>) => {
					tasks.push(promise);
				},
			} as unknown as ExecutionContext;

			await worker.scheduled(
				{ cron: NEON_KEEP_ALIVE_CRON, scheduledTime: Date.now() } as ScheduledController,
				{ BACKEND_URL: 'https://ignit-api-ohm4.onrender.com' },
				ctx,
			);

			expect(tasks).toHaveLength(1);
			await Promise.all(tasks);

			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect(fetchSpy.mock.calls[0]?.[0]).toBe(
				'https://ignit-api-ohm4.onrender.com/health',
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('triggers daily catalog ingest on DAILY_INGEST_CRON with x-cron-secret', async () => {
		const fetchSpy = vi.fn(
			async (_input: RequestInfo | URL, _init?: RequestInit) =>
				new Response('{"ingestedCount":5}', { status: 201 }),
		);
		vi.stubGlobal('fetch', fetchSpy);

		try {
			const tasks: Promise<unknown>[] = [];
			const ctx = {
				waitUntil: (promise: Promise<unknown>) => {
					tasks.push(promise);
				},
			} as unknown as ExecutionContext;

			await worker.scheduled(
				{ cron: DAILY_INGEST_CRON, scheduledTime: Date.now() } as ScheduledController,
				{
					BACKEND_URL: 'https://ignit-api-ohm4.onrender.com',
					CRON_SECRET: 'cron-secret-xyz',
				},
				ctx,
			);

			await Promise.all(tasks);

			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect(fetchSpy.mock.calls[0]?.[0]).toBe(
				'https://ignit-api-ohm4.onrender.com/admin/catalog/daily-ingest',
			);
			const init = fetchSpy.mock.calls[0]?.[1];
			expect(init?.method).toBe('POST');
			expect((init?.headers as Record<string, string>)['x-cron-secret']).toBe(
				'cron-secret-xyz',
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('returns 404 on public HTTP fetch requests', async () => {
		const res = await worker.fetch();
		expect(res.status).toBe(404);
	});
});
