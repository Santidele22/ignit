#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const BASE_LABEL = 'vigilia-auto-triage';
const SYSTEMIC_LABEL = 'vigilia-systemic';
const USER_REPORT_LABEL = 'vigilia-user-report';
const MAX_TITLE_LENGTH = 240;

const LABELS_TO_ENSURE = [
  {
    name: BASE_LABEL,
    color: 'd97706',
    description: 'Auto-created by Vigilia auto-triage cron for root-cause fixes',
  },
  {
    name: SYSTEMIC_LABEL,
    color: 'b91c1c',
    description: 'Systemic extractor/normalizer defect firing across >= 2 books',
  },
  {
    name: USER_REPORT_LABEL,
    color: '1d4ed8',
    description: 'Reader-submitted Vigilia format report awaiting investigation',
  },
];

const ISSUE_KEY_GLOBAL_RE = /<!--\s*vigilia-issue-key:\s*([^\s>]+)\s*-->/g;
const DATA_HASH_GLOBAL_RE = /<!--\s*vigilia-data-hash:\s*([a-f0-9]+)\s*-->/g;

function sanitizeUntrustedText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```/g, '``\u200b`')
    .trim();
}

function sanitizeTitle(raw, maxLen = MAX_TITLE_LENGTH) {
  const singleLine = String(raw ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

function escapeTableCell(value) {
  const clean = sanitizeUntrustedText(value);
  if (!clean) return '—';
  return clean.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim() || '—';
}

function extractLastMatch(body, globalRegex) {
  if (typeof body !== 'string') return null;
  let last = null;
  for (const match of body.matchAll(globalRegex)) {
    last = match[1] ?? null;
  }
  return last;
}

export function extractIssueKey(body) {
  return extractLastMatch(body, ISSUE_KEY_GLOBAL_RE);
}

export function extractDataHash(body) {
  return extractLastMatch(body, DATA_HASH_GLOBAL_RE);
}

function computeDataHash(data) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
}

function preserveCheckedItems(existingBody, nextBody) {
  if (typeof existingBody !== 'string') return nextBody;
  const checkedLabels = new Set();
  for (const line of existingBody.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^- \[[xX]\] (.+)$/.exec(line.trim());
    if (match) checkedLabels.add(match[1]);
  }
  if (checkedLabels.size === 0) return nextBody;

  return nextBody
    .split('\n')
    .map((line) => {
      const match = /^- \[ \] (.+)$/.exec(line);
      if (match && checkedLabels.has(match[1])) {
        return `- [x] ${match[1]}`;
      }
      return line;
    })
    .join('\n');
}

export function buildDesiredIssues(payload) {
  const actionable = payload?.actionableIssues;
  if (!actionable || typeof actionable !== 'object') return [];

  const auditVersion = payload.auditVersion ?? 'unknown';
  const extractorVersion = payload.extractorVersion ?? 'unknown';
  const desired = [];

  for (const cluster of actionable.systemicClusters ?? []) {
    if (!cluster || typeof cluster.rule !== 'string' || typeof cluster.reason !== 'string') {
      continue;
    }
    const key = `systemic:${encodeURIComponent(cluster.reason)}:${encodeURIComponent(cluster.rule)}`;
    const title = sanitizeTitle(
      `[Vigilia] Systemic defect: ${cluster.rule} (${cluster.openCount} cases across ${cluster.bookCount} books)`,
    );

    const sortedSamples = [...(cluster.sampleBooks ?? [])].sort((a, b) => a.bookId - b.bookId);
    const dataHash = computeDataHash({
      kind: 'systemic',
      auditVersion,
      extractorVersion,
      rule: cluster.rule,
      reason: cluster.reason,
      openCount: cluster.openCount,
      bookCount: cluster.bookCount,
      sampleBooks: sortedSamples,
    });

    const sampleRows = sortedSamples
      .map(
        (b) =>
          `| #${b.bookId} | ${escapeTableCell(b.title)} | p. ${b.page} | ${escapeTableCell(b.excerpt)} |`,
      )
      .join('\n');

    const body = [
      `Detected automatically by Vigilia auto-triage (\`auditVersion=${auditVersion}\`, \`extractorVersion=v${extractorVersion}\`).`,
      '',
      '## Summary',
      `- **Rule:** \`${sanitizeUntrustedText(cluster.rule)}\``,
      `- **Reason:** \`${sanitizeUntrustedText(cluster.reason)}\``,
      `- **Open occurrences:** ${cluster.openCount}`,
      `- **Affected books:** ${cluster.bookCount}`,
      '',
      '## Sample Affected Books',
      '| Book ID | Title | Page | Excerpt |',
      '| --- | --- | --- | --- |',
      sampleRows || '| — | — | — | — |',
      '',
      '## Route 1 Checklist (Root-Cause Fix)',
      '- [ ] Inspect chunks via `get_book_chunks` (`ignit-triage` MCP) to confirm root cause vs false positive.',
      '- [ ] Add a failing regression slice to `backend/src/books/reading/reading.golden.spec.ts` (observe RED).',
      '- [ ] Fix the root cause in `reading.pdfjs.ts`, `reading.normalizer.ts`, `reading.audit.ts`, or `web/src/features/book/`.',
      '- [ ] Run backend & web test suites and deploy.',
      '- [ ] Re-extract affected books (`reextract_book`) and confirm positive score delta.',
      '',
      `<!-- vigilia-data-hash: ${dataHash} -->`,
      `<!-- vigilia-issue-key: ${key} -->`,
    ].join('\n');

    desired.push({
      key,
      dataHash,
      title,
      body,
      labels: [BASE_LABEL, SYSTEMIC_LABEL],
    });
  }

  for (const report of actionable.userReports ?? []) {
    if (!report || typeof report.reportId !== 'number') continue;
    const key = `user-report:${report.reportId}`;
    const cleanBookTitle = sanitizeUntrustedText(report.bookTitle) || `Book #${report.bookId}`;
    const cleanReason = sanitizeUntrustedText(report.reason) || 'other';
    const cleanDescription = sanitizeUntrustedText(report.description);
    const cleanExcerpt = sanitizeUntrustedText(report.excerpt);
    const title = sanitizeTitle(
      `[Vigilia User Report #${report.reportId}] ${cleanReason} in ${cleanBookTitle} (p. ${report.page})`,
    );

    const dataHash = computeDataHash({
      kind: 'user-report',
      auditVersion,
      extractorVersion,
      reportId: report.reportId,
      bookId: report.bookId,
      bookTitle: cleanBookTitle,
      page: report.page,
      chunkId: report.chunkId,
      reason: cleanReason,
      description: cleanDescription,
      excerpt: cleanExcerpt,
      hasScreenshot: Boolean(report.hasScreenshot),
      reportCount: report.reportCount ?? 1,
    });

    const lines = [
      `Reader-submitted Vigilia format report surfaced by auto-triage (\`auditVersion=${auditVersion}\`, \`extractorVersion=v${extractorVersion}\`).`,
      '',
      '## Report Details',
      `- **Report ID:** #${report.reportId}`,
      `- **Book:** #${report.bookId} — ${cleanBookTitle}`,
      `- **Page / Chunk:** p. ${report.page} (\`${sanitizeUntrustedText(report.chunkId)}\`)`,
      `- **Reason:** \`${cleanReason}\``,
      `- **Duplicate report count:** ${report.reportCount ?? 1}`,
      `- **Screenshot attached:** ${report.hasScreenshot ? 'Yes (inspect with `get_report_screenshot` in `ignit-triage` MCP)' : 'No'}`,
    ];

    if (cleanDescription) {
      lines.push('', '## Reader Description', `> ${cleanDescription.replace(/\r?\n/g, '\n> ')}`);
    }
    if (cleanExcerpt) {
      lines.push('', '## Excerpt', '```text', cleanExcerpt, '```');
    }

    lines.push(
      '',
      '## Triage Checklist',
      '- [ ] Inspect chunk context via `get_book_chunks` (and screenshot if attached).',
      '- [ ] If systemic (extractor/normalizer/UI), fix via Route 1 with a regression test.',
      '- [ ] If book-specific, patch via `patch_book_chunks` or `reextract_book`.',
      `- [ ] Resolve report #${report.reportId} via \`update_format_report\` once verified.`,
      '',
      `<!-- vigilia-data-hash: ${dataHash} -->`,
      `<!-- vigilia-issue-key: ${key} -->`,
    );

    desired.push({
      key,
      dataHash,
      title,
      body: lines.join('\n'),
      labels: [BASE_LABEL, USER_REPORT_LABEL],
    });
  }

  return desired;
}

async function githubRequest(fetchImpl, token, url, options = {}) {
  return fetchImpl(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
}

async function ensureLabels(fetchImpl, token, apiBase) {
  for (const label of LABELS_TO_ENSURE) {
    const res = await githubRequest(fetchImpl, token, `${apiBase}/labels`, {
      method: 'POST',
      body: JSON.stringify(label),
    });
    if (!res.ok && res.status !== 422) {
      const text = await res.text();
      throw new Error(`Failed to ensure label "${label.name}" (${res.status}): ${text}`);
    }
  }
}

async function listOpenManagedIssues(fetchImpl, token, apiBase) {
  const map = new Map();
  for (let page = 1; page <= 50; page += 1) {
    const url = `${apiBase}/issues?state=open&labels=${encodeURIComponent(BASE_LABEL)}&per_page=100&page=${page}`;
    const res = await githubRequest(fetchImpl, token, url);
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Failed to list open issues (${res.status}): ${text}`);
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) break;
    for (const issue of items) {
      if (issue.pull_request) continue;
      const key = extractIssueKey(issue.body);
      if (key && !map.has(key)) {
        map.set(key, issue);
      }
    }
    if (items.length < 100) break;
  }
  return map;
}

export async function syncVigiliaIssues({
  payload,
  repo,
  token,
  fetchImpl = globalThis.fetch,
}) {
  if (!payload || payload.skipped) {
    return { skipped: true, created: 0, updated: 0, unchanged: 0 };
  }

  const desired = buildDesiredIssues(payload);
  if (desired.length === 0) {
    return { skipped: false, created: 0, updated: 0, unchanged: 0 };
  }

  const apiBase = `https://api.github.com/repos/${repo}`;
  await ensureLabels(fetchImpl, token, apiBase);
  const existingByKey = await listOpenManagedIssues(fetchImpl, token, apiBase);

  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const item of desired) {
    const existing = existingByKey.get(item.key);
    if (existing) {
      const existingHash = extractDataHash(existing.body);
      if (existing.title === item.title && existingHash === item.dataHash) {
        unchanged += 1;
        continue;
      }
      const mergedBody = preserveCheckedItems(existing.body, item.body);
      const res = await githubRequest(fetchImpl, token, `${apiBase}/issues/${existing.number}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: item.title, body: mergedBody }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Failed to update issue #${existing.number} (${res.status}): ${text}`);
      }
      updated += 1;
    } else {
      const res = await githubRequest(fetchImpl, token, `${apiBase}/issues`, {
        method: 'POST',
        body: JSON.stringify({
          title: item.title,
          body: item.body,
          labels: item.labels,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Failed to create issue "${item.title}" (${res.status}): ${text}`);
      }
      created += 1;
    }
  }

  return { skipped: false, created, updated, unchanged };
}

async function main() {
  const filePath = process.argv[2] ?? process.env.TRIAGE_RESPONSE_FILE;
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;

  if (!filePath) {
    throw new Error('Usage: node tools/vigilia-sync-issues.mjs <triage-response.json>');
  }
  if (!repo || !token) {
    throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN environment variables are required.');
  }

  const raw = await readFile(filePath, 'utf8');
  const payload = JSON.parse(raw);
  const summary = await syncVigiliaIssues({ payload, repo, token });
  console.log(JSON.stringify(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
