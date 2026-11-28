import type { APIRoute } from 'astro';
import { backendUrl, contentCacheKv, neonAuthUrl } from '../../shared/api/serverEnvironment';
import { invalidateContentCache, setEdgeCacheStore } from '../../shared/api/contentCache';

const BETTER_AUTH_PREFIX = '/api/auth';

/**
 * Web origins allowed to call `/api/auth/*` cross-origin with credentials.
 * Same-origin traffic is always accepted without needing CORS.
 */
const ALLOWED_CROSS_ORIGINS: readonly string[] = [];

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const NON_CATALOG_MUTATION_ROUTES = [
	/^\/api\/books\/[^/]+\/reading-state$/,
	/^\/api\/books\/[^/]+\/metrics$/,
	/^\/api\/books\/[^/]+\/format-reports$/,
	/^\/api\/books\/suggest-metadata$/,
];

function shouldInvalidateContentCache(pathname: string, method: string, status: number): boolean {
	if (!MUTATING_METHODS.has(method) || status >= 400) {
		return false;
	}
	return !NON_CATALOG_MUTATION_ROUTES.some((pattern) => pattern.test(pathname));
}

const UPSTREAM_CORS_HEADERS = new Set([
	'access-control-allow-origin',
	'access-control-allow-credentials',
	'access-control-allow-methods',
	'access-control-allow-headers',
	'access-control-expose-headers',
	'access-control-max-age',
	'access-control-allow-private-network',
]);

const ORIGIN_FORBIDDEN = JSON.stringify({ message: 'Origen no permitido.' });

function parseOrigin(originHeader: string | null): string | null {
	if (!originHeader) return null;
	try {
		return new URL(originHeader).origin;
	} catch {
		return null;
	}
}

function allowedCrossOrigin(originHeader: string | null): string | null {
	const origin = parseOrigin(originHeader);
	return origin && ALLOWED_CROSS_ORIGINS.includes(origin) ? origin : null;
}

const DEFAULT_BODY_LIMIT = 1_048_576; // 1 MiB
const BOOK_FILE_BODY_LIMIT = 62_914_560; // 60 MiB
const BOOK_FILE_ROUTE = /^\/api\/books\/[^/]+\/file$/;
const BOOK_DOWNLOAD_ROUTE = /^\/api\/books\/[^/]+\/download$/;
const ADMIN_REPORT_SCREENSHOT_ROUTE = /^\/api\/admin\/format-reports\/[^/]+\/screenshot$/;

export const prerender = false;

async function readNeonBearerForCookie(cookieHeader: string): Promise<string | undefined> {
	if (!neonAuthUrl) return undefined;
	try {
		const res = await fetch(`${neonAuthUrl}/token`, {
			headers: { cookie: cookieHeader, 'cache-control': 'no-store' },
			signal: AbortSignal.timeout(5_000),
		});
		if (!res.ok) return undefined;
		const payload = (await res.json().catch(() => null)) as { token?: unknown } | null;
		return typeof payload?.token === 'string' && payload.token.length > 0 ? payload.token : undefined;
	} catch {
		return undefined;
	}
}

function upstreamUrl(url: URL): string {
	if (neonAuthUrl && url.pathname.startsWith(BETTER_AUTH_PREFIX)) {
		const authPath = url.pathname.slice(BETTER_AUTH_PREFIX.length);
		return `${neonAuthUrl}${authPath}${url.search}`;
	}

	if (url.pathname.startsWith(BETTER_AUTH_PREFIX)) {
		return `${backendUrl}${url.pathname}${url.search}`;
	}

	return `${backendUrl}${url.pathname.replace(/^\/api/, '')}${url.search}`;
}

function bodyLimitFor(pathname: string, method: string): number {
	return method === 'POST' && BOOK_FILE_ROUTE.test(pathname) ? BOOK_FILE_BODY_LIMIT : DEFAULT_BODY_LIMIT;
}

const PAYLOAD_TOO_LARGE = JSON.stringify({
	message: 'El cuerpo de la petición supera el límite permitido.',
});

async function readBody(request: Request, limit: number): Promise<ArrayBuffer | 'too-large' | undefined> {
	if (['GET', 'HEAD'].includes(request.method)) {
		return undefined;
	}

	const declared = Number(request.headers.get('content-length') ?? '0');
	if (Number.isFinite(declared) && declared > limit) {
		return 'too-large';
	}

	if (!request.body) {
		return undefined;
	}

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;

	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;

			size += value.byteLength;
			if (size > limit) {
				await reader.cancel();
				return 'too-large';
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	const body = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.byteLength;
	}

	return body.buffer;
}

async function forward(request: Request, clientAddress?: string): Promise<Response> {
	const url = new URL(request.url);
	const upstream = upstreamUrl(url);

	const headers = new Headers();
	for (const [key, value] of request.headers) {
		if (
			[
				'host',
				'connection',
				'content-length',
				'transfer-encoding',
				'upgrade',
				'forwarded',
				'x-forwarded-host',
				'x-forwarded-proto',
				'x-forwarded-port',
			].includes(key.toLowerCase())
		) {
			continue;
		}
		headers.set(key, value);
	}

	if (clientAddress) {
		const claimed = headers.get('x-forwarded-for')?.split(',').map((entry) => entry.trim()).filter(Boolean) ?? [];
		headers.set('x-forwarded-for', [...claimed, clientAddress].join(', '));
	}

	// Browser downloads/iframes (`<a href>`, `<iframe src>`) only carry cookies,
	// so in Neon Auth mode we exchange the session cookie for a short-lived JWT.
	if (
		request.method === 'GET' &&
		(BOOK_DOWNLOAD_ROUTE.test(url.pathname) ||
			ADMIN_REPORT_SCREENSHOT_ROUTE.test(url.pathname)) &&
		neonAuthUrl &&
		headers.has('cookie') &&
		!headers.has('authorization')
	) {
		const token = await readNeonBearerForCookie(headers.get('cookie')!);
		if (token) {
			headers.set('authorization', `Bearer ${token}`);
		}
	}

	const body = await readBody(request, bodyLimitFor(url.pathname, request.method));
	if (body === 'too-large') {
		return new Response(PAYLOAD_TOO_LARGE, { status: 413, headers: { 'Content-Type': 'application/json' } });
	}

	let response: Response;
	try {
		response = await fetch(upstream, { method: request.method, headers, body });
	} catch {
		return new Response(
			JSON.stringify({ message: 'No se pudo conectar con el servidor. Inténtalo de nuevo en unos minutos.' }),
			{ status: 502, headers: { 'Content-Type': 'application/json' } },
		);
	}

	const echoed = new Headers();
	for (const [key, value] of response.headers) {
		if (
			['content-length', 'transfer-encoding', 'connection', 'set-cookie'].includes(key.toLowerCase()) ||
			UPSTREAM_CORS_HEADERS.has(key.toLowerCase())
		) {
			continue;
		}
		echoed.append(key, value);
	}

	for (const cookie of response.headers.getSetCookie?.() ?? []) {
		echoed.append('set-cookie', cookie);
	}

	return new Response(response.body, { status: response.status, headers: echoed });
}

function forbiddenOrigin(): Response {
	return new Response(ORIGIN_FORBIDDEN, { status: 403, headers: { 'Content-Type': 'application/json' } });
}

function authPreflight(request: Request, crossOrigin: string): Response {
	const headers = new Headers();
	headers.set('Access-Control-Allow-Origin', crossOrigin);
	headers.set('Access-Control-Allow-Credentials', 'true');
	headers.set('Access-Control-Allow-Methods', request.headers.get('access-control-request-method') ?? 'POST');
	const allowHeaders = request.headers.get('access-control-request-headers');
	if (allowHeaders) headers.set('Access-Control-Allow-Headers', allowHeaders);
	headers.set('Access-Control-Max-Age', '7200');
	headers.set('Vary', 'Origin');

	return new Response(null, { status: 204, headers });
}

function applyAuthCors(headers: Headers, crossOrigin: string): void {
	headers.set('Access-Control-Allow-Origin', crossOrigin);
	headers.set('Access-Control-Allow-Credentials', 'true');
	headers.append('Vary', 'Origin');
}

async function forwardApi(
	request: Request,
	clientAddress?: string,
	waitUntil?: (promise: Promise<unknown>) => void,
): Promise<Response> {
	const url = new URL(request.url);
	if (neonAuthUrl && request.method === 'GET' && url.pathname === '/api/session-mode') {
		if (waitUntil) {
			waitUntil(fetch(`${backendUrl}/session-mode`, { signal: AbortSignal.timeout(30_000) }).catch(() => {}));
		}
		return new Response(JSON.stringify({ mode: 'neon', guarded: true }), {
			status: 200,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Cache-Control': 'no-store',
			},
		});
	}

	if (!url.pathname.startsWith(BETTER_AUTH_PREFIX)) {
		const response = await forward(request, clientAddress);
		if (shouldInvalidateContentCache(url.pathname, request.method, response.status)) {
			setEdgeCacheStore(contentCacheKv);
			await invalidateContentCache();
		}
		return response;
	}

	const originHeader = request.headers.get('origin');
	const crossOrigin = allowedCrossOrigin(originHeader);

	if (request.method === 'OPTIONS' && originHeader && request.headers.get('access-control-request-method')) {
		return crossOrigin ? authPreflight(request, crossOrigin) : forbiddenOrigin();
	}

	if (MUTATING_METHODS.has(request.method) && originHeader) {
		const sameOrigin = parseOrigin(originHeader) === url.origin;
		if (!sameOrigin && !crossOrigin) {
			return forbiddenOrigin();
		}
	}

	const response = await forward(request, clientAddress);
	if (crossOrigin) {
		applyAuthCors(response.headers, crossOrigin);
	}

	return response;
}

function extractWaitUntil(locals: unknown): ((promise: Promise<unknown>) => void) | undefined {
	const runtime = locals as
		| {
				cfContext?: { waitUntil?: (promise: Promise<unknown>) => void };
				runtime?: { ctx?: { waitUntil?: (promise: Promise<unknown>) => void } };
		  }
		| undefined;
	if (runtime?.cfContext?.waitUntil) {
		return (promise) => runtime.cfContext!.waitUntil!(promise);
	}
	if (runtime?.runtime?.ctx?.waitUntil) {
		return (promise) => runtime.runtime!.ctx!.waitUntil!(promise);
	}
	return undefined;
}

export const GET: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
export const POST: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
export const PUT: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
export const PATCH: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
export const DELETE: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
export const HEAD: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
export const OPTIONS: APIRoute = (context) =>
	forwardApi(context.request, context.clientAddress, extractWaitUntil(context.locals));
