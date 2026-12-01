import { SetMetadata } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { RouteSession } from './session-reader.js';

export const ALLOW_TRIAGE_TOKEN_KEY = 'ALLOW_TRIAGE_TOKEN';
export const TRIAGE_ROLE = 'triage';
export const TRIAGE_USER_ID = 'system:triage-mcp';

const MIN_TRIAGE_TOKEN_LENGTH = 16;

/**
 * Marks a controller or handler as accepting the scoped `IGNIT_TRIAGE_TOKEN`
 * Bearer credential in addition to normal Better Auth admin sessions.
 *
 * Scoped sessions carry `role: 'triage'` (never `'admin'`), so even with a
 * valid token they cannot access any other `@Roles(['admin'])` route.
 */
export const AllowTriageToken = () => SetMetadata(ALLOW_TRIAGE_TOKEN_KEY, true);

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function resolveTriageSession(
  headers: IncomingHttpHeaders,
  configuredToken?: string,
): RouteSession | null {
  const configured = (configuredToken ?? process.env.IGNIT_TRIAGE_TOKEN ?? '').trim();
  if (configured.length < MIN_TRIAGE_TOKEN_LENGTH) {
    return null;
  }

  const rawAuth = headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof authHeader !== 'string') {
    return null;
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) {
    return null;
  }

  const provided = match[1];
  if (!timingSafeEqual(sha256(provided), sha256(configured))) {
    return null;
  }

  return {
    user: {
      id: TRIAGE_USER_ID,
      email: 'triage-mcp@ignit.local',
      name: 'Ignit Triage MCP',
      role: TRIAGE_ROLE,
    },
  };
}
