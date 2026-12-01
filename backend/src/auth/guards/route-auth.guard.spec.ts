import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingHttpHeaders } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { SESSION_READER } from './session-reader.js';
import { RouteAuthGuard } from './route-auth.guard.js';
import type { SessionReader } from './session-reader.js';

/**
 * Unit tests of the unified session guard: public routes stay open, anything
 * else needs a session (401) and the resolved session is attached to the
 * request so handlers and `@Session()` see it.
 */

type StubRoute = {
  handler: object;
  class: object;
  method: string;
  headers: IncomingHttpHeaders;
};

function contextOf(route: StubRoute): {
  context: ExecutionContext;
  request: {
    headers: IncomingHttpHeaders;
    session?: unknown;
    user?: unknown;
  };
} {
  const request = { headers: route.headers, session: undefined, user: undefined };
  const context = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => route.handler,
    getClass: () => route.class,
  } as unknown as ExecutionContext;

  return { context, request };
}

function reflectorWith(metadata: Record<string, unknown>): Reflector {
  const reflector = new Reflector();
  vi.spyOn(reflector, 'getAllAndOverride').mockImplementation((key) =>
    metadata[key as string],
  );

  return reflector;
}

describe('RouteAuthGuard', () => {
  const handler = {};
  const controllerClass = {};
  const route = { handler, class: controllerClass };

  it('resolves the session even on a public route and marks it public', async () => {
    const readSessions = vi.fn(async () => null);
    const reader: SessionReader = { read: readSessions };
    const guard = new RouteAuthGuard(reflectorWith({ PUBLIC: true }), reader);
    const { context, request } = contextOf({
      ...route,
      method: 'GET',
      headers: {},
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    // The session is resolved before the public shortcut, exactly like the
    // library guard does, so `@Session()` keeps working on public routes too.
    expect(readSessions).toHaveBeenCalled();
    expect(request.session).toBe(null);
    expect(request.user).toBe(null);
  });

  it('rejects an anonymous caller with 401', async () => {
    const readSessions = vi.fn(async () => null);
    const reader: SessionReader = { read: readSessions };
    const guard = new RouteAuthGuard(reflectorWith({}), reader);
    const { context } = contextOf({
      ...route,
      method: 'POST',
      headers: { cookie: 'other=value' },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('lets a valid session through and attaches it to the request', async () => {
    const session = { user: { email: 'a@b.c', role: 'admin' } };
    const readSessions = vi.fn(async () => session);
    const reader: SessionReader = { read: readSessions };
    const guard = new RouteAuthGuard(reflectorWith({}), reader);
    const { context, request } = contextOf({
      ...route,
      method: 'POST',
      headers: { cookie: 'x=y' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.session).toBe(session);
    expect(request.user).toBe(session.user);
  });

  it('skips non-http contexts', async () => {
    const readSessions = vi.fn(async () => null);
    const reader: SessionReader = { read: readSessions };
    const guard = new RouteAuthGuard(reflectorWith({}), reader);
    const context = {
      getType: () => 'ws',
      switchToHttp: vi.fn(),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(readSessions).not.toHaveBeenCalled();
  });

  it('injects the session reader through the SESSION_READER token', () => {
    expect(SESSION_READER.description).toBe('SESSION_READER');
  });

  describe('scoped triage bearer token', () => {
    const validToken = 'triage-secret-token-0123456789abcdef';

    it('accepts a valid Bearer token on @AllowTriageToken routes and assigns role "triage"', async () => {
      const prev = process.env.IGNIT_TRIAGE_TOKEN;
      process.env.IGNIT_TRIAGE_TOKEN = validToken;
      try {
        const reader: SessionReader = { read: vi.fn(async () => null) };
        const guard = new RouteAuthGuard(
          reflectorWith({ ALLOW_TRIAGE_TOKEN: true }),
          reader,
        );
        const { context, request } = contextOf({
          ...route,
          method: 'GET',
          headers: { authorization: `Bearer ${validToken}` },
        });

        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(request.user).toMatchObject({
          id: 'system:triage-mcp',
          role: 'triage',
        });
      } finally {
        if (prev === undefined) delete process.env.IGNIT_TRIAGE_TOKEN;
        else process.env.IGNIT_TRIAGE_TOKEN = prev;
      }
    });

    it('rejects even a valid triage token on routes without @AllowTriageToken', async () => {
      const prev = process.env.IGNIT_TRIAGE_TOKEN;
      process.env.IGNIT_TRIAGE_TOKEN = validToken;
      try {
        const reader: SessionReader = { read: vi.fn(async () => null) };
        const guard = new RouteAuthGuard(reflectorWith({}), reader);
        const { context } = contextOf({
          ...route,
          method: 'DELETE',
          headers: { authorization: `Bearer ${validToken}` },
        });

        await expect(guard.canActivate(context)).rejects.toThrow(
          UnauthorizedException,
        );
      } finally {
        if (prev === undefined) delete process.env.IGNIT_TRIAGE_TOKEN;
        else process.env.IGNIT_TRIAGE_TOKEN = prev;
      }
    });

    it('rejects wrong tokens or short/unset IGNIT_TRIAGE_TOKEN', async () => {
      const prev = process.env.IGNIT_TRIAGE_TOKEN;
      try {
        const reader: SessionReader = { read: vi.fn(async () => null) };
        const guard = new RouteAuthGuard(
          reflectorWith({ ALLOW_TRIAGE_TOKEN: true }),
          reader,
        );

        process.env.IGNIT_TRIAGE_TOKEN = validToken;
        const wrong = contextOf({
          ...route,
          method: 'GET',
          headers: { authorization: 'Bearer wrong-token-0123456789abcdef' },
        });
        await expect(guard.canActivate(wrong.context)).rejects.toThrow(
          UnauthorizedException,
        );

        process.env.IGNIT_TRIAGE_TOKEN = 'too-short';
        const shortEnv = contextOf({
          ...route,
          method: 'GET',
          headers: { authorization: 'Bearer too-short' },
        });
        await expect(guard.canActivate(shortEnv.context)).rejects.toThrow(
          UnauthorizedException,
        );

        delete process.env.IGNIT_TRIAGE_TOKEN;
        const unsetEnv = contextOf({
          ...route,
          method: 'GET',
          headers: { authorization: `Bearer ${validToken}` },
        });
        await expect(guard.canActivate(unsetEnv.context)).rejects.toThrow(
          UnauthorizedException,
        );
      } finally {
        if (prev === undefined) delete process.env.IGNIT_TRIAGE_TOKEN;
        else process.env.IGNIT_TRIAGE_TOKEN = prev;
      }
    });
  });
});
