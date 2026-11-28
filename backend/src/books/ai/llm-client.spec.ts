import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LLM_MODEL, llmFallbackEndpoint } from './ai-analysis.config.js';
import { requestChatCompletionJson } from './llm-client.js';

function okJsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  } as unknown as Response;
}

function errorResponse(status: number): Response {
  return {
    ok: false,
    status,
    json: async () => ({ error: `HTTP ${status}` }),
  } as unknown as Response;
}

const PRIMARY_ENV = {
  LLM_BASE_URL: 'https://primary.llm.test/v1/',
  LLM_API_KEY: 'secret-primary-key',
  LLM_MODEL: 'primary-model',
} satisfies NodeJS.ProcessEnv;

const DUAL_ENV = {
  ...PRIMARY_ENV,
  LLM_FALLBACK_BASE_URL: 'https://fallback.llm.test/v1/',
  LLM_FALLBACK_API_KEY: 'secret-fallback-key',
  LLM_FALLBACK_MODEL: 'fallback-model',
} satisfies NodeJS.ProcessEnv;

describe('llmFallbackEndpoint', () => {
  it('returns null when fallback base URL or API key is missing', () => {
    expect(llmFallbackEndpoint({})).toBeNull();
    expect(llmFallbackEndpoint({ LLM_FALLBACK_BASE_URL: 'https://fb.test/v1' })).toBeNull();
    expect(llmFallbackEndpoint({ LLM_FALLBACK_API_KEY: 'fb-key' })).toBeNull();
  });

  it('defaults fallback model to primary endpoint model or DEFAULT_LLM_MODEL', () => {
    expect(
      llmFallbackEndpoint({
        LLM_FALLBACK_BASE_URL: 'https://fb.test/v1/',
        LLM_FALLBACK_API_KEY: 'fb-key',
      }),
    ).toEqual({
      baseUrl: 'https://fb.test/v1',
      apiKey: 'fb-key',
      model: DEFAULT_LLM_MODEL,
    });

    expect(
      llmFallbackEndpoint({
        ...PRIMARY_ENV,
        LLM_FALLBACK_BASE_URL: 'https://fb.test/v1/',
        LLM_FALLBACK_API_KEY: 'fb-key',
      }),
    ).toEqual({
      baseUrl: 'https://fb.test/v1',
      apiKey: 'fb-key',
      model: 'primary-model',
    });

    expect(llmFallbackEndpoint(DUAL_ENV)).toEqual({
      baseUrl: 'https://fallback.llm.test/v1',
      apiKey: 'secret-fallback-key',
      model: 'fallback-model',
    });
  });
});

describe('requestChatCompletionJson', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns payload and model on primary 2xx success', async () => {
    const payload = { choices: [{ message: { content: '{"ok":true}' } }] };
    const fetchImpl = vi.fn(async () => okJsonResponse(payload));
    const sleepImpl = vi.fn(async () => undefined);

    const res = await requestChatCompletionJson({
      stage: 'test-stage',
      messages: [{ role: 'user', content: 'SECRET_PROMPT_TEXT' }],
      temperature: 0.2,
      responseFormat: { type: 'json_object' },
      maxTokens: 512,
      timeoutMs: 5_000,
      env: PRIMARY_ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      retryDelayMs: 10,
      sleepImpl,
    });

    expect(res).toEqual({ payload, model: 'primary-model' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://primary.llm.test/v1/chat/completions');
    expect(init.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Bearer secret-primary-key',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'primary-model',
      messages: [{ role: 'user', content: 'SECRET_PROMPT_TEXT' }],
      temperature: 0.2,
      response_format: { type: 'json_object' },
      max_tokens: 512,
    });
  });

  it('retries once on transient 429 and 5xx responses with backoff and recovers', async () => {
    for (const status of [429, 500, 503]) {
      let attempt = 0;
      const payload = { choices: [{ message: { content: '{"recovered":true}' } }] };
      const fetchImpl = vi.fn(async () => {
        attempt += 1;
        return attempt === 1 ? errorResponse(status) : okJsonResponse(payload);
      });
      const sleepImpl = vi.fn(async () => undefined);
      const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      const res = await requestChatCompletionJson({
        stage: `retry-${status}`,
        messages: [{ role: 'user', content: 'DO_NOT_LOG_PROMPT' }],
        timeoutMs: 5_000,
        env: PRIMARY_ENV,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        retryDelayMs: 25,
        sleepImpl,
      });

      expect(res).toEqual({ payload, model: 'primary-model' });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(sleepImpl).toHaveBeenCalledTimes(1);
      expect(sleepImpl).toHaveBeenCalledWith(25);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      const logged = String(warnSpy.mock.calls[0]?.[0]);
      expect(logged).toContain(`retry-${status}`);
      expect(logged).toContain('primary.llm.test');
      expect(logged).toContain('primary-model');
      expect(logged).toContain(String(status));
      expect(logged).not.toContain('secret-primary-key');
      expect(logged).not.toContain('DO_NOT_LOG_PROMPT');

      vi.restoreAllMocks();
    }
  });

  it('retries once on thrown network/timeout errors and recovers', async () => {
    let attempt = 0;
    const payload = { choices: [{ message: { content: '{"ok":true}' } }] };
    const fetchImpl = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('ETIMEDOUT');
      return okJsonResponse(payload);
    });
    const sleepImpl = vi.fn(async () => undefined);

    const res = await requestChatCompletionJson({
      stage: 'network-retry',
      messages: [{ role: 'user', content: 'hello' }],
      timeoutMs: 5_000,
      env: PRIMARY_ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      retryDelayMs: 15,
      sleepImpl,
    });

    expect(res).toEqual({ payload, model: 'primary-model' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledWith(15);
  });

  it('activates fallback provider when primary exhausts transient retries', async () => {
    const fallbackPayload = { choices: [{ message: { content: '{"from":"fallback"}' } }] };
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://primary.llm.test')) {
        return errorResponse(502);
      }
      return okJsonResponse(fallbackPayload);
    });
    const sleepImpl = vi.fn(async () => undefined);

    const res = await requestChatCompletionJson({
      stage: 'fallback-after-502',
      messages: [{ role: 'user', content: 'hello' }],
      timeoutMs: 5_000,
      env: DUAL_ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      retryDelayMs: 10,
      sleepImpl,
    });

    expect(res).toEqual({ payload: fallbackPayload, model: 'fallback-model' });
    expect(fetchImpl).toHaveBeenCalledTimes(3); // 2 primary attempts + 1 fallback attempt
    expect(sleepImpl).toHaveBeenCalledTimes(1);
    const [fallbackUrl, fallbackInit] = fetchImpl.mock.calls[2] as unknown as [string, RequestInit];
    expect(fallbackUrl).toBe('https://fallback.llm.test/v1/chat/completions');
    expect(fallbackInit.headers).toMatchObject({
      authorization: 'Bearer secret-fallback-key',
    });
  });

  it('never retries 400/401/403/404 and immediately tries fallback or returns null', async () => {
    for (const status of [400, 401, 403, 404]) {
      const fallbackPayload = { choices: [{ message: { content: '{"from":"fallback"}' } }] };
      const fetchWithFallback = vi.fn(async (url: string) =>
        url.startsWith('https://primary.llm.test')
          ? errorResponse(status)
          : okJsonResponse(fallbackPayload),
      );
      const sleepImpl = vi.fn(async () => undefined);

      const resWithFallback = await requestChatCompletionJson({
        stage: `non-retry-${status}`,
        messages: [{ role: 'user', content: 'hello' }],
        timeoutMs: 5_000,
        env: DUAL_ENV,
        fetchImpl: fetchWithFallback as unknown as typeof fetch,
        retryDelayMs: 50,
        sleepImpl,
      });

      expect(resWithFallback).toEqual({ payload: fallbackPayload, model: 'fallback-model' });
      expect(fetchWithFallback).toHaveBeenCalledTimes(2);
      expect(sleepImpl).not.toHaveBeenCalled();

      const fetchNoFallback = vi.fn(async () => errorResponse(status));
      const resNoFallback = await requestChatCompletionJson({
        stage: `non-retry-single-${status}`,
        messages: [{ role: 'user', content: 'hello' }],
        timeoutMs: 5_000,
        env: PRIMARY_ENV,
        fetchImpl: fetchNoFallback as unknown as typeof fetch,
        retryDelayMs: 50,
        sleepImpl,
      });

      expect(resNoFallback).toBeNull();
      expect(fetchNoFallback).toHaveBeenCalledTimes(1);
      expect(sleepImpl).not.toHaveBeenCalled();
    }
  });

  it('fails open to null when both primary and fallback fail', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://primary.llm.test')) {
        throw new Error('primary down');
      }
      return errorResponse(503);
    });
    const sleepImpl = vi.fn(async () => undefined);

    const res = await requestChatCompletionJson({
      stage: 'double-failure',
      messages: [{ role: 'user', content: 'hello' }],
      timeoutMs: 5_000,
      env: DUAL_ENV,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      retryDelayMs: 5,
      sleepImpl,
    });

    expect(res).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(4); // 2 primary + 2 fallback
    expect(sleepImpl).toHaveBeenCalledTimes(2);
  });

  it('returns null without network calls when neither primary nor fallback is configured', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async () => okJsonResponse({}));

    const res = await requestChatCompletionJson({
      stage: 'unconfigured',
      messages: [{ role: 'user', content: 'hello' }],
      timeoutMs: 5_000,
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(res).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('logs Logger.warn once when options.env is omitted and no endpoint is configured', async () => {
    const savedBase = process.env.LLM_BASE_URL;
    const savedKey = process.env.LLM_API_KEY;
    const savedFbBase = process.env.LLM_FALLBACK_BASE_URL;
    const savedFbKey = process.env.LLM_FALLBACK_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_FALLBACK_BASE_URL;
    delete process.env.LLM_FALLBACK_API_KEY;

    try {
      const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const res = await requestChatCompletionJson({
        stage: 'unconfigured-process-env',
        messages: [{ role: 'user', content: 'hello' }],
        timeoutMs: 5_000,
      });
      expect(res).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (savedBase !== undefined) process.env.LLM_BASE_URL = savedBase;
      if (savedKey !== undefined) process.env.LLM_API_KEY = savedKey;
      if (savedFbBase !== undefined) process.env.LLM_FALLBACK_BASE_URL = savedFbBase;
      if (savedFbKey !== undefined) process.env.LLM_FALLBACK_API_KEY = savedFbKey;
    }
  });
});
