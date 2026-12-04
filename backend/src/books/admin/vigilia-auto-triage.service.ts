import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository } from 'typeorm';
import { llmEndpoint, llmFallbackEndpoint } from '../ai/ai-analysis.config.js';
import { parseRefinerPatches } from '../ai/ai-refiner.parser.js';
import { requestChatCompletionJson } from '../ai/llm-client.js';
import { Book } from '../entities/book.entity.js';
import { FormatAuditRun } from '../entities/format-audit-run.entity.js';
import { BookFormatReport } from '../entities/format-report.entity.js';
import { readBookIgb1 } from '../igb/igb1.storage.js';
import { readingJsonKey } from '../lib/book-sidecar-keys.js';
import {
  AUDIT_RULESET_VERSION,
  summarizeReadingQuality,
  type ReadingQualitySummary,
} from '../reading/reading.audit.js';
import { syncBookAuditReports } from '../reading/reading.audit-sync.js';
import { readBookReadingJson } from '../reading/reading.state.js';
import {
  READING_EXTRACTOR_VERSION,
  type BookReadingDocument,
  type ReadingChunk,
} from '../reading/reading.types.js';
import { BOOK_STORAGE, type BookStorage } from '../storage/book-storage.js';
import { BooksAdminService } from './books-admin.service.js';

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MIN_INTERVAL_MS = 60_000;
const AUTO_REPAIR_LLM_TIMEOUT_MS = 20_000;
const REPORT_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

const ALLOWED_AUTONOMOUS_OPS = new Set([
  'set_diagram',
  'set_table',
  'repair_text',
  'merge',
  'reclassify',
]);

const TARGET_REPAIR_RULES = new Set([
  'flattened_table',
  'missing_diagram',
  'detached_subscripts',
  'broken_layout',
]);

export interface RunAutoTriageOptions {
  force?: boolean;
  maxAuditBooks?: number;
  maxReextracts?: number;
  maxRepairs?: number;
  maxLlmCalls?: number;
  maxCanaryBooks?: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export interface VigiliaActionableCluster {
  rule: string;
  reason: string;
  openCount: number;
  bookCount: number;
  sampleBooks: Array<{
    bookId: number;
    title: string;
    page: number;
    excerpt: string | null;
  }>;
}

export interface VigiliaActionableUserReport {
  reportId: number;
  bookId: number;
  bookTitle: string;
  page: number;
  chunkId: string;
  reason: string;
  description: string | null;
  excerpt: string | null;
  hasScreenshot: boolean;
  reportCount: number;
}

export interface VigiliaActionableIssues {
  systemicClusters: VigiliaActionableCluster[];
  userReports: VigiliaActionableUserReport[];
}

export interface VigiliaAutoTriageResult {
  skipped: boolean;
  reason?: 'disabled_by_flag' | 'already_running' | 'cooldown';
  auditVersion: string;
  extractorVersion: number;
  auditedBooks: number;
  reextractedBooks: number;
  reportsCreated: number;
  reportsUpdated: number;
  reportsAutoClosed: number;
  repairsAttempted: number;
  repairsApplied: number;
  repairsRejected: number;
  canaryBooksScanned: number;
  canaryPagesSampled: number;
  canaryDefectsFound: number;
  llmCallsUsed: number;
  durationMs: number;
  actionableIssues: VigiliaActionableIssues;
}

function parseIntEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function extractReportRule(report: BookFormatReport): string | null {
  if (!report.metadata) return null;
  try {
    const parsed = JSON.parse(report.metadata) as { rule?: unknown };
    return typeof parsed?.rule === 'string' ? parsed.rule : null;
  } catch {
    return null;
  }
}

function isAutoAuditReport(report: BookFormatReport): boolean {
  return report.userId === 'system:audit';
}

function truncateOptionalText(value: string | null | undefined, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function isTargetRepairReport(report: BookFormatReport): boolean {
  if (TARGET_REPAIR_RULES.has(report.reason)) return true;
  const rule = extractReportRule(report);
  return rule !== null && TARGET_REPAIR_RULES.has(rule);
}

function selectWindowChunks(
  doc: BookReadingDocument,
  report: BookFormatReport,
  maxChunks = 20,
): ReadingChunk[] {
  const pageChunks =
    report.page !== null && report.page !== undefined
      ? doc.chunks.filter((c) => c.page === report.page)
      : [];
  if (pageChunks.length > 0 && pageChunks.length <= maxChunks) {
    return pageChunks;
  }
  if (report.chunkId) {
    const idx = doc.chunks.findIndex((c) => c.id === report.chunkId);
    if (idx >= 0) {
      const start = Math.max(0, idx - 6);
      return doc.chunks.slice(start, start + maxChunks);
    }
  }
  return (pageChunks.length > 0 ? pageChunks : doc.chunks).slice(0, maxChunks);
}

function buildRepairMessages(
  book: Book,
  report: BookFormatReport,
  rule: string | null,
  chunks: ReadingChunk[],
) {
  const compactChunks = chunks.map((c) => ({
    id: c.id,
    page: c.page,
    type: c.type,
    text: c.text.slice(0, 500),
  }));
  return [
    {
      role: 'system' as const,
      content: [
        'You are the autonomous Vigilia reader format repair worker.',
        'Return JSON ONLY: { "patches": [ ... ] }.',
        'Allowed ops: "set_diagram", "set_table", "repair_text", "merge", "drop", "reclassify".',
        'For "repair_text": preserve all factual tokens and numbers; only fix detached subscripts/superscripts or broken spacing.',
        'For "set_table": provide { op: "set_table", id, rows: string[][] }.',
        'For "set_diagram": provide { op: "set_diagram", id, diagram: { kind: "sequence"|"flow", ... } }.',
        'If no safe deterministic repair applies, return { "patches": [] }.',
      ].join(' '),
    },
    {
      role: 'user' as const,
      content: JSON.stringify({
        bookId: book.id,
        title: book.title,
        report: {
          reason: report.reason,
          rule,
          page: report.page,
          chunkId: report.chunkId,
          excerpt: report.excerpt,
        },
        chunks: compactChunks,
      }),
    },
  ];
}

function pickCanarySamplePages(
  doc: BookReadingDocument,
  summary: ReadingQualitySummary,
  maxPages = 5,
): number[] {
  const pages: number[] = [];
  const seen = new Set<number>();

  for (const outlier of summary.outliers) {
    if (!seen.has(outlier.page)) {
      seen.add(outlier.page);
      pages.push(outlier.page);
      if (pages.length >= 3) break;
    }
  }

  const allPages = Array.from(new Set(doc.chunks.map((c) => c.page))).sort((a, b) => a - b);
  if (allPages.length > 0) {
    const mid = allPages[Math.floor(allPages.length / 2)];
    const tail = allPages[Math.max(0, allPages.length - 2)];
    for (const p of [mid, tail]) {
      if (p !== undefined && !seen.has(p) && pages.length < maxPages) {
        seen.add(p);
        pages.push(p);
      }
    }
  }

  return pages.slice(0, maxPages);
}

/**
 * Native backend cron service for continuous Vigilia reader self-healing:
 * 1. Sweeps 100% of the catalog (including unread & pending books) against `AUDIT_RULESET_VERSION`.
 * 2. Re-normalizes books behind `READING_EXTRACTOR_VERSION`.
 * 3. Runs a bounded LLM auto-repair worker on `open` format reports with anti-regression guardrails.
 * 4. Executes Canary Deep-Scan sampling on 100%-scored books to track `canaryHitRate`.
 */
@Injectable()
export class VigiliaAutoTriageService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VigiliaAutoTriageService.name);
  private isRunning = false;
  private lastRunFinishedAt: number | null = null;
  private intervalHandle: NodeJS.Timeout | null = null;
  private readonly recentRepairAttempts = new Map<number, number>();

  constructor(
    @InjectRepository(Book)
    private readonly booksRepository: Repository<Book>,
    @Inject(BOOK_STORAGE)
    private readonly bookStorage: BookStorage,
    private readonly booksAdminService: BooksAdminService,
    @Optional()
    @InjectRepository(BookFormatReport)
    private readonly formatReportsRepository?: Repository<BookFormatReport>,
    @Optional()
    @InjectRepository(FormatAuditRun)
    private readonly auditRunsRepository?: Repository<FormatAuditRun>,
  ) {}

  onModuleInit(): void {
    const env = process.env;
    if (env.VIGILIA_AUTO_TRIAGE_CRON_ENABLED?.toLowerCase() !== 'true') {
      return;
    }
    const intervalMs = Math.max(
      MIN_INTERVAL_MS,
      parseIntEnv(
        env,
        'VIGILIA_AUTO_TRIAGE_INTERVAL_MS',
        DEFAULT_INTERVAL_MS,
        MIN_INTERVAL_MS,
        7 * 24 * 60 * 60 * 1000,
      ),
    );
    this.intervalHandle = setInterval(() => {
      void this.runAutoTriage().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Scheduled auto-triage failed: ${message}`);
      });
    }, intervalMs);
    this.intervalHandle.unref?.();
    this.logger.log(`In-process Vigilia auto-triage scheduler active (every ${intervalMs}ms)`);
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async runAutoTriage(options: RunAutoTriageOptions = {}): Promise<VigiliaAutoTriageResult> {
    const startedAt = Date.now();
    const env = options.env ?? process.env;

    const baseResult = (): VigiliaAutoTriageResult => ({
      skipped: false,
      auditVersion: AUDIT_RULESET_VERSION,
      extractorVersion: READING_EXTRACTOR_VERSION,
      auditedBooks: 0,
      reextractedBooks: 0,
      reportsCreated: 0,
      reportsUpdated: 0,
      reportsAutoClosed: 0,
      repairsAttempted: 0,
      repairsApplied: 0,
      repairsRejected: 0,
      canaryBooksScanned: 0,
      canaryPagesSampled: 0,
      canaryDefectsFound: 0,
      llmCallsUsed: 0,
      durationMs: 0,
      actionableIssues: {
        systemicClusters: [],
        userReports: [],
      },
    });

    if (env.VIGILIA_AUTO_TRIAGE_ENABLED?.toLowerCase() === 'false') {
      return {
        ...baseResult(),
        skipped: true,
        reason: 'disabled_by_flag',
        durationMs: Date.now() - startedAt,
      };
    }

    if (this.isRunning) {
      return {
        ...baseResult(),
        skipped: true,
        reason: 'already_running',
        durationMs: Date.now() - startedAt,
      };
    }

    const minIntervalMs = parseIntEnv(
      env,
      'VIGILIA_AUTO_TRIAGE_MIN_INTERVAL_MS',
      0,
      0,
      24 * 60 * 60 * 1000,
    );
    if (
      !options.force &&
      minIntervalMs > 0 &&
      this.lastRunFinishedAt !== null &&
      Date.now() - this.lastRunFinishedAt < minIntervalMs
    ) {
      return {
        ...baseResult(),
        skipped: true,
        reason: 'cooldown',
        durationMs: Date.now() - startedAt,
      };
    }

    this.isRunning = true;
    const result = baseResult();

    try {
      const limits = {
        maxAuditBooks:
          options.maxAuditBooks ??
          parseIntEnv(env, 'VIGILIA_AUTO_TRIAGE_MAX_AUDIT', 20, 1, 50),
        maxReextracts:
          options.maxReextracts ??
          parseIntEnv(env, 'VIGILIA_AUTO_TRIAGE_MAX_REEXTRACTS', 3, 0, 20),
        maxRepairs:
          options.maxRepairs ??
          parseIntEnv(env, 'VIGILIA_AUTO_TRIAGE_MAX_REPAIRS', 3, 0, 20),
        maxLlmCalls:
          options.maxLlmCalls ??
          parseIntEnv(env, 'VIGILIA_AUTO_TRIAGE_MAX_LLM_CALLS', 6, 0, 30),
        maxCanaryBooks:
          options.maxCanaryBooks ??
          parseIntEnv(env, 'VIGILIA_AUTO_TRIAGE_MAX_CANARY', 2, 0, 10),
      };

      const latestRunByBook = await this.loadLatestRunsByBook();
      await this.sweepAndRenormalize(limits, latestRunByBook, result);
      await this.runBoundedAutoRepairs(limits, env, options.fetchImpl, result);
      const canaryCandidates =
        result.auditedBooks > 0 || result.repairsApplied > 0
          ? await this.loadLatestRunsByBook()
          : latestRunByBook;
      await this.runCanaryDeepScan(limits, canaryCandidates, env, options.fetchImpl, result);
      result.actionableIssues = await this.collectActionableIssues();

      result.durationMs = Date.now() - startedAt;
      return result;
    } finally {
      this.isRunning = false;
      this.lastRunFinishedAt = Date.now();
    }
  }

  private async loadReadingDocument(book: Book): Promise<BookReadingDocument | null> {
    const fromIgb = await readBookIgb1(this.bookStorage, book).catch(() => null);
    if (fromIgb) return fromIgb;
    if (typeof this.bookStorage.getJson === 'function') {
      const fromStorage = await this.bookStorage
        .getJson<BookReadingDocument>(readingJsonKey(book.id))
        .catch(() => null);
      if (fromStorage) return fromStorage;
    }
    return readBookReadingJson(book.id).catch(() => null);
  }

  private async loadLatestRunsByBook(): Promise<Map<number, FormatAuditRun>> {
    const map = new Map<number, FormatAuditRun>();
    if (!this.auditRunsRepository) return map;
    const runs = await this.auditRunsRepository.find({
      select: {
        id: true,
        bookId: true,
        actor: true,
        auditVersion: true,
        scoreAfter: true,
        defectsAfter: true,
      },
      order: { id: 'DESC' },
    });
    for (const run of runs) {
      if (!map.has(run.bookId)) {
        map.set(run.bookId, run);
      }
    }
    return map;
  }

  private async recordSweepRun(
    bookId: number,
    summary: ReadingQualitySummary,
    prev: FormatAuditRun | undefined,
    notes: string,
  ): Promise<void> {
    if (!this.auditRunsRepository) return;
    try {
      const row = this.auditRunsRepository.create({
        bookId,
        actor: 'backend-cron',
        auditVersion: summary.auditVersion,
        scoreBefore: prev?.scoreAfter ?? null,
        scoreAfter: summary.qualityScore,
        defectsBefore: prev?.defectsAfter ?? null,
        defectsAfter: summary.issueCount,
        outlierCount: summary.outliers.length,
        byRuleJson: JSON.stringify(summary.byRuleId),
        canarySampledPages: 0,
        canaryDefectsFound: 0,
        notes,
      });
      await this.auditRunsRepository.save(row);
    } catch {
      // Never block cron sweep if ledger persistence fails
    }
  }

  private async sweepAndRenormalize(
    limits: { maxAuditBooks: number; maxReextracts: number },
    latestRunByBook: Map<number, FormatAuditRun>,
    result: VigiliaAutoTriageResult,
  ): Promise<void> {
    if (!this.formatReportsRepository) return;

    const allBooks = await this.booksRepository.find({
      order: { id: 'DESC' },
    });

    const staleOrUnaudited = allBooks.filter((b) => {
      const latest = latestRunByBook.get(b.id);
      return !latest || latest.auditVersion !== AUDIT_RULESET_VERSION;
    });
    const upToDate = allBooks.filter((b) => {
      const latest = latestRunByBook.get(b.id);
      return latest && latest.auditVersion === AUDIT_RULESET_VERSION;
    });
    const candidates = [...staleOrUnaudited, ...upToDate].slice(0, limits.maxAuditBooks);

    for (const book of candidates) {
      const doc = await this.loadReadingDocument(book);
      if (!doc) continue;

      const extractorOutdated = (doc.extractorVersion ?? 1) < READING_EXTRACTOR_VERSION;
      if (extractorOutdated && result.reextractedBooks < limits.maxReextracts) {
        try {
          await this.booksAdminService.reextractReading(book.id, { actor: 'backend-cron' });
          result.reextractedBooks += 1;
          result.auditedBooks += 1;
          continue;
        } catch {
          // Fall through to deterministic audit if reextract fails (e.g. missing source)
        }
      }

      const latest = latestRunByBook.get(book.id);
      if (!latest || latest.auditVersion !== AUDIT_RULESET_VERSION) {
        const synced = await syncBookAuditReports(this.formatReportsRepository, book.id, doc);
        await this.recordSweepRun(book.id, synced.summary, latest, 'backend-cron:sweep');
        result.auditedBooks += 1;
        result.reportsCreated += synced.reportsCreated;
        result.reportsUpdated += synced.reportsUpdated;
        result.reportsAutoClosed += synced.reportsAutoClosed;
      }
    }
  }

  private async runBoundedAutoRepairs(
    limits: { maxRepairs: number; maxLlmCalls: number },
    env: NodeJS.ProcessEnv,
    fetchImpl: typeof fetch | undefined,
    result: VigiliaAutoTriageResult,
  ): Promise<void> {
    if (!this.formatReportsRepository || limits.maxRepairs <= 0 || limits.maxLlmCalls <= 0) {
      return;
    }

    const endpoint = llmEndpoint(env) ?? llmFallbackEndpoint(env);
    if (!endpoint) return;

    const openReports = await this.formatReportsRepository.find({
      where: { status: 'open' },
      order: { reportCount: 'DESC', id: 'ASC' },
      take: Math.max(limits.maxRepairs * 4, 12),
    });

    const now = Date.now();
    const targets = openReports.filter((report) => {
      if (!isTargetRepairReport(report)) return false;
      const lastAttempt = this.recentRepairAttempts.get(report.id);
      return lastAttempt === undefined || now - lastAttempt >= REPORT_RETRY_COOLDOWN_MS;
    });
    for (const report of targets) {
      if (result.repairsAttempted >= limits.maxRepairs) break;
      if (result.llmCallsUsed >= limits.maxLlmCalls) break;

      const book = await this.booksRepository.findOne({ where: { id: report.bookId } });
      if (!book) continue;

      const doc = await this.loadReadingDocument(book);
      if (!doc || doc.chunks.length === 0) continue;

      const windowChunks = selectWindowChunks(doc, report);
      if (windowChunks.length === 0) continue;

      this.recentRepairAttempts.set(report.id, Date.now());
      result.repairsAttempted += 1;
      result.llmCallsUsed += 1;

      const completion = await requestChatCompletionJson({
        stage: 'backend-cron-auto-repair',
        messages: buildRepairMessages(book, report, extractReportRule(report), windowChunks),
        responseFormat: { type: 'json_object' },
        temperature: 0.1,
        timeoutMs: AUTO_REPAIR_LLM_TIMEOUT_MS,
        env,
        fetchImpl,
      });
      if (!completion) continue;

      const windowIds = new Set(windowChunks.map((c) => c.id));
      const patches = parseRefinerPatches(completion.payload).filter(
        (patch) => ALLOWED_AUTONOMOUS_OPS.has(patch.op) && windowIds.has(patch.id),
      );
      if (patches.length === 0) continue;

      try {
        const applied = await this.booksAdminService.patchReadingChunks(book.id, patches, {
          actor: 'backend-cron',
          enforceSafetyLimits: true,
        });
        if (applied.applied) {
          result.repairsApplied += 1;
        }
      } catch {
        result.repairsRejected += 1;
      }
    }
  }

  private async runCanaryDeepScan(
    limits: { maxCanaryBooks: number; maxLlmCalls: number },
    latestRunByBook: Map<number, FormatAuditRun>,
    env: NodeJS.ProcessEnv,
    fetchImpl: typeof fetch | undefined,
    result: VigiliaAutoTriageResult,
  ): Promise<void> {
    if (limits.maxCanaryBooks <= 0) return;

    const perfectBookIds = Array.from(latestRunByBook.values())
      .filter((run) => run.scoreAfter >= 100 && run.actor !== 'canary')
      .map((run) => run.bookId)
      .slice(0, limits.maxCanaryBooks * 2);

    const endpoint = llmEndpoint(env) ?? llmFallbackEndpoint(env);

    for (const bookId of perfectBookIds) {
      if (result.canaryBooksScanned >= limits.maxCanaryBooks) break;

      const book = await this.booksRepository.findOne({ where: { id: bookId } });
      if (!book) continue;

      const doc = await this.loadReadingDocument(book);
      if (!doc || doc.chunks.length === 0) continue;

      const summary = summarizeReadingQuality(doc);
      const sampledPages = pickCanarySamplePages(doc, summary, 5);
      if (sampledPages.length === 0) continue;

      let defectsFound = summary.outliers.filter(
        (o) => sampledPages.includes(o.page) && o.score >= 3,
      ).length;

      if (endpoint && result.llmCallsUsed < limits.maxLlmCalls) {
        result.llmCallsUsed += 1;
        const sampledChunks = doc.chunks
          .filter((c) => sampledPages.includes(c.page))
          .slice(0, 25)
          .map((c) => ({ id: c.id, page: c.page, type: c.type, text: c.text.slice(0, 300) }));

        const completion = await requestChatCompletionJson({
          stage: 'backend-cron-canary',
          messages: [
            {
              role: 'system',
              content:
                'Inspect sampled Vigilia reader chunks for formatting defects (broken tables, missing diagrams, detached subscripts, split code). Return JSON ONLY: { "defectsFound": number, "notes": string }.',
            },
            {
              role: 'user',
              content: JSON.stringify({ bookId: book.id, sampledPages, chunks: sampledChunks }),
            },
          ],
          responseFormat: { type: 'json_object' },
          temperature: 0.1,
          timeoutMs: AUTO_REPAIR_LLM_TIMEOUT_MS,
          env,
          fetchImpl,
        });

        const llmCount = extractCanaryDefectCount(completion?.payload);
        if (llmCount !== null) {
          defectsFound = Math.max(defectsFound, llmCount);
        }
      }

      await this.booksAdminService.recordCanaryScan({
        bookId: book.id,
        sampledPages: sampledPages.length,
        defectsFound,
        notes: `backend-cron:canary pages=${sampledPages.join(',')}`,
      });

      result.canaryBooksScanned += 1;
      result.canaryPagesSampled += sampledPages.length;
      result.canaryDefectsFound += defectsFound;
    }
  }

  private async collectActionableIssues(): Promise<VigiliaActionableIssues> {
    if (!this.formatReportsRepository) {
      return { systemicClusters: [], userReports: [] };
    }

    const openReports = await this.formatReportsRepository.find({
      where: { status: 'open' },
      order: { reportCount: 'DESC', id: 'DESC' },
      take: 2000,
    });

    if (openReports.length === 0) {
      return { systemicClusters: [], userReports: [] };
    }

    const referencedBookIds = Array.from(new Set(openReports.map((r) => r.bookId)));
    const books =
      referencedBookIds.length > 0
        ? await this.booksRepository.find({
            select: { id: true, title: true },
            where: { id: In(referencedBookIds) },
          })
        : [];
    const titleById = new Map(books.map((b) => [b.id, b.title]));
    const bookTitle = (bookId: number) => titleById.get(bookId) ?? `Book #${bookId}`;

    const clusterMap = new Map<
      string,
      {
        rule: string;
        reason: string;
        openCount: number;
        bookIds: Set<number>;
        sampleByBook: Map<number, { bookId: number; title: string; page: number; excerpt: string | null }>;
      }
    >();

    const userReports: VigiliaActionableUserReport[] = [];

    for (const report of openReports) {
      if (!isAutoAuditReport(report)) {
        if (userReports.length < 25) {
          userReports.push({
            reportId: report.id,
            bookId: report.bookId,
            bookTitle: bookTitle(report.bookId),
            page: report.page,
            chunkId: report.chunkId,
            reason: report.reason,
            description: truncateOptionalText(report.description, 400),
            excerpt: truncateOptionalText(report.excerpt, 160),
            hasScreenshot: Boolean(report.screenshotKey),
            reportCount: report.reportCount ?? 1,
          });
        }
        continue;
      }

      const rule = extractReportRule(report) ?? report.reason;
      const key = `${report.reason}::${rule}`;
      let entry = clusterMap.get(key);
      if (!entry) {
        entry = {
          rule,
          reason: report.reason,
          openCount: 0,
          bookIds: new Set<number>(),
          sampleByBook: new Map(),
        };
        clusterMap.set(key, entry);
      }
      entry.openCount += 1;
      entry.bookIds.add(report.bookId);
      const prevSample = entry.sampleByBook.get(report.bookId);
      if (!prevSample || report.page < prevSample.page) {
        entry.sampleByBook.set(report.bookId, {
          bookId: report.bookId,
          title: bookTitle(report.bookId),
          page: report.page,
          excerpt: truncateOptionalText(report.excerpt, 160),
        });
      }
    }

    const systemicClusters: VigiliaActionableCluster[] = [...clusterMap.values()]
      .filter((c) => c.bookIds.size >= 2)
      .map((c) => ({
        rule: c.rule,
        reason: c.reason,
        openCount: c.openCount,
        bookCount: c.bookIds.size,
        sampleBooks: [...c.sampleByBook.values()]
          .sort((a, b) => a.bookId - b.bookId)
          .slice(0, 5),
      }))
      .sort((a, b) => b.bookCount - a.bookCount || b.openCount - a.openCount || a.rule.localeCompare(b.rule))
      .slice(0, 15);

    return { systemicClusters, userReports };
  }
}

function extractCanaryDefectCount(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
  const raw = choices?.[0]?.message?.content;
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    const parsed = JSON.parse(cleaned) as { defectsFound?: unknown };
    if (typeof parsed.defectsFound === 'number' && Number.isFinite(parsed.defectsFound)) {
      return Math.max(0, Math.min(20, Math.round(parsed.defectsFound)));
    }
  } catch {
    return null;
  }
  return null;
}
