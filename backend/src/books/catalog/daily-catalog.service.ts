import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Like } from 'typeorm';
import type { Repository } from 'typeorm';
import { BookKind } from '../../common/enums/book-kind.enum.js';
import { ReadingStatus } from '../../common/enums/reading-status.enum.js';
import { User } from '../../users/entities/user.entity.js';
import { Book } from '../entities/book.entity.js';
import { persistBookIgb1 } from '../igb/igb1.storage.js';
import { inspectEpubBuffer } from '../pdf-firewall/epub-firewall.service.js';
import { auditReadingDocument } from '../reading/reading.audit.js';
import { extractReadingFromEpub } from '../reading/reading.epub.js';
import { BOOK_STORAGE, type BookStorage } from '../storage/book-storage.js';
import {
  fetchGutendexCandidates,
  normalizeBookKey,
  type CatalogCandidate,
} from './daily-catalog.sources.js';

const MAX_EPUB_BYTES = 25 * 1024 * 1024;
const MIN_CHUNKS_FOR_PUBLIC_INGEST = 10;
const DAILY_INGEST_NOTE_PREFIX = 'Ingesta automática diaria (';

export interface DailyIngestHistoryBook {
  id: number;
  title: string;
  author: string;
  published: boolean;
  reviewedAt: string;
}

export interface DailyIngestHistoryDay {
  /** Local-date string of the ingestion day, e.g. `2026-12-01`. */
  day: string;
  books: DailyIngestHistoryBook[];
}

export interface DailyIngestHistory {
  days: DailyIngestHistoryDay[];
  total: number;
}

export interface DailyIngestBookSummary {
  id: number;
  title: string;
  author: string;
  kind: BookKind;
  chunks: number;
  externalId: string;
}

export interface DailyIngestResult {
  requested: number;
  ingestedCount: number;
  skippedCount: number;
  failedCount: number;
  books: DailyIngestBookSummary[];
}

@Injectable()
export class DailyCatalogService {
  private readonly logger = new Logger(DailyCatalogService.name);

  constructor(
    @InjectRepository(Book)
    private readonly booksRepository: Repository<Book>,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @Inject(BOOK_STORAGE)
    private readonly bookStorage: BookStorage,
  ) {}

  private async resolveCuratorUserId(): Promise<string> {
    const envId = process.env.CATALOG_CURATOR_USER_ID?.trim();
    if (envId) {
      const explicit = await this.usersRepository.findOne({ where: { id: envId } });
      if (explicit) return explicit.id;
    }

    const admin = await this.usersRepository.findOne({
      where: { role: 'admin' },
      order: { id: 'ASC' },
    });
    if (admin) return admin.id;

    const anyUser = await this.usersRepository.findOne({
      where: {},
      order: { id: 'ASC' },
    });
    if (anyUser) return anyUser.id;

    throw new ServiceUnavailableException(
      'No hay ningún usuario registrado en la base para asignar los libros curados',
    );
  }

  async ingestDailyBooks(options: {
    count?: number;
    languages?: string[];
    candidatesOverride?: CatalogCandidate[];
    fetchImpl?: typeof fetch;
  } = {}): Promise<DailyIngestResult> {
    const requested = Math.min(Math.max(Math.trunc(options.count ?? 5), 1), 20);
    const fetchFn = options.fetchImpl ?? globalThis.fetch;
    const curatorId = await this.resolveCuratorUserId();

    const existingBooks = await this.booksRepository.find({
      select: { id: true, title: true, author: true, fileHash: true },
    });
    const knownKeys = new Set(
      existingBooks.map((b) => normalizeBookKey(b.title, b.author)),
    );
    const knownHashes = new Set(
      existingBooks.map((b) => b.fileHash).filter((h): h is string => Boolean(h)),
    );

    const candidates =
      options.candidatesOverride ??
      (await fetchGutendexCandidates({
        languages: options.languages,
        fetchImpl: fetchFn,
      }));

    const books: DailyIngestBookSummary[] = [];
    let skippedCount = 0;
    let failedCount = 0;
    const maxAttempts = requested * 4;
    let attempts = 0;

    for (const candidate of candidates) {
      if (books.length >= requested || attempts >= maxAttempts) break;

      const key = normalizeBookKey(candidate.title, candidate.author);
      if (knownKeys.has(key)) {
        skippedCount += 1;
        continue;
      }

      attempts += 1;
      try {
        const res = await fetchFn(candidate.epubUrl, {
          signal: AbortSignal.timeout(25_000),
        });
        if (!res.ok) {
          failedCount += 1;
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0 || buf.length > MAX_EPUB_BYTES) {
          failedCount += 1;
          continue;
        }

        const fileHash = createHash('sha256').update(buf).digest('hex');
        if (knownHashes.has(fileHash)) {
          skippedCount += 1;
          continue;
        }

        const firewall = await inspectEpubBuffer(buf);
        if (!firewall.safe) {
          this.logger.warn(`EPUB firewall rejected ${candidate.externalId}: ${firewall.violations.join(',')}`);
          failedCount += 1;
          continue;
        }

        const { document: readingDoc, metadata } = await extractReadingFromEpub(0, buf);
        if (readingDoc.ocrPending || readingDoc.chunks.length < MIN_CHUNKS_FOR_PUBLIC_INGEST) {
          skippedCount += 1;
          continue;
        }

        const auditIssues = auditReadingDocument(readingDoc);
        const hasSevereNoise = auditIssues.some(
          (i) =>
            i.rule === 'empty_document' ||
            i.rule === 'replacement_or_pua_chars' ||
            i.rule === 'mojibake_sequence',
        );
        if (hasSevereNoise) {
          skippedCount += 1;
          continue;
        }

        const row = this.booksRepository.create({
          title: candidate.title,
          author: candidate.author,
          description: metadata?.description?.trim().slice(0, 800) || candidate.description,
          status: ReadingStatus.QUEUED,
          kind: candidate.kind,
          published: true,
          reviewStatus: 'approved',
          reviewNote: `Ingesta automática diaria (${candidate.externalId})`,
          reviewedBy: curatorId,
          reviewedAt: new Date(),
          contentTier: 'public_open',
          license: candidate.license,
          publisher: metadata?.publisher?.trim() || candidate.publisher,
          coverUrl: candidate.coverUrl,
          fileHash,
          fileSize: String(buf.length),
          mimeType: 'application/epub+zip',
          filePages: readingDoc.pdfPages,
          ownerId: curatorId,
        });

        const saved = await this.booksRepository.save(row);
        const docWithId = { ...readingDoc, bookId: String(saved.id) };
        const persisted = await persistBookIgb1(this.bookStorage, saved, docWithId);

        saved.contentTier = persisted.contentTier;
        saved.contentHash = persisted.contentHash;
        saved.igbPath = persisted.igbPath;
        saved.igbSize = persisted.igbSize;
        await this.booksRepository.save(saved);

        knownKeys.add(key);
        knownHashes.add(fileHash);
        books.push({
          id: saved.id,
          title: saved.title,
          author: saved.author,
          kind: saved.kind,
          chunks: docWithId.chunks.length,
          externalId: candidate.externalId,
        });
      } catch (err) {
        this.logger.warn(
          `Daily ingest failed for ${candidate.externalId}: ${err instanceof Error ? err.message : String(err)}`,
        );
        failedCount += 1;
      }
    }

    return {
      requested,
      ingestedCount: books.length,
      skippedCount,
      failedCount,
      books,
    };
  }

  /**
   * Recent automated ingestions, newest day first.
   *
   * Auto-ingested books self-identify by their `reviewNote` prefix, so no
   * extra persistence is needed; books later unpublished/retired from the
   * public catalog keep their `published` flag so the admin can see retirals.
   */
  async ingestHistory(days = 14): Promise<DailyIngestHistory> {
    const windowDays = Math.min(Math.max(Math.trunc(days), 1), 90);
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

    const rows = await this.booksRepository.find({
      select: {
        id: true,
        title: true,
        author: true,
        published: true,
        reviewNote: true,
        reviewedAt: true,
      },
      where: { reviewNote: Like(`${DAILY_INGEST_NOTE_PREFIX}%`) },
      order: { reviewedAt: 'DESC' },
      take: 400,
    });

    const daysMap = new Map<string, DailyIngestHistoryBook[]>();
    for (const row of rows) {
      const reviewedAt = row.reviewedAt ?? new Date(0);
      if (reviewedAt < since) continue;
      const day = reviewedAt.toISOString().slice(0, 10);
      const bucket = daysMap.get(day) ?? [];
      bucket.push({
        id: row.id,
        title: row.title,
        author: row.author,
        published: row.published,
        reviewedAt: reviewedAt.toISOString(),
      });
      daysMap.set(day, bucket);
    }

    const grouped: DailyIngestHistoryDay[] = [...daysMap.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, dayBooks]) => ({ day, books: dayBooks }));

    return { days: grouped, total: rows.filter((r) => (r.reviewedAt ?? new Date(0)) >= since).length };
  }
}
