import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Injectable, Inject, NotFoundException, Optional, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type FindOptionsWhere, type Repository } from 'typeorm';
import { paginate } from '../../common/pagination/paginate.js';
import type { PagedResult } from '../../common/pagination/pagination.dto.js';
import { applyRefinementPatches, validateRefinerPatches } from '../ai/ai-refiner.parser.js';
import { refineReadingDocument } from '../ai/ai-refiner.service.js';
import { Book } from '../entities/book.entity.js';
import {
  BookFormatReport,
  FORMAT_REPORT_RESOLUTION_NOTE_MAX_LENGTH,
  type FormatReportStatus,
} from '../entities/format-report.entity.js';
import {
  FormatAuditRun,
  type FormatAuditRunActor,
} from '../entities/format-audit-run.entity.js';
import { findBookOrFail } from '../lib/book-lookup.js';
import { loadBookFirewallReport } from '../lib/book-firewall-report.js';
import { readingDeterministicJsonKey, readingJsonKey } from '../lib/book-sidecar-keys.js';
import type { PdfFirewallReport } from '../pdf-firewall/pdf-firewall.types.js';
import { persistBookIgb1, readBookIgb1 } from '../igb/igb1.storage.js';
import { extractReadingFromPdf } from '../reading/book-reading.extractor.js';
import {
  AUDIT_RULESET_VERSION,
  auditReadingDocument,
  summarizeReadingQuality,
  type ReadingQualitySummary,
} from '../reading/reading.audit.js';
import { syncBookAuditReports } from '../reading/reading.audit-sync.js';
import { extractReadingFromEpub } from '../reading/reading.epub.js';
import { normalizeReadingDocument } from '../reading/reading.normalizer.js';
import { detectBookFormat, detectBookFormatFromHeader } from '../pdf.util.js';
import {
  readBookDeterministicReadingJson,
  readBookReadingJson,
  writeBookDeterministicReadingJson,
  writeBookReadingJson,
} from '../reading/reading.state.js';
import {
  READING_EXTRACTOR_VERSION,
  type AiRefinementSummary,
  type BookReadingDocument,
} from '../reading/reading.types.js';
import { BOOK_STORAGE } from '../storage/book-storage.js';
import type { BookStorage } from '../storage/book-storage.js';
import {
  applyReviewDecision,
  applyUnpublish,
  presentAdminBook,
  type AdminBookView,
} from './book-review.js';
import type { AdminBooksQueryDto } from './dto/admin-books-query.dto.js';
import type { AdminFormatReportsQueryDto } from './dto/admin-format-reports-query.dto.js';
import type { AuditFormatReportsDto } from './dto/audit-format-reports.dto.js';
import type { RecordCanaryScanDto } from './dto/record-canary-scan.dto.js';
import type { ReviewBookDto } from './dto/review-book.dto.js';
import type { UnpublishBookDto } from './dto/unpublish-book.dto.js';
import type { UpdateFormatReportDto } from './dto/update-format-report.dto.js';

export interface AdminFormatReportView {
  id: number;
  bookId: number;
  bookTitle: string | null;
  bookAuthor: string | null;
  userId: string;
  chunkId: string;
  page: number;
  reason: string;
  excerpt: string | null;
  description: string | null;
  hasScreenshot: boolean;
  metadata: Record<string, unknown> | null;
  status: FormatReportStatus;
  reportCount: number;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Admin review surface (S4): the paginated upload queue and the one decision
 * endpoint. Both read the `books` table directly — there is no second copy of
 * the pipeline, the dashboard just sees the review columns.
 */
@Injectable()
export class BooksAdminService {
  constructor(
    @InjectRepository(Book)
    private readonly booksRepository: Repository<Book>,
    @Inject(BOOK_STORAGE)
    private readonly bookStorage: BookStorage,
    @Optional()
    @InjectRepository(BookFormatReport)
    private readonly formatReportsRepository?: Repository<BookFormatReport>,
    @Optional()
    @InjectRepository(FormatAuditRun)
    private readonly auditRunsRepository?: Repository<FormatAuditRun>,
  ) {}

  /** One page of the queue, newest rows last, with the owner email joined in. */
  async list(query: AdminBooksQueryDto): Promise<PagedResult<AdminBookView>> {
    const where: Partial<Pick<Book, 'reviewStatus' | 'published'>> = {};
    if (query.review) {
      where.reviewStatus = query.review;
    }
    if (query.published !== undefined) {
      where.published = query.published;
    }

    const page = await paginate(this.booksRepository, query, {
      where,
      order: { id: 'ASC' },
      relations: { owner: true },
    });

    return { ...page, items: page.items.map(presentAdminBook) };
  }

  /** Records one admin decision on an existing book and answers its new state. */
  async review(
    id: number,
    dto: ReviewBookDto,
    reviewerId: string,
  ): Promise<AdminBookView> {
    const book = await findBookOrFail(this.booksRepository, id);
    applyReviewDecision(book, dto, reviewerId);

    return presentAdminBook(await this.booksRepository.save(book));
  }

  /** Immediately unpublishes a book from the public catalog (takedown). */
  async unpublish(
    id: number,
    dto: UnpublishBookDto,
    reviewerId: string,
  ): Promise<AdminBookView> {
    const book = await findBookOrFail(this.booksRepository, id);
    applyUnpublish(book, dto, reviewerId);

    return presentAdminBook(await this.booksRepository.save(book));
  }

  /**
   * Answers the stored per-tier firewall pipeline report of one upload (S3):
   * the exact evidence the deterministic firewall collected when the PDF was
   * attached, including rejected uploads whose file never survived.
   * A `404` means no report exists (pre-sidecar uploads or no file at all).
   */
  async firewall(id: number): Promise<PdfFirewallReport> {
    const book = await findBookOrFail(this.booksRepository, id);
    const report = await loadBookFirewallReport(book.id, this.bookStorage);
    if (!report) {
      throw new NotFoundException('Este libro no tiene reporte de firewall');
    }
    return report;
  }

  /**
   * Re-runs the LLM structural refiner on a book's deterministic baseline (or
   * current `reading.json`), saving the deterministic backup beforehand so the
   * admin can always revert.
   */
  async refineReading(id: number): Promise<{ bookId: number } & AiRefinementSummary> {
    const book = await findBookOrFail(this.booksRepository, id);
    const baseline =
      (await this.loadReadingSidecar(book.id, 'deterministic')) ??
      (await this.loadReadingSidecar(book.id, 'current'));
    if (!baseline) {
      throw new NotFoundException('Este libro todavía no tiene lectura extraída');
    }

    const result = await refineReadingDocument(baseline);
    if (result.summary.applied) {
      await writeBookDeterministicReadingJson(book.id, baseline).catch(() => undefined);
      await writeBookReadingJson(book.id, result.document).catch(() => undefined);
      if (this.bookStorage.putJson) {
        await this.bookStorage
          .putJson(readingDeterministicJsonKey(book.id), baseline)
          .catch(() => undefined);
        await this.bookStorage
          .putJson(readingJsonKey(book.id), result.document)
          .catch(() => undefined);
      }
    }

    return { bookId: book.id, ...result.summary };
  }

  /** Restores the deterministic `reading.json` baseline for a book. */
  async revertReadingRefinement(id: number): Promise<{ bookId: number; reverted: boolean }> {
    const book = await findBookOrFail(this.booksRepository, id);
    const baseline = await this.loadReadingSidecar(book.id, 'deterministic');
    if (!baseline) {
      throw new NotFoundException('Este libro no tiene una versión determinista guardada');
    }

    await writeBookReadingJson(book.id, baseline).catch(() => undefined);
    if (this.bookStorage.putJson) {
      await this.bookStorage.putJson(readingJsonKey(book.id), baseline).catch(() => undefined);
    }
    return { bookId: book.id, reverted: true };
  }

  /** Returns the AI-detected clutter list (`dropped` + `recommended`) for a book. */
  async readingClutter(id: number) {
    const book = await findBookOrFail(this.booksRepository, id);
    const current = await this.loadReadingSidecar(book.id, 'current');
    if (!current) {
      throw new NotFoundException('Este libro todavía no tiene lectura extraída');
    }
    return {
      bookId: book.id,
      refinedByAi: Boolean(current.refinedByAi),
      clutter: current.aiRefinement?.clutter ?? [],
    };
  }

  /** Drops admin-approved recommended clutter chunks from `reading.json`. */
  async dropReadingClutter(id: number, chunkIds: string[]) {
    const book = await findBookOrFail(this.booksRepository, id);
    const current = await this.loadReadingSidecar(book.id, 'current');
    if (!current) {
      throw new NotFoundException('Este libro todavía no tiene lectura extraída');
    }

    const targets = new Set(chunkIds.map((c) => c.trim()).filter((c) => c.length > 0));
    if (targets.size === 0) {
      return { bookId: book.id, dropped: 0, clutter: current.aiRefinement?.clutter ?? [] };
    }

    const existingDeterministic = await this.loadReadingSidecar(book.id, 'deterministic');
    if (!existingDeterministic) {
      await writeBookDeterministicReadingJson(book.id, current).catch(() => undefined);
      if (this.bookStorage.putJson) {
        await this.bookStorage
          .putJson(readingDeterministicJsonKey(book.id), current)
          .catch(() => undefined);
      }
    }

    const beforeCount = current.chunks.length;
    const nextChunks = current.chunks.filter((chunk) => !targets.has(chunk.id));
    const droppedNow = beforeCount - nextChunks.length;
    const nextClutter = (current.aiRefinement?.clutter ?? []).map((item) =>
      targets.has(item.id) ? { ...item, action: 'dropped' as const } : item,
    );

    const updated: BookReadingDocument = {
      ...current,
      refinedByAi: true,
      aiRefinement: {
        applied: true,
        model: current.aiRefinement?.model,
        reclassified: current.aiRefinement?.reclassified ?? 0,
        merged: current.aiRefinement?.merged ?? 0,
        dropped: (current.aiRefinement?.dropped ?? 0) + droppedNow,
        clutter: nextClutter,
      },
      chunks: nextChunks,
    };

    await writeBookReadingJson(book.id, updated).catch(() => undefined);
    if (this.bookStorage.putJson) {
      await this.bookStorage.putJson(readingJsonKey(book.id), updated).catch(() => undefined);
    }

    return { bookId: book.id, dropped: droppedNow, clutter: nextClutter };
  }

  /**
   * Re-extracts `reading.json` directly from the stored PDF **or EPUB** (S6)
   * using the latest deterministic rules, then runs the LLM structural refiner
   * on top. The format is sniffed from the stored bytes, so a book attached
   * before the EPUB support re-extracts with its own extractor.
   */
  async reextractReading(
    id: number,
    options?: { actor?: FormatAuditRunActor },
  ): Promise<{ bookId: number; totalChunks: number } & AiRefinementSummary> {
    const book = await findBookOrFail(this.booksRepository, id);

    // Books already migrated to IGB1 no longer store a raw PDF/EPUB binary:
    // re-normalize the existing IGB1 reading document in place and persist back.
    const isIgbOnly =
      Boolean(book.filePath?.endsWith('.igb')) ||
      (Boolean(book.igbPath) && (!book.filePath || book.filePath === book.igbPath));
    if (isIgbOnly) {
      const existingIgb = await readBookIgb1(this.bookStorage, book).catch(() => null);
      if (!existingIgb || existingIgb.chunks.length === 0) {
        throw new NotFoundException('Este libro IGB1 no tiene lectura extraída recuperable');
      }
      const beforeSummary = summarizeReadingQuality(existingIgb);
      const normalized = normalizeReadingDocument(existingIgb);
      const refined = await refineReadingDocument(normalized);
      const finalDoc = refined.summary.applied ? refined.document : normalized;

      const persisted = await persistBookIgb1(this.bookStorage, book, finalDoc);
      book.igbPath = persisted.igbPath;
      book.igbSize = persisted.igbSize;
      book.contentTier = persisted.contentTier;
      if (!book.filePath || book.filePath.endsWith('.igb')) {
        book.filePath = persisted.igbPath;
      }
      await this.booksRepository.save(book);
      await writeBookDeterministicReadingJson(book.id, normalized).catch(() => undefined);
      await writeBookReadingJson(book.id, finalDoc).catch(() => undefined);
      if (this.bookStorage.putJson) {
        await this.bookStorage
          .putJson(readingDeterministicJsonKey(book.id), normalized)
          .catch(() => undefined);
        await this.bookStorage.putJson(readingJsonKey(book.id), finalDoc).catch(() => undefined);
      }
      if (this.formatReportsRepository) {
        const synced = await syncBookAuditReports(
          this.formatReportsRepository,
          book.id,
          finalDoc,
        ).catch(() => null);
        if (synced) {
          await this.recordAuditRun(book.id, options?.actor ?? 'normalizer', synced.summary, {
            scoreBefore: beforeSummary.qualityScore,
            defectsBefore: beforeSummary.issueCount,
            notes: 'reextractReading(igb1)',
          });
        }
      }

      return {
        bookId: book.id,
        totalChunks: finalDoc.chunks.length,
        ...refined.summary,
      };
    }

    if (!book.filePath) {
      throw new NotFoundException('Este libro no tiene un archivo guardado');
    }

    const download = await this.bookStorage.resolveDownload(book.filePath);
    const workDir = await mkdtemp(join(tmpdir(), 'ignit-reextract-'));
    const tempFile = join(workDir, `book-${book.id}.pdf`);
    let downloadedEpub: Buffer | null = null;
    try {
      if (download.strategy === 'local') {
        await pipeline(download.stream, createWriteStream(tempFile));
      } else {
        const res = await fetch(download.url);
        if (!res.ok) {
          throw new NotFoundException('No se pudo descargar el archivo guardado');
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (detectBookFormatFromHeader(buf) === 'epub') {
          downloadedEpub = buf;
        } else {
          await writeFile(tempFile, buf);
        }
      }

      const deterministicDoc = downloadedEpub
        ? (await extractReadingFromEpub(book.id, downloadedEpub)).document
        : await this.extractStoredReading(book.id, tempFile);
      const refined = await refineReadingDocument(deterministicDoc);
      const finalDoc = refined.summary.applied ? refined.document : deterministicDoc;

      await writeBookDeterministicReadingJson(book.id, deterministicDoc).catch(() => undefined);
      await writeBookReadingJson(book.id, finalDoc).catch(() => undefined);
      if (this.bookStorage.putJson) {
        await this.bookStorage
          .putJson(readingDeterministicJsonKey(book.id), deterministicDoc)
          .catch(() => undefined);
        await this.bookStorage.putJson(readingJsonKey(book.id), finalDoc).catch(() => undefined);
      }
      if (this.formatReportsRepository) {
        const synced = await syncBookAuditReports(
          this.formatReportsRepository,
          book.id,
          finalDoc,
        ).catch(() => null);
        if (synced) {
          await this.recordAuditRun(book.id, options?.actor ?? 'normalizer', synced.summary, {
            notes: 'reextractReading(source)',
          });
        }
      }

      return {
        bookId: book.id,
        totalChunks: finalDoc.chunks.length,
        ...refined.summary,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Returns a paginated/filtered slice of `reading.json` chunks for manual editing. */
  async getReadingChunks(
    id: number,
    query: { page?: number; q?: string; offset?: number; limit?: number } = {},
  ) {
    const book = await findBookOrFail(this.booksRepository, id);
    const fromIgb = await readBookIgb1(this.bookStorage, book).catch(() => null);
    const current = fromIgb ?? (await this.loadReadingSidecar(book.id, 'current'));
    if (!current) {
      throw new NotFoundException('Este libro todavía no tiene lectura extraída');
    }

    const search = query.q?.trim().toLowerCase() ?? '';
    const pageFilter = typeof query.page === 'number' && Number.isFinite(query.page) ? query.page : null;
    const filtered = current.chunks.filter((chunk) => {
      if (pageFilter !== null && chunk.page !== pageFilter) return false;
      if (search && !chunk.text.toLowerCase().includes(search)) return false;
      return true;
    });

    const offset = Math.max(0, Math.floor(query.offset ?? 0));
    const limit = Math.min(150, Math.max(1, Math.floor(query.limit ?? 60)));
    const chunks = filtered.slice(offset, offset + limit).map((chunk) => ({
      id: chunk.id,
      page: chunk.page,
      type: chunk.type,
      level: chunk.level,
      align: chunk.align,
      text: chunk.text,
    }));

    return {
      bookId: book.id,
      refinedByAi: Boolean(current.refinedByAi),
      totalChunks: current.chunks.length,
      filteredTotal: filtered.length,
      chunks,
    };
  }

  /** Applies manual admin structural patches (`reclassify`, `drop`, `merge`, `set_diagram`) to reading storage. */
  async patchReadingChunks(
    id: number,
    rawPatches: unknown,
    options?: { actor?: FormatAuditRunActor; enforceSafetyLimits?: boolean },
  ) {
    const book = await findBookOrFail(this.booksRepository, id);
    const fromIgb = await readBookIgb1(this.bookStorage, book).catch(() => null);
    const current = fromIgb ?? (await this.loadReadingSidecar(book.id, 'current'));
    if (!current) {
      throw new NotFoundException('Este libro todavía no tiene lectura extraída');
    }

    const patches = validateRefinerPatches(rawPatches);
    if (patches.length === 0) {
      return {
        bookId: book.id,
        applied: false,
        reclassified: 0,
        merged: 0,
        dropped: 0,
        totalChunks: current.chunks.length,
      };
    }

    const existingDeterministic = await this.loadReadingSidecar(book.id, 'deterministic');
    if (!existingDeterministic) {
      await writeBookDeterministicReadingJson(book.id, current).catch(() => undefined);
      if (this.bookStorage.putJson) {
        await this.bookStorage
          .putJson(readingDeterministicJsonKey(book.id), current)
          .catch(() => undefined);
      }
    }

    const beforeSummary = summarizeReadingQuality(current);
    const result = applyRefinementPatches(current, patches, 'manual-admin', {
      enforceSafetyLimits: options?.enforceSafetyLimits ?? false,
    });

    if (result.summary.applied) {
      const afterSummary = summarizeReadingQuality(result.document);
      if (afterSummary.qualityScore < beforeSummary.qualityScore) {
        throw new BadRequestException(
          `Parche rechazado por degradar qualityScore (${beforeSummary.qualityScore} -> ${afterSummary.qualityScore}).`,
        );
      }
      if (fromIgb && typeof this.bookStorage.putBuffer === 'function') {
        const persisted = await persistBookIgb1(this.bookStorage, book, result.document);
        book.igbPath = persisted.igbPath;
        book.igbSize = persisted.igbSize;
        book.contentTier = persisted.contentTier;
        if (!book.filePath || book.filePath.endsWith('.igb')) {
          book.filePath = persisted.igbPath;
        }
        await this.booksRepository.save(book);
      }
      await writeBookReadingJson(book.id, result.document).catch(() => undefined);
      if (this.bookStorage.putJson) {
        await this.bookStorage
          .putJson(readingJsonKey(book.id), result.document)
          .catch(() => undefined);
      }
      if (this.formatReportsRepository) {
        await syncBookAuditReports(this.formatReportsRepository, book.id, result.document).catch(
          () => undefined,
        );
      }
      await this.recordAuditRun(book.id, options?.actor ?? 'mcp-auto-triage', afterSummary, {
        scoreBefore: beforeSummary.qualityScore,
        defectsBefore: beforeSummary.issueCount,
        notes: `patch:${patches.map((p) => p.op).join(',')}`,
      });
    }

    return {
      bookId: book.id,
      totalChunks: result.document.chunks.length,
      ...result.summary,
    };
  }

  /** Dispatches one on-disk temp file to the extractor of its actual format. */
  private async extractStoredReading(
    bookId: number,
    filePath: string,
  ): Promise<BookReadingDocument> {
    if ((await detectBookFormat(filePath)) === 'epub') {
      return (await extractReadingFromEpub(bookId, await readFile(filePath))).document;
    }
    return extractReadingFromPdf(bookId, filePath);
  }

  private async loadReadingSidecar(
    bookId: number,
    kind: 'deterministic' | 'current',
  ): Promise<BookReadingDocument | null> {
    const local =
      kind === 'deterministic'
        ? await readBookDeterministicReadingJson(bookId)
        : await readBookReadingJson(bookId);
    if (local) return local;

    if (this.bookStorage.getJson) {
      const key =
        kind === 'deterministic'
          ? readingDeterministicJsonKey(bookId)
          : readingJsonKey(bookId);
      return await this.bookStorage.getJson<BookReadingDocument>(key).catch(() => null);
    }
    return null;
  }

  private requireFormatReportsRepository(): Repository<BookFormatReport> {
    if (!this.formatReportsRepository) {
      throw new Error('BookFormatReport repository is not configured');
    }
    return this.formatReportsRepository;
  }

  async listFormatReports(
    query: AdminFormatReportsQueryDto,
  ): Promise<PagedResult<AdminFormatReportView>> {
    const repo = this.requireFormatReportsRepository();
    const where: FindOptionsWhere<BookFormatReport> = {};
    const statusFilter = query.status ?? 'open';
    if (statusFilter !== 'all') {
      where.status = statusFilter;
    }
    if (query.reason) {
      where.reason = query.reason;
    }
    if (query.bookId !== undefined) {
      where.bookId = query.bookId;
    }

    const page = await paginate(repo, query, {
      where,
      order: { updatedAt: 'DESC', id: 'DESC' },
      relations: { book: true },
    });

    return {
      ...page,
      items: page.items.map(presentAdminFormatReport),
    };
  }

  async updateFormatReport(
    id: number,
    dto: UpdateFormatReportDto,
    adminUserId: string,
  ): Promise<AdminFormatReportView> {
    const repo = this.requireFormatReportsRepository();
    const report = await repo.findOne({
      where: { id },
      relations: { book: true },
    });
    if (!report) {
      throw new NotFoundException(`Reporte ${id} no encontrado`);
    }

    report.status = dto.status;
    if (dto.resolutionNote !== undefined) {
      const trimmed = dto.resolutionNote.trim();
      report.resolutionNote =
        trimmed.length > 0
          ? trimmed.slice(0, FORMAT_REPORT_RESOLUTION_NOTE_MAX_LENGTH)
          : null;
    }

    if (dto.status === 'fixed' || dto.status === 'wontfix') {
      report.resolvedAt = new Date();
      report.resolvedBy = adminUserId;
    } else {
      report.resolvedAt = null;
      report.resolvedBy = null;
    }

    const saved = await repo.save(report);
    return presentAdminFormatReport(saved);
  }

  async getFormatReportScreenshot(
    id: number,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const repo = this.requireFormatReportsRepository();
    const report = await repo.findOne({ where: { id } });
    if (!report || !report.screenshotKey || typeof this.bookStorage.getBuffer !== 'function') {
      throw new NotFoundException('Captura no encontrada');
    }
    const buffer = await this.bookStorage.getBuffer(report.screenshotKey);
    if (!buffer) {
      throw new NotFoundException('Captura no encontrada');
    }
    return {
      buffer,
      mimeType: report.screenshotMime || 'image/png',
    };
  }

  /**
   * Runs the deterministic `auditReadingDocument` checks across one book or a
   * batch of published books, upserting deduplicated `open` reports into
   * `book_format_reports` without inflating `reportCount` on repeated audits.
   */
  async auditFormatReports(dto: AuditFormatReportsDto): Promise<{
    auditedBooks: number;
    issuesFound: number;
    reportsCreated: number;
    reportsUpdated: number;
    reportsAutoClosed: number;
  }> {
    const repo = this.requireFormatReportsRepository();
    const books =
      dto.bookId !== undefined
        ? [await findBookOrFail(this.booksRepository, dto.bookId)]
        : await this.booksRepository.find({
            ...(dto.includePending ? {} : { where: { published: true, reviewStatus: 'approved' } }),
            order: { id: 'DESC' },
            take: Math.min(Math.max(dto.limit ?? 20, 1), 50),
          });

    let auditedBooks = 0;
    let issuesFound = 0;
    let reportsCreated = 0;
    let reportsUpdated = 0;
    let reportsAutoClosed = 0;

    for (const book of books) {
      const fromIgb = await readBookIgb1(this.bookStorage, book).catch(() => null);
      const doc = fromIgb ?? (await this.loadReadingSidecar(book.id, 'current'));
      if (!doc) continue;

      auditedBooks += 1;
      const synced = await syncBookAuditReports(repo, book.id, doc);
      await this.recordAuditRun(book.id, 'admin', synced.summary, {
        notes: 'auditFormatReports',
      });
      issuesFound += synced.summary.issueCount;
      reportsCreated += synced.reportsCreated;
      reportsUpdated += synced.reportsUpdated;
      reportsAutoClosed += synced.reportsAutoClosed;
    }

    return { auditedBooks, issuesFound, reportsCreated, reportsUpdated, reportsAutoClosed };
  }

  async recordCanaryScan(dto: RecordCanaryScanDto) {
    const book = await findBookOrFail(this.booksRepository, dto.bookId);
    const repo = this.auditRunsRepository;
    const latest = repo
      ? await repo.findOne({ where: { bookId: book.id }, order: { id: 'DESC' } })
      : null;
    const scoreBefore = latest?.scoreAfter ?? 100;
    const penalty = dto.defectsFound * 2;
    const scoreAfter = Number(Math.max(0, scoreBefore - penalty).toFixed(1));

    if (!repo) {
      return {
        bookId: book.id,
        sampledPages: dto.sampledPages,
        defectsFound: dto.defectsFound,
        scoreAfter,
      };
    }

    const row = repo.create({
      bookId: book.id,
      actor: 'canary',
      auditVersion: AUDIT_RULESET_VERSION,
      scoreBefore,
      scoreAfter,
      defectsBefore: latest?.defectsAfter ?? 0,
      defectsAfter: (latest?.defectsAfter ?? 0) + dto.defectsFound,
      outlierCount: latest?.outlierCount ?? 0,
      byRuleJson: null,
      canarySampledPages: dto.sampledPages,
      canaryDefectsFound: dto.defectsFound,
      notes: dto.notes?.trim() || null,
    });
    const saved = await repo.save(row);
    return saved;
  }

  async getQualityTelemetry() {
    const reportsRepo = this.requireFormatReportsRepository();
    const openReports = await reportsRepo.find({
      where: { status: 'open' },
      order: { reportCount: 'DESC', createdAt: 'DESC' },
      take: 250,
    });

    const userReportsWithScreenshots = openReports
      .filter((r) => Boolean(r.screenshotKey))
      .slice(0, 15)
      .map((r) => ({
        id: r.id,
        bookId: r.bookId,
        page: r.page,
        reason: r.reason,
        description: r.description,
      }));

    const clusterMap = new Map<string, { reason: string; rule: string; openCount: number; books: Set<number> }>();
    for (const r of openReports) {
      let rule = r.reason;
      if (r.metadata) {
        try {
          const parsed = JSON.parse(r.metadata) as { rule?: unknown };
          if (typeof parsed.rule === 'string') rule = parsed.rule;
        } catch {
          // ignore malformed metadata
        }
      }
      const key = `${r.reason}::${rule}`;
      const entry = clusterMap.get(key) ?? {
        reason: r.reason,
        rule,
        openCount: 0,
        books: new Set<number>(),
      };
      entry.openCount += 1;
      entry.books.add(r.bookId);
      clusterMap.set(key, entry);
    }

    const patternClusters = [...clusterMap.values()]
      .map((c) => ({
        reason: c.reason,
        rule: c.rule,
        openCount: c.openCount,
        bookCount: c.books.size,
      }))
      .sort((a, b) => b.bookCount - a.bookCount || b.openCount - a.openCount);

    const allBooks = await this.booksRepository.find({
      select: { id: true, title: true, reviewStatus: true, published: true },
      order: { id: 'DESC' },
      take: 200,
    });
    const titleById = new Map(allBooks.map((b) => [b.id, b.title]));

    const runs = this.auditRunsRepository
      ? await this.auditRunsRepository.find({ order: { id: 'DESC' }, take: 300 })
      : [];

    const latestByBook = new Map<number, FormatAuditRun>();
    let canaryTotalSampled = 0;
    let canaryTotalDefects = 0;
    for (const run of runs) {
      if (!latestByBook.has(run.bookId)) {
        latestByBook.set(run.bookId, run);
      }
      if (run.actor === 'canary') {
        canaryTotalSampled += run.canarySampledPages;
        canaryTotalDefects += run.canaryDefectsFound;
      }
    }

    const latestValues = [...latestByBook.values()];
    const totalBooksWithRuns = latestValues.length;
    const meanQualityScore =
      totalBooksWithRuns === 0
        ? null
        : Number(
            (
              latestValues.reduce((sum, r) => sum + r.scoreAfter, 0) / totalBooksWithRuns
            ).toFixed(1),
          );
    const booksAbove98Pct =
      totalBooksWithRuns === 0
        ? 0
        : Number(
            (
              (latestValues.filter((r) => r.scoreAfter >= 98).length / totalBooksWithRuns) *
              100
            ).toFixed(1),
          );
    const catalogLatestVersionPct =
      allBooks.length === 0
        ? 0
        : Number(
            (
              (allBooks.filter(
                (b) => latestByBook.get(b.id)?.auditVersion === AUDIT_RULESET_VERSION,
              ).length /
                allBooks.length) *
              100
            ).toFixed(1),
          );
    const canaryHitRate =
      canaryTotalSampled === 0
        ? null
        : Number(((canaryTotalDefects / canaryTotalSampled) * 100).toFixed(1));

    const lowestScoreBooks = [...latestValues]
      .sort((a, b) => a.scoreAfter - b.scoreAfter || b.defectsAfter - a.defectsAfter)
      .slice(0, 10)
      .map((r) => ({
        bookId: r.bookId,
        bookTitle: titleById.get(r.bookId) ?? null,
        qualityScore: r.scoreAfter,
        defectsAfter: r.defectsAfter,
        outlierCount: r.outlierCount,
        auditVersion: r.auditVersion,
      }));

    const staleOrUnauditedBooks = allBooks
      .filter((b) => latestByBook.get(b.id)?.auditVersion !== AUDIT_RULESET_VERSION)
      .slice(0, 15)
      .map((b) => ({
        bookId: b.id,
        bookTitle: b.title,
        currentAuditVersion: latestByBook.get(b.id)?.auditVersion ?? null,
      }));

    const recentRuns = runs.slice(0, 15).map((r) => ({
      id: r.id,
      bookId: r.bookId,
      bookTitle: titleById.get(r.bookId) ?? null,
      actor: r.actor,
      auditVersion: r.auditVersion,
      scoreBefore: r.scoreBefore,
      scoreAfter: r.scoreAfter,
      delta: r.scoreBefore !== null ? Number((r.scoreAfter - r.scoreBefore).toFixed(1)) : 0,
      defectsBefore: r.defectsBefore,
      defectsAfter: r.defectsAfter,
      notes: r.notes,
      createdAt: r.createdAt,
    }));

    return {
      latestAuditVersion: AUDIT_RULESET_VERSION,
      kpis: {
        totalBooksWithRuns,
        totalRuns: runs.length,
        meanQualityScore,
        booksAbove98Pct,
        catalogLatestVersionPct,
        canaryHitRate,
        canaryTotalSampled,
        canaryTotalDefects,
      },
      priorityQueue: {
        userReportsWithScreenshots,
        lowestScoreBooks,
        staleOrUnauditedBooks,
      },
      patternClusters,
      recentRuns,
    };
  }

  private async recordAuditRun(
    bookId: number,
    actor: FormatAuditRunActor,
    summary: ReadingQualitySummary,
    extra: { scoreBefore?: number | null; defectsBefore?: number | null; notes?: string } = {},
  ): Promise<void> {
    if (!this.auditRunsRepository) return;
    try {
      const prev =
        extra.scoreBefore === undefined
          ? await this.auditRunsRepository.findOne({
              where: { bookId },
              order: { id: 'DESC' },
            })
          : null;
      const row = this.auditRunsRepository.create({
        bookId,
        actor,
        auditVersion: summary.auditVersion,
        scoreBefore: extra.scoreBefore !== undefined ? extra.scoreBefore : (prev?.scoreAfter ?? null),
        scoreAfter: summary.qualityScore,
        defectsBefore:
          extra.defectsBefore !== undefined ? extra.defectsBefore : (prev?.defectsAfter ?? null),
        defectsAfter: summary.issueCount,
        outlierCount: summary.outliers.length,
        byRuleJson: JSON.stringify(summary.byRuleId),
        canarySampledPages: 0,
        canaryDefectsFound: 0,
        notes: extra.notes ?? null,
      });
      await this.auditRunsRepository.save(row);
    } catch {
      // Never block triage/audit operations if ledger persistence fails
    }
  }

  /**
   * Re-extracts a book with the latest deterministic rules, re-audits the
   * output, and automatically marks any resolved `open` / `in_progress`
   * reports for that book as `fixed`.
   */
  async reextractAndResolveBook(
    bookId: number,
    adminUserId: string,
  ): Promise<{
    bookId: number;
    totalChunks: number;
    resolvedReports: number;
    remainingIssues: number;
  }> {
    const book = await findBookOrFail(this.booksRepository, bookId);
    const summary = await this.reextractReading(bookId);
    const fromIgb = await readBookIgb1(this.bookStorage, book).catch(() => null);
    const updatedDoc = fromIgb ?? (await this.loadReadingSidecar(bookId, 'current'));
    const remaining = updatedDoc ? auditReadingDocument(updatedDoc) : [];
    const remainingReasons = new Set(remaining.map((issue) => issue.reason));

    if (summary.totalChunks === 0 || !updatedDoc || updatedDoc.chunks.length === 0) {
      return {
        bookId,
        totalChunks: summary.totalChunks,
        resolvedReports: 0,
        remainingIssues: remaining.length,
      };
    }

    const repo = this.requireFormatReportsRepository();
    const activeReports = await repo.find({
      where: {
        bookId,
        status: In(['open', 'in_progress']),
      },
    });

    let resolvedReports = 0;
    const now = new Date();
    for (const report of activeReports) {
      if (!remainingReasons.has(report.reason as never)) {
        report.status = 'fixed';
        report.resolvedAt = now;
        report.resolvedBy = adminUserId;
        report.resolutionNote = `Resuelto tras re-extracción determinista v${READING_EXTRACTOR_VERSION}`;
        await repo.save(report);
        resolvedReports += 1;
      }
    }

    return {
      bookId,
      totalChunks: summary.totalChunks,
      resolvedReports,
      remainingIssues: remaining.length,
    };
  }
}

function presentAdminFormatReport(report: BookFormatReport): AdminFormatReportView {
  let parsedMeta: Record<string, unknown> | null = null;
  if (report.metadata) {
    try {
      const parsed = JSON.parse(report.metadata);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedMeta = parsed as Record<string, unknown>;
      }
    } catch {
      parsedMeta = null;
    }
  }
  return {
    id: report.id,
    bookId: report.bookId,
    bookTitle: report.book?.title ?? null,
    bookAuthor: report.book?.author ?? null,
    userId: report.userId,
    chunkId: report.chunkId,
    page: report.page,
    reason: report.reason,
    excerpt: report.excerpt ?? null,
    description: report.description ?? null,
    hasScreenshot: Boolean(report.screenshotKey),
    metadata: parsedMeta,
    status: report.status ?? 'open',
    reportCount: report.reportCount ?? 1,
    resolvedAt: report.resolvedAt ?? null,
    resolvedBy: report.resolvedBy ?? null,
    resolutionNote: report.resolutionNote ?? null,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt ?? report.createdAt,
  };
}
