import { Logger } from '@nestjs/common';
import {
  chatCompletionsUrl,
  llmEndpoint,
  llmFallbackEndpoint,
  type LlmEndpoint,
} from './ai-analysis.config.js';

const llmLogger = new Logger('LlmClient');
const MAX_ATTEMPTS_PER_ENDPOINT = 2;
const DEFAULT_RETRY_DELAY_MS = 800;

export type RequestChatCompletionJsonOptions = {
  stage: string;
  messages: unknown[];
  temperature?: number;
  responseFormat?: { type: 'json_object' };
  maxTokens?: number;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
};

export type ChatCompletionJsonResult = {
  payload: unknown;
  model: string;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host || baseUrl;
  } catch {
    return baseUrl;
  }
}

function isTransientStatus(status: number | null): boolean {
  if (status === null) return true;
  return status === 429 || status >= 500;
}

function logAttemptFailure(entry: {
  stage: string;
  providerHost: string;
  model: string;
  attempt: number;
  status: number | null;
  latencyMs: number;
  error: string;
}): void {
  llmLogger.warn(JSON.stringify(entry));
}

async function requestFromEndpoint(
  endpoint: LlmEndpoint,
  options: RequestChatCompletionJsonOptions,
  fetchImpl: typeof fetch,
  delayMs: number,
  sleepImpl: (ms: number) => Promise<void>,
): Promise<ChatCompletionJsonResult | null> {
  const providerHost = hostOf(endpoint.baseUrl);
  const url = chatCompletionsUrl(endpoint.baseUrl);
  const bodyObj: Record<string, unknown> = {
    model: endpoint.model,
    messages: options.messages,
  };
  if (options.temperature !== undefined) {
    bodyObj.temperature = options.temperature;
  }
  if (options.responseFormat) {
    bodyObj.response_format = options.responseFormat;
  }
  if (options.maxTokens !== undefined) {
    bodyObj.max_tokens = options.maxTokens;
  }
  const serializedBody = JSON.stringify(bodyObj);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_ENDPOINT; attempt += 1) {
    const startedAt = Date.now();
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: serializedBody,
        signal: AbortSignal.timeout(options.timeoutMs),
      });

      if (response.ok) {
        return {
          payload: await response.json(),
          model: endpoint.model,
        };
      }

      const status = typeof response.status === 'number' ? response.status : null;
      logAttemptFailure({
        stage: options.stage,
        providerHost,
        model: endpoint.model,
        attempt,
        status,
        latencyMs: Date.now() - startedAt,
        error: status !== null ? `HTTP ${status}` : 'HTTP error',
      });

      if (!isTransientStatus(status) || attempt >= MAX_ATTEMPTS_PER_ENDPOINT) {
        return null;
      }
    } catch (err) {
      logAttemptFailure({
        stage: options.stage,
        providerHost,
        model: endpoint.model,
        attempt,
        status: null,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      });

      if (attempt >= MAX_ATTEMPTS_PER_ENDPOINT) {
        return null;
      }
    }

    if (delayMs > 0 || options.sleepImpl !== undefined) {
      await sleepImpl(delayMs);
    }
  }

  return null;
}

/**
 * Resilient fail-open OpenAI-compatible chat completions JSON client.
 *
 * Resolves the primary endpoint (`llmEndpoint`) and optional fallback
 * (`llmFallbackEndpoint`), retrying transient `429` / `>= 500` / network
 * errors once per endpoint with backoff, while failing fast on `4xx` client
 * errors (`400`, `401`, `403`, `404`) and returning `null` if all attempts fail.
 */
export async function requestChatCompletionJson(
  options: RequestChatCompletionJsonOptions,
): Promise<ChatCompletionJsonResult | null> {
  const env = options.env ?? process.env;
  const primary = llmEndpoint(env);
  const fallback = llmFallbackEndpoint(env);
  const endpoints = [primary, fallback].filter((ep): ep is LlmEndpoint => ep !== null);

  if (endpoints.length === 0) {
    if (!options.env) {
      llmLogger.warn(
        `LLM_BASE_URL or LLM_API_KEY missing (and no fallback configured); skipping ${options.stage}.`,
      );
    }
    return null;
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return null;
  }

  const delayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const sleepImpl = options.sleepImpl ?? defaultSleep;

  for (const endpoint of endpoints) {
    const result = await requestFromEndpoint(endpoint, options, fetchImpl, delayMs, sleepImpl);
    if (result) {
      return result;
    }
  }

  return null;
}

export type LlmHealthStatus = {
  configured: boolean;
  primaryHost: string | null;
  model: string | null;
  fallbackConfigured: boolean;
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
};

/**
 * Lightweight admin diagnostic probe (`max_tokens: 5`) against the configured
 * LLM endpoint. Never exposes API keys or secrets.
 */
export async function probeLlmHealth(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<LlmHealthStatus> {
  const primary = llmEndpoint(env);
  const fallback = llmFallbackEndpoint(env);
  const endpoint = primary ?? fallback;

  if (!endpoint) {
    return {
      configured: false,
      primaryHost: null,
      model: null,
      fallbackConfigured: false,
      reachable: false,
      latencyMs: null,
      error: 'LLM_BASE_URL o LLM_API_KEY sin configurar',
    };
  }

  const startedAt = Date.now();
  try {
    const response = await fetchImpl(chatCompletionsUrl(endpoint.baseUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${endpoint.apiKey}`,
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 5,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(6_000),
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      return {
        configured: true,
        primaryHost: hostOf(endpoint.baseUrl),
        model: endpoint.model,
        fallbackConfigured: Boolean(fallback),
        reachable: false,
        latencyMs,
        error: `HTTP ${response.status}`,
      };
    }
    return {
      configured: true,
      primaryHost: hostOf(endpoint.baseUrl),
      model: endpoint.model,
      fallbackConfigured: Boolean(fallback),
      reachable: true,
      latencyMs,
    };
  } catch (err) {
    return {
      configured: true,
      primaryHost: hostOf(endpoint.baseUrl),
      model: endpoint.model,
      fallbackConfigured: Boolean(fallback),
      reachable: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
