import type { Repository } from 'typeorm';
import type { BookFormatReport } from '../entities/format-report.entity.js';
import { summarizeReadingQuality, type ReadingQualitySummary } from './reading.audit.js';
import type { BookReadingDocument } from './reading.types.js';

export interface SyncAuditResult {
  summary: ReadingQualitySummary;
  reportsCreated: number;
  reportsUpdated: number;
  reportsAutoClosed: number;
}

function isAutoAuditMetadata(metadata: string | null | undefined): boolean {
  if (!metadata) return false;
  try {
    const parsed = JSON.parse(metadata) as { source?: unknown };
    return parsed?.source === 'auto_audit';
  } catch {
    return metadata.includes('"source":"auto_audit"');
  }
}

/**
 * Runs `summarizeReadingQuality` for one book, upserts open `auto_audit`
 * reports without inflating `reportCount`, and auto-closes any previously open
 * `auto_audit` reports whose underlying defect no longer fires.
 */
export async function syncBookAuditReports(
  repo: Repository<BookFormatReport>,
  bookId: number,
  doc: BookReadingDocument,
  options: { autoCloseResolved?: boolean } = {},
): Promise<SyncAuditResult> {
  const summary = summarizeReadingQuality(doc);
  let reportsCreated = 0;
  let reportsUpdated = 0;
  let reportsAutoClosed = 0;

  const existingForBook = await repo.find({ where: { bookId } });
  const existingByKey = new Map<string, BookFormatReport>();
  for (const row of existingForBook) {
    if (row.status !== 'open' && row.status !== 'in_progress' && row.status !== 'wontfix') {
      continue;
    }
    const key = `${row.chunkId ?? ''}::${row.reason}`;
    if (!existingByKey.has(key) || row.status === 'open') {
      existingByKey.set(key, row);
    }
  }

  const activeKeys = new Set<string>();

  for (const issue of summary.issues) {
    const key = `${issue.chunkId}::${issue.reason}`;
    activeKeys.add(key);
    const meta = JSON.stringify({
      source: 'auto_audit',
      rule: issue.rule,
      auditVersion: summary.auditVersion,
      extractorVersion: doc.extractorVersion ?? null,
    });

    const existing = existingByKey.get(key);

    if (existing) {
      if (existing.status === 'open') {
        existing.description = existing.description ?? issue.description;
        existing.excerpt = existing.excerpt ?? (issue.excerpt || null);
        existing.metadata = meta;
        await repo.save(existing);
        reportsUpdated += 1;
      }
    } else {
      const row = repo.create({
        bookId,
        userId: 'system:audit',
        chunkId: issue.chunkId,
        page: issue.page,
        reason: issue.reason,
        excerpt: issue.excerpt || null,
        description: issue.description,
        metadata: meta,
        status: 'open',
        reportCount: 1,
      });
      await repo.save(row);
      reportsCreated += 1;
    }
  }

  if (options.autoCloseResolved !== false) {
    for (const row of existingForBook) {
      if (row.status !== 'open' || !isAutoAuditMetadata(row.metadata)) continue;
      const key = `${row.chunkId ?? ''}::${row.reason}`;
      if (!activeKeys.has(key)) {
        row.status = 'fixed';
        row.resolvedAt = new Date();
        row.resolvedBy = 'auto-audit';
        row.resolutionNote = 'Resuelto automáticamente tras verificación de auditoría.';
        await repo.save(row);
        reportsAutoClosed += 1;
      }
    }
  }

  return { summary, reportsCreated, reportsUpdated, reportsAutoClosed };
}
