import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const envMock = vi.hoisted(() => ({
	backendUrl: 'https://render.example',
	databaseUrl: 'postgres://user:pass@ep-test.neon.tech/neondb' as string | undefined,
	neonAuthUrl: 'https://neon-auth.example' as string | undefined,
}));

const sessionMock = vi.hoisted(() => ({
	getServerSession: vi.fn(),
}));

const sqlMock = vi.hoisted(() => ({
	runner: vi.fn(),
	createNeonHttpSqlRunner: vi.fn(),
}));

vi.mock('../../../shared/api/serverEnvironment', () => envMock);
vi.mock('../../../features/auth/api/serverSession', () => sessionMock);
vi.mock('../../../shared/api/neonHttpSql', () => ({
	createNeonHttpSqlRunner: (...args: unknown[]) => {
		sqlMock.createNeonHttpSqlRunner(...args);
		return sqlMock.runner;
	},
}));

import { POST as pullPost } from './pull';
import { POST as pushPost } from './push';

function makeContext(url: string, body: unknown, headers: Record<string, string> = {}) {
	return {
		request: new Request(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: typeof body === 'string' ? body : JSON.stringify(body),
		}),
	} as unknown as Parameters<typeof pushPost>[0];
}

describe('Edge Sync API routes (/api/sync/push & /api/sync/pull)', () => {
	let fetchStub: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		envMock.backendUrl = 'https://render.example';
		envMock.databaseUrl = 'postgres://user:pass@ep-test.neon.tech/neondb';
		envMock.neonAuthUrl = 'https://neon-auth.example';

		sessionMock.getServerSession.mockReset();
		sessionMock.getServerSession.mockResolvedValue({
			authenticated: true,
			user: { id: 'user-1', email: 'reader@example.com' },
			bearerToken: 'neon-jwt-123',
		});

		sqlMock.runner.mockReset();
		sqlMock.createNeonHttpSqlRunner.mockReset();

		fetchStub = vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ serverTime: 9999, acked: [], books: [], readingStates: [] }), {
					status: 200,
					headers: { 'content-type': 'application/json' },
				}),
			),
		);
		vi.stubGlobal('fetch', fetchStub);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('proxies POST /api/sync/push with Bearer auth directly to backend without requiring cookies', async () => {
		const res = await pushPost(
			makeContext(
				'https://site.example/api/sync/push',
				{
					items: [
						{
							clientOpId: 'op-1',
							entityType: 'reading_state',
							op: 'upsert',
							bookId: 10,
							updatedAt: 5000,
							payload: { page: 3 },
						},
					],
				},
				{ authorization: 'Bearer native-jwt-abc' },
			),
		);

		expect(res.status).toBe(200);
		expect(fetchStub).toHaveBeenCalledTimes(1);
		const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://render.example/sync/push');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer native-jwt-abc');
		expect(sqlMock.createNeonHttpSqlRunner).not.toHaveBeenCalled();
	});

	it('proxies POST /api/sync/push atomically to backend when mixed batch includes a book upsert', async () => {
		fetchStub.mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					serverTime: 9999,
					acked: [
						{ clientOpId: 'rs-op-1', status: 'applied', remoteId: 10 },
						{
							clientOpId: 'book-op-1',
							status: 'applied',
							remoteId: 42,
							igbKey: 'books/private/user-1/42.igb',
							uploadUrl: 'https://s3.example/presigned-put',
						},
					],
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			),
		);

		const res = await pushPost(
			makeContext(
				'https://site.example/api/sync/push',
				{
					items: [
						{
							clientOpId: 'rs-op-1',
							entityType: 'reading_state',
							op: 'upsert',
							bookId: 10,
							updatedAt: 6000,
							payload: { page: 4 },
						},
						{
							clientOpId: 'book-op-1',
							entityType: 'book',
							op: 'upsert',
							updatedAt: 7000,
							payload: { title: 'El Aleph', author: 'Borges' },
						},
					],
				},
				{ cookie: 'neon.sid=abc' },
			),
		);

		expect(res.status).toBe(200);
		const payload = (await res.json()) as { acked: Array<{ status: string; uploadUrl?: string }> };
		expect(payload.acked[1]?.status).toBe('applied');
		expect(payload.acked[1]?.uploadUrl).toBe('https://s3.example/presigned-put');
		expect(fetchStub).toHaveBeenCalledTimes(1);
		const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://render.example/sync/push');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer neon-jwt-123');
		expect(sqlMock.createNeonHttpSqlRunner).not.toHaveBeenCalled();
	});

	it('forwards cookie without redundant getServerSession in Dev/Better Auth mode (bearerToken undefined)', async () => {
		sessionMock.getServerSession.mockResolvedValue({
			authenticated: true,
			user: { id: 'user-1', email: 'reader@example.com' },
			cookie: 'better-auth.session=xyz',
		});

		const res = await pushPost(
			makeContext(
				'https://site.example/api/sync/push',
				{
					items: [
						{
							clientOpId: 'book-op-1',
							entityType: 'book',
							op: 'upsert',
							updatedAt: 7000,
							payload: { title: 'El Aleph' },
						},
					],
				},
				{ cookie: 'better-auth.session=xyz' },
			),
		);

		expect(res.status).toBe(200);
		expect(sessionMock.getServerSession).toHaveBeenCalledTimes(1);
		const [, init] = fetchStub.mock.calls[0] as [string, RequestInit];
		const headers = init.headers as Record<string, string>;
		expect(headers.cookie).toBe('better-auth.session=xyz');
		expect(headers.authorization).toBeUndefined();
	});

	it('runs reading_state push on Edge SQL without waking backend', async () => {
		sqlMock.runner.mockResolvedValue([]);

		const res = await pushPost(
			makeContext(
				'https://site.example/api/sync/push',
				{
					items: [
						{
							clientOpId: 'rs-1',
							entityType: 'reading_state',
							op: 'upsert',
							bookId: 10,
							updatedAt: 8000,
							payload: { page: 12, pct: 0.25 },
						},
					],
				},
				{ cookie: 'neon.sid=abc' },
			),
		);

		expect(res.status).toBe(200);
		const payload = (await res.json()) as { acked: Array<{ status: string }> };
		expect(payload.acked[0]?.status).toBe('applied');
		expect(sqlMock.createNeonHttpSqlRunner).toHaveBeenCalledTimes(1);
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('proxies POST /api/sync/pull with Bearer auth directly to backend', async () => {
		const res = await pullPost(
			makeContext(
				'https://site.example/api/sync/pull',
				{ since: 1000 },
				{ authorization: 'Bearer native-jwt-xyz' },
			),
		);

		expect(res.status).toBe(200);
		expect(fetchStub).toHaveBeenCalledTimes(1);
		const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://render.example/sync/pull');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer native-jwt-xyz');
		expect(sqlMock.createNeonHttpSqlRunner).not.toHaveBeenCalled();
	});

	it('falls back to backend on POST /api/sync/pull when changed books need presigned igbDownloadUrl', async () => {
		sqlMock.runner.mockImplementation(async (query: string) => {
			if (query.includes('FROM books')) {
				return [
					{
						id: 10,
						title: 'Ficciones',
						author: 'Borges',
						kind: 'no_tecnico',
						status: 'reading',
						contentTier: 'private_user',
						contentHash: 'abc',
						igbPath: 'books/private/user-1/10.igb',
						igbSize: 1500,
						updatedAtMs: 8000,
						deletedAtMs: null,
					},
				];
			}
			return [];
		});

		fetchStub.mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					serverTime: 9000,
					books: [
						{
							id: 10,
							title: 'Ficciones',
							author: 'Borges',
							kind: 'no_tecnico',
							status: 'reading',
							contentTier: 'private_user',
							contentHash: 'abc',
							igbPath: 'books/private/user-1/10.igb',
							igbSize: 1500,
							igbDownloadUrl: 'https://s3.example/presigned-get',
							updatedAt: 8000,
							deletedAt: null,
						},
					],
					readingStates: [],
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			),
		);

		const res = await pullPost(
			makeContext('https://site.example/api/sync/pull', { since: 1000 }, { cookie: 'neon.sid=abc' }),
		);

		expect(res.status).toBe(200);
		const payload = (await res.json()) as { books: Array<{ igbDownloadUrl: string | null }> };
		expect(payload.books[0]?.igbDownloadUrl).toBe('https://s3.example/presigned-get');
		expect(fetchStub).toHaveBeenCalledTimes(1);
		const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://render.example/sync/pull');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer neon-jwt-123');
	});

	it('serves POST /api/sync/pull directly from Edge SQL for deleted books even when igbPath is set', async () => {
		sqlMock.runner.mockImplementation(async (query: string) => {
			if (query.includes('FROM books')) {
				return [
					{
						id: 10,
						title: 'Ficciones',
						author: 'Borges',
						kind: 'no_tecnico',
						status: 'reading',
						contentTier: 'private_user',
						contentHash: 'abc',
						igbPath: 'books/private/user-1/10.igb',
						igbSize: 1500,
						updatedAtMs: 8000,
						deletedAtMs: 8000,
					},
				];
			}
			return [];
		});

		const res = await pullPost(
			makeContext('https://site.example/api/sync/pull', { since: 1000 }, { cookie: 'neon.sid=abc' }),
		);

		expect(res.status).toBe(200);
		const payload = (await res.json()) as { books: Array<{ deletedAt: number | null; igbDownloadUrl: string | null }> };
		expect(payload.books[0]?.deletedAt).toBe(8000);
		expect(payload.books[0]?.igbDownloadUrl).toBeNull();
		expect(fetchStub).not.toHaveBeenCalled();
	});

	it('attaches Neon Bearer JWT when databaseUrl is unset and browser sends cookie only', async () => {
		envMock.databaseUrl = undefined;

		const res = await pushPost(
			makeContext('https://site.example/api/sync/push', { items: [] }, { cookie: 'neon.sid=abc' }),
		);

		expect(res.status).toBe(200);
		expect(fetchStub).toHaveBeenCalledTimes(1);
		const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://render.example/sync/push');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer neon-jwt-123');
	});

	it('returns 502 JSON when upstream backend fetch fails', async () => {
		envMock.databaseUrl = undefined;
		fetchStub.mockRejectedValueOnce(new Error('network down'));

		const res = await pushPost(
			makeContext('https://site.example/api/sync/push', { items: [] }, { cookie: 'neon.sid=abc' }),
		);

		expect(res.status).toBe(502);
		await expect(res.json()).resolves.toMatchObject({ message: expect.any(String) });
	});

	it('handles invalid JSON, JSON null, and unauthenticated requests cleanly without 500', async () => {
		sqlMock.runner.mockResolvedValue([]);

		const badJsonRes = await pushPost(
			makeContext('https://site.example/api/sync/push', '{not-json', { cookie: 'neon.sid=abc' }),
		);
		expect(badJsonRes.status).toBe(400);

		const nullJsonRes = await pullPost(
			makeContext('https://site.example/api/sync/pull', 'null', { cookie: 'neon.sid=abc' }),
		);
		expect(nullJsonRes.status).toBe(200);

		sessionMock.getServerSession.mockResolvedValueOnce({ authenticated: false });
		const unauthRes = await pushPost(
			makeContext('https://site.example/api/sync/push', { items: [] }),
		);
		expect(unauthRes.status).toBe(401);
	});
});
