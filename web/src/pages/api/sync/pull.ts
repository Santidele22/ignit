import type { APIRoute } from 'astro';
import { getServerSession } from '../../../features/auth/api/serverSession';
import {
	handleEdgeSyncPull,
	needsBackendDownloadUrls,
} from '../../../features/library/api/edgeSync';
import { proxySyncRequest } from '../../../features/library/api/syncProxy';
import { createNeonHttpSqlRunner } from '../../../shared/api/neonHttpSql';
import { databaseUrl } from '../../../shared/api/serverEnvironment';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
	const rawBody = await request.text();
	const hasAuthorization = Boolean(request.headers.get('authorization')?.trim());

	if (!databaseUrl || hasAuthorization) {
		return proxySyncRequest('/sync/pull', request, rawBody);
	}

	const session = await getServerSession(request.headers.get('cookie'));
	if (!session.authenticated || !session.user?.id) {
		return new Response(JSON.stringify({ message: 'No autorizado' }), {
			status: 401,
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawBody || '{}');
	} catch {
		return new Response(JSON.stringify({ message: 'JSON inválido' }), {
			status: 400,
			headers: { 'content-type': 'application/json; charset=utf-8' },
		});
	}

	const rawSince =
		parsed && typeof parsed === 'object' && !Array.isArray(parsed)
			? (parsed as { since?: unknown }).since
			: undefined;
	const since = typeof rawSince === 'number' && Number.isFinite(rawSince) ? rawSince : 0;

	try {
		const sql = createNeonHttpSqlRunner(databaseUrl);
		const result = await handleEdgeSyncPull(session.user.id, since, sql);

		if (needsBackendDownloadUrls(result)) {
			return proxySyncRequest('/sync/pull', request, rawBody, {
				sessionResolved: true,
				bearerToken: session.bearerToken,
			});
		}

		return new Response(JSON.stringify(result), {
			status: 200,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
		});
	} catch {
		return new Response(JSON.stringify({ message: 'Error al sincronizar con la base de datos.' }), {
			status: 502,
			headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
		});
	}
};
