import { getServerSession } from '../../auth/api/serverSession';
import { backendUrl } from '../../../shared/api/serverEnvironment';

export interface ProxySyncOptions {
	sessionResolved?: boolean;
	bearerToken?: string;
}

export async function proxySyncRequest(
	path: '/sync/push' | '/sync/pull',
	request: Request,
	rawBody: string,
	options: ProxySyncOptions = {},
): Promise<Response> {
	const cookie = request.headers.get('cookie');
	let authorization = request.headers.get('authorization')?.trim() || null;

	if (!authorization) {
		if (options.bearerToken) {
			authorization = `Bearer ${options.bearerToken}`;
		} else if (!options.sessionResolved && cookie) {
			const session = await getServerSession(cookie);
			if (session.authenticated && session.bearerToken) {
				authorization = `Bearer ${session.bearerToken}`;
			}
		}
	}

	const headers: Record<string, string> = {
		'content-type': 'application/json',
		...(cookie ? { cookie } : {}),
		...(authorization ? { authorization } : {}),
	};

	let upstream: Response;
	try {
		upstream = await fetch(`${backendUrl}${path}`, {
			method: 'POST',
			headers,
			body: rawBody,
		});
	} catch {
		return new Response(
			JSON.stringify({ message: 'No se pudo conectar con el servidor de sincronización.' }),
			{
				status: 502,
				headers: {
					'content-type': 'application/json; charset=utf-8',
					'cache-control': 'no-store',
				},
			},
		);
	}

	const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
	return new Response(upstream.body, {
		status: upstream.status,
		headers: {
			'content-type': contentType,
			'cache-control': 'no-store',
		},
	});
}
