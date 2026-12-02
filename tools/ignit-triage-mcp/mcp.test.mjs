import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTriageClient } from './client.mjs';
import { createMcpHandler, TOOLS } from './mcp.mjs';

function makeMockFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const parsed = new URL(url);
    const key = `${init.method ?? 'GET'} ${parsed.pathname}${parsed.search}`;
    const match = routes[key] ?? routes[`${init.method ?? 'GET'} ${parsed.pathname}`];
    if (!match) {
      return new Response(JSON.stringify({ message: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (match.binary) {
      return new Response(match.binary, {
        status: match.status ?? 200,
        headers: { 'content-type': match.mimeType ?? 'image/png' },
      });
    }
    return new Response(JSON.stringify(match.body), {
      status: match.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetchImpl, calls };
}

describe('ignit-triage-mcp', () => {
  const TOKEN = 'test-triage-secret-0123456789abcdef';

  it('handles initialize and tools/list', async () => {
    const { fetchImpl } = makeMockFetch({});
    const handle = createMcpHandler(
      createTriageClient({ apiUrl: 'https://api.ignit.test', token: TOKEN, fetchImpl }),
    );

    const initRes = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(initRes.result.serverInfo.name, 'ignit-triage');
    assert.equal(initRes.result.protocolVersion, '2024-11-05');

    const listRes = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(listRes.result.tools.length, TOOLS.length);
  });

  it('lists format reports with Bearer auth and summarizes repeated patterns', async () => {
    const { fetchImpl, calls } = makeMockFetch({
      'GET /admin/format-reports?status=open&page=1&pageSize=20': {
        body: {
          items: [
            { id: 1, bookId: 10, bookTitle: 'Clean Code', reason: 'split_code', reportCount: 3 },
            { id: 2, bookId: 10, bookTitle: 'Clean Code', reason: 'ocr_noise', reportCount: 1 },
          ],
          total: 2,
          offset: 0,
          limit: 20,
        },
      },
    });
    const handle = createMcpHandler(
      createTriageClient({ apiUrl: 'https://api.ignit.test/', token: TOKEN, fetchImpl }),
    );

    const res = await handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_format_reports', arguments: {} },
    });

    assert.equal(res.result.isError, undefined);
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
    const payload = JSON.parse(res.result.content[0].text);
    assert.equal(payload.total, 2);
    assert.deepEqual(payload.summary.byReason, { split_code: 3, ocr_noise: 1 });
    assert.deepEqual(payload.summary.byBook, { '10:Clean Code': 2 });
  });

  it('fetches report screenshots as MCP image content blocks', async () => {
    const pngBytes = Buffer.from('fake-png-bytes');
    const { fetchImpl } = makeMockFetch({
      'GET /admin/format-reports/42/screenshot': {
        binary: pngBytes,
        mimeType: 'image/png',
      },
    });
    const handle = createMcpHandler(
      createTriageClient({ apiUrl: 'https://api.ignit.test', token: TOKEN, fetchImpl }),
    );

    const res = await handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'get_report_screenshot', arguments: { reportId: 42 } },
    });

    assert.equal(res.result.content[1].type, 'image');
    assert.equal(res.result.content[1].mimeType, 'image/png');
    assert.equal(res.result.content[1].data, pngBytes.toString('base64'));
  });

  it('supports get_book_chunks, reextract_book, patch_book_chunks, and update_format_report', async () => {
    const { fetchImpl, calls } = makeMockFetch({
      'GET /admin/format-reports/books/7/chunks?page=3': {
        body: { bookId: 7, chunks: [{ id: 'c-3-1', page: 3, type: 'para', text: 'Hola' }] },
      },
      'POST /admin/format-reports/books/7/reextract': {
        body: { bookId: 7, totalChunks: 120, resolvedReports: 2, remainingIssues: 0 },
      },
      'PATCH /admin/format-reports/books/7/chunks': {
        body: { bookId: 7, applied: true, dropped: 1 },
      },
      'PATCH /admin/format-reports/10': {
        body: { id: 10, status: 'fixed', resolutionNote: 'Re-extracted' },
      },
      'GET /admin/format-reports/telemetry': {
        body: { latestAuditVersion: 'v2', kpis: { meanQualityScore: 96.5 } },
      },
      'POST /admin/format-reports/canary': {
        body: { id: 1, bookId: 7, actor: 'canary', canarySampledPages: 5, canaryDefectsFound: 0 },
      },
    });
    const handle = createMcpHandler(
      createTriageClient({ apiUrl: 'https://api.ignit.test', token: TOKEN, fetchImpl }),
    );

    const chunks = await handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'get_book_chunks', arguments: { bookId: 7, page: 3 } },
    });
    assert.equal(JSON.parse(chunks.result.content[0].text).bookId, 7);

    const reextract = await handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'reextract_book', arguments: { bookId: 7 } },
    });
    assert.equal(JSON.parse(reextract.result.content[0].text).resolvedReports, 2);

    const patch = await handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'patch_book_chunks',
        arguments: {
          bookId: 7,
          patches: [
            { op: 'drop', id: 'c-3-1' },
            {
              op: 'set_table',
              id: 'c-3-2',
              headers: ['Pronombre', 'Verbo'],
              rows: [['Eu', 'faço']],
            },
          ],
        },
      },
    });
    assert.equal(JSON.parse(patch.result.content[0].text).dropped, 1);

    const update = await handle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'update_format_report',
        arguments: { reportId: 10, status: 'fixed', resolutionNote: 'Re-extracted' },
      },
    });
    assert.equal(JSON.parse(update.result.content[0].text).status, 'fixed');

    const telemetry = await handle({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'get_quality_telemetry', arguments: {} },
    });
    assert.equal(JSON.parse(telemetry.result.content[0].text).latestAuditVersion, 'v2');

    const canary = await handle({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'record_canary_scan',
        arguments: { bookId: 7, sampledPages: 5, defectsFound: 0, notes: 'Clean' },
      },
    });
    assert.equal(JSON.parse(canary.result.content[0].text).actor, 'canary');
    assert.equal(calls.length, 6);
  });

  it('returns tool error without leaking token when token is missing or API rejects', async () => {
    const { fetchImpl } = makeMockFetch({});
    const missingTokenHandle = createMcpHandler(
      createTriageClient({ apiUrl: 'https://api.ignit.test', token: '', fetchImpl }),
    );

    const errRes = await missingTokenHandle({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'list_format_reports', arguments: {} },
    });
    assert.equal(errRes.result.isError, true);
    assert.match(errRes.result.content[0].text, /IGNIT_TRIAGE_TOKEN/);

    const authHandle = createMcpHandler(
      createTriageClient({ apiUrl: 'https://api.ignit.test', token: TOKEN, fetchImpl }),
    );
    const notFound = await authHandle({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'get_report_screenshot', arguments: { reportId: 999 } },
    });
    assert.equal(notFound.result.isError, true);
    assert.equal(notFound.result.content[0].text.includes(TOKEN), false);
  });
});
