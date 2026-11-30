import { cachedRead, cacheablePath } from './contentCache';

const baseUrl = (import.meta.env.PUBLIC_API_BASE_URL || '/api').replace(/\/+$/, '');

const ABSOLUTE_URL = /^https?:\/\//i;

type ErrorPayload = {
	message?: string | string[];
};

const CONNECTION_ERROR = 'No se pudo conectar con el servidor. Inténtalo de nuevo en unos minutos.';
const GENERIC_ERROR = 'El servidor no pudo completar la solicitud.';
export const SSR_READ_TIMEOUT_MS = 20_000;

/** Error thrown by the HTTP helpers that preserves the HTTP status (`null` on network/timeout). */
export class ApiHttpError extends Error {
	readonly status: number | null;

	constructor(message: string, status: number | null) {
		super(message);
		this.name = 'ApiHttpError';
		this.status = status;
	}
}

/** Extra options for the read helpers. */
export type RequestOptions = {
	/**
	 * Fallback origin for non-Workers SSR. On Cloudflare, server reads go
	 * directly to BACKEND_URL so they do not re-enter the public Worker; the
	 * browser keeps using the same-origin `/api` proxy.
	 */
	serverOrigin?: string;
	/** JWT for cross-origin API calls when Managed Neon Auth is active. */
	bearerToken?: string;
	/** Browser Cookie header forwarded during SSR for authenticated reads. */
	cookie?: string;
};

/** Builds the request URL, resolving the relative base against `serverOrigin`. */
function resolveUrl(path: string, serverOrigin?: string): string {
	if (ABSOLUTE_URL.test(baseUrl) || !serverOrigin) {
		return `${baseUrl}${path}`;
	}

	return `${serverOrigin.replace(/\/+$/, '')}${baseUrl}${path}`;
}

/** Builds the final request URL for a backend path, the exact order `request`
 * uses: absolute base or same-origin `/api` (+ SSR wiring to the backend).
 * Exported so callers that need a raw URL (multipart XHR uploads) reuse it. */
export async function resolveApiUrl(path: string, serverOrigin?: string): Promise<string> {
	let url = resolveUrl(path, serverOrigin);
	if (import.meta.env.SSR && !ABSOLUTE_URL.test(baseUrl)) {
		const { backendUrl } = await import('./serverEnvironment');
		url = `${backendUrl}${path}`;
	}

	return url;
}

/**
 * Runs the request and normalises the error shape the API returns. Self-hosted
 * modes use cookies; managed mode can add a bearer token through the options.
 */
async function request(path: string, init: RequestInit, options: RequestOptions = {}): Promise<Response> {
	let response: Response;

	try {
		const headers = new Headers(init.headers);
		if (options.bearerToken) headers.set('Authorization', `Bearer ${options.bearerToken}`);
		if (import.meta.env.SSR && options.cookie && !headers.has('cookie')) {
			headers.set('cookie', options.cookie);
		}
		const url = await resolveApiUrl(path, options.serverOrigin);
		response = await fetch(url, {
			credentials: 'include',
			...init,
			headers,
			signal:
				init.signal ??
				(import.meta.env.SSR && init.method === 'GET' ? AbortSignal.timeout(SSR_READ_TIMEOUT_MS) : undefined),
		});
	} catch {
		throw new ApiHttpError(CONNECTION_ERROR, null);
	}

	if (!response.ok) {
		const payload = (await response.json().catch(() => null)) as ErrorPayload | null;
		const message = Array.isArray(payload?.message) ? payload.message[0] : payload?.message;
		throw new ApiHttpError(message || GENERIC_ERROR, response.status);
	}

	return response;
}

export async function postJson(path: string, body: unknown, options: RequestOptions = {}): Promise<void> {
	await request(
		path,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		},
		options,
	);
}

/** POST that returns the created resource JSON body. */
export async function postJsonReturning<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
	const response = await request(
		path,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		},
		options,
	);

	return (await response.json()) as T;
}

export async function putJson(path: string, body: unknown, options: RequestOptions = {}): Promise<void> {
	await request(
		path,
		{
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		},
		options,
	);
}

export async function patchJson(path: string, body: unknown, options: RequestOptions = {}): Promise<void> {
	await request(
		path,
		{
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		},
		options,
	);
}

export async function deleteJson(path: string, options: RequestOptions = {}): Promise<void> {
	await request(path, { method: 'DELETE' }, options);
}

export async function getJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
	// Issue 44: SSR reads of public content share one backend call per head
	// (60 s) — sessions, drafts, admin/bearer reads and browser traffic never
	// reach the cache (see `cacheablePath`).
	const cacheKey = await cacheKeyFor(path, options);
	if (cacheKey) {
		const raw = await cachedRead(cacheKey, () =>
			request(path, { method: 'GET' }, options).then((response) => response.text()),
		);

		return JSON.parse(raw) as T;
	}

	const response = await request(path, { method: 'GET' }, options);

	return (await response.json()) as T;
}

/**
 * The cache key of a `getJson` read: the URL the request really resolves to —
 * `null` when the read must bypass the cache (browser traffic, bearer-token
 * reads, non-public endpoints). The URL is final, so different origins never
 * collide in the same cache.
 */
async function cacheKeyFor(path: string, options: RequestOptions): Promise<string | null> {
	if (!import.meta.env.SSR || options.bearerToken || options.cookie) return null;
	if (!cacheablePath(path)) return null;

	let url = resolveUrl(path, options.serverOrigin);
	if (import.meta.env.SSR && !ABSOLUTE_URL.test(baseUrl)) {
		const { backendUrl } = await import('./serverEnvironment');
		url = `${backendUrl}${path}`;
	}

	return url;
}
