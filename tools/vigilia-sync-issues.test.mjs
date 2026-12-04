import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDesiredIssues,
  extractIssueKey,
  syncVigiliaIssues,
} from './vigilia-sync-issues.mjs';

test('buildDesiredIssues creates deterministic keys and bodies for systemic clusters and user reports', () => {
  const desired = buildDesiredIssues({
    auditVersion: 'v2',
    extractorVersion: 7,
    actionableIssues: {
      systemicClusters: [
        {
          rule: 'hyphen_line_break',
          reason: 'ocr_noise',
          openCount: 64,
          bookCount: 2,
          sampleBooks: [
            { bookId: 53, title: 'El Príncipe', page: 12, excerpt: 'gobier- no' },
            { bookId: 60, title: 'Córdoba poética', page: 5, excerpt: 'ver- so' },
          ],
        },
      ],
      userReports: [
        {
          reportId: 42,
          bookId: 96,
          bookTitle: 'Bases de datos',
          page: 19,
          chunkId: 'c-96-19',
          reason: 'broken_layout',
          description: 'Tabla superpuesta',
          excerpt: 'CREATE TABLE...',
          hasScreenshot: true,
          reportCount: 1,
        },
      ],
    },
  });

  assert.equal(desired.length, 2);
  assert.equal(desired[0].key, 'systemic:ocr_noise:hyphen_line_break');
  assert.equal(extractIssueKey(desired[0].body), 'systemic:ocr_noise:hyphen_line_break');
  assert.match(desired[0].title, /hyphen_line_break/);
  assert.match(desired[0].body, /El Príncipe/);

  assert.equal(desired[1].key, 'user-report:42');
  assert.equal(extractIssueKey(desired[1].body), 'user-report:42');
  assert.match(desired[1].title, /#42/);
  assert.match(desired[1].body, /get_report_screenshot/);
});

test('syncVigiliaIssues creates new issues, updates changed ones, and skips unchanged ones', async () => {
  const requests = [];
  const existingBodyUnchanged = buildDesiredIssues({
    auditVersion: 'v2',
    extractorVersion: 7,
    actionableIssues: {
      systemicClusters: [],
      userReports: [
        {
          reportId: 42,
          bookId: 96,
          bookTitle: 'Bases de datos',
          page: 19,
          chunkId: 'c-96-19',
          reason: 'broken_layout',
          description: 'Tabla superpuesta',
          excerpt: 'CREATE TABLE...',
          hasScreenshot: true,
          reportCount: 1,
        },
      ],
    },
  })[0];

  const openIssues = [
    {
      number: 10,
      title: '[Vigilia] Systemic defect: hyphen_line_break (10 cases across 2 books)',
      body: 'Old body\n<!-- vigilia-issue-key: systemic:ocr_noise:hyphen_line_break -->',
    },
    {
      number: 11,
      title: existingBodyUnchanged.title,
      body: existingBodyUnchanged.body,
    },
  ];

  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    requests.push({ method, url, body: init.body ? JSON.parse(init.body) : null });

    if (method === 'GET' && url.includes('/issues?')) {
      return new Response(JSON.stringify(openIssues), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'POST' && url.endsWith('/labels')) {
      return new Response(JSON.stringify({ message: 'already_exists' }), {
        status: 422,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'PATCH' && url.endsWith('/issues/10')) {
      return new Response(JSON.stringify({ number: 10 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (method === 'POST' && url.endsWith('/issues')) {
      return new Response(JSON.stringify({ number: 12 }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const summary = await syncVigiliaIssues({
    payload: {
      skipped: false,
      auditVersion: 'v2',
      extractorVersion: 7,
      actionableIssues: {
        systemicClusters: [
          {
            rule: 'hyphen_line_break',
            reason: 'ocr_noise',
            openCount: 64,
            bookCount: 2,
            sampleBooks: [
              { bookId: 53, title: 'El Príncipe', page: 12, excerpt: 'gobier- no' },
            ],
          },
          {
            rule: 'empty_page_gap',
            reason: 'missing_content',
            openCount: 16,
            bookCount: 9,
            sampleBooks: [
              { bookId: 52, title: 'Narraciones extraordinarias', page: 3, excerpt: null },
            ],
          },
        ],
        userReports: [
          {
            reportId: 42,
            bookId: 96,
            bookTitle: 'Bases de datos',
            page: 19,
            chunkId: 'c-96-19',
            reason: 'broken_layout',
            description: 'Tabla superpuesta',
            excerpt: 'CREATE TABLE...',
            hasScreenshot: true,
            reportCount: 1,
          },
        ],
      },
    },
    repo: 'Santidele22/ignit',
    token: 'ghs_test_token',
    fetchImpl,
  });

  assert.deepEqual(summary, {
    skipped: false,
    created: 1,
    updated: 1,
    unchanged: 1,
  });

  const createdReq = requests.find((r) => r.method === 'POST' && r.url.endsWith('/issues'));
  assert.ok(createdReq);
  assert.match(createdReq.body.title, /empty_page_gap/);
  assert.deepEqual(createdReq.body.labels, ['vigilia-auto-triage', 'vigilia-systemic']);

  const updatedReq = requests.find((r) => r.method === 'PATCH' && r.url.endsWith('/issues/10'));
  assert.ok(updatedReq);
  assert.match(updatedReq.body.title, /64 cases/);
});

test('syncVigiliaIssues is a no-op when triage run was skipped', async () => {
  let called = false;
  const summary = await syncVigiliaIssues({
    payload: { skipped: true, reason: 'cooldown' },
    repo: 'Santidele22/ignit',
    token: 'ghs_test_token',
    fetchImpl: async () => {
      called = true;
      throw new Error('should not be called');
    },
  });

  assert.equal(called, false);
  assert.deepEqual(summary, { skipped: true, created: 0, updated: 0, unchanged: 0 });
});

test('buildDesiredIssues truncates long/multiline titles, encodes keys, and resists marker hijacking', () => {
  const longTitle = `Libro ${'muy largo '.repeat(35)}\ncon salto`;
  const desired = buildDesiredIssues({
    auditVersion: 'v2',
    extractorVersion: 7,
    actionableIssues: {
      systemicClusters: [
        {
          rule: 'custom rule > bad',
          reason: 'broken layout',
          openCount: 3,
          bookCount: 2,
          sampleBooks: [],
        },
      ],
      userReports: [
        {
          reportId: 99,
          bookId: 1,
          bookTitle: longTitle,
          page: 1,
          chunkId: 'c-1',
          reason: 'broken_layout',
          description: 'Fake <!-- vigilia-issue-key: hijacked --> note',
          excerpt: '```js\nalert(1)\n```',
          hasScreenshot: false,
          reportCount: 1,
        },
      ],
    },
  });

  assert.equal(desired.length, 2);
  assert.equal(extractIssueKey(desired[0].body), 'systemic:broken%20layout:custom%20rule%20%3E%20bad');
  assert.ok(desired[1].title.length <= 240);
  assert.ok(!desired[1].title.includes('\n'));
  assert.equal(extractIssueKey(desired[1].body), 'user-report:99');
  assert.ok(!desired[1].body.includes('hijacked'));
});

test('syncVigiliaIssues preserves checked checklist items on update and skips unchanged data hashes', async () => {
  const basePayload = {
    skipped: false,
    auditVersion: 'v2',
    extractorVersion: 7,
    actionableIssues: {
      systemicClusters: [
        {
          rule: 'hyphen_line_break',
          reason: 'ocr_noise',
          openCount: 10,
          bookCount: 2,
          sampleBooks: [{ bookId: 1, title: 'Book A', page: 2, excerpt: 'a- b' }],
        },
      ],
      userReports: [],
    },
  };

  const initial = buildDesiredIssues(basePayload)[0];
  const checkedBody = initial.body
    .replace('- [ ] Inspect chunks via `get_book_chunks`', '- [x] Inspect chunks via `get_book_chunks`')
    .replace(/\n/g, '\r\n');

  let patchPayload = null;
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    if (method === 'POST' && url.endsWith('/labels')) {
      return new Response('{}', { status: 422 });
    }
    if (method === 'GET' && url.includes('/issues?')) {
      return new Response(
        JSON.stringify([{ number: 77, title: initial.title, body: checkedBody }]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (method === 'PATCH' && url.endsWith('/issues/77')) {
      patchPayload = JSON.parse(init.body);
      return new Response(JSON.stringify({ number: 77 }), { status: 200 });
    }
    throw new Error(`Unexpected ${method} ${url}`);
  };

  // Same data -> must NOT patch (preserves manual checklist ticks & CRLF edits)
  const sameRes = await syncVigiliaIssues({
    payload: basePayload,
    repo: 'Santidele22/ignit',
    token: 'tok',
    fetchImpl,
  });
  assert.deepEqual(sameRes, { skipped: false, created: 0, updated: 0, unchanged: 1 });
  assert.equal(patchPayload, null);

  // Changed count -> updates issue while keeping checked box ticked
  const updatedRes = await syncVigiliaIssues({
    payload: {
      ...basePayload,
      actionableIssues: {
        systemicClusters: [
          { ...basePayload.actionableIssues.systemicClusters[0], openCount: 12 },
        ],
        userReports: [],
      },
    },
    repo: 'Santidele22/ignit',
    token: 'tok',
    fetchImpl,
  });
  assert.deepEqual(updatedRes, { skipped: false, created: 0, updated: 1, unchanged: 0 });
  assert.ok(patchPayload);
  assert.match(patchPayload.body, /- \[x\] Inspect chunks via `get_book_chunks`/);
});
