import 'reflect-metadata';
import {
  BadRequestException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { IncomingHttpHeaders } from 'node:http';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteAuthGuard } from '../../auth/guards/route-auth.guard.js';
import { RouteRolesGuard } from '../../auth/guards/route-roles.guard.js';
import {
  SESSION_READER,
  type RouteSession,
  type SessionReader,
} from '../../auth/guards/session-reader.js';
import { Book } from '../entities/book.entity.js';
import { FormatAuditRun } from '../entities/format-audit-run.entity.js';
import { BookFormatReport } from '../entities/format-report.entity.js';
import { AUDIT_RULESET_VERSION } from '../reading/reading.audit.js';
import {
  READING_EXTRACTOR_VERSION,
  type BookReadingDocument,
} from '../reading/reading.types.js';
import type { BookStorage } from '../storage/book-storage.js';
import type { BooksAdminService } from './books-admin.service.js';
import { VigiliaAutoTriageController } from './vigilia-auto-triage.controller.js';
import { VigiliaAutoTriageService } from './vigilia-auto-triage.service.js';

class HeaderSessionReader implements SessionReader {
  async read(headers: IncomingHttpHeaders): Promise<RouteSession | null> {
    const userId = headers['x-test-user'];
    const role = headers['x-test-role'];
    if (typeof userId !== 'string' || userId.length === 0) return null;
    return {
      user: {
        id: userId,
        email: `${userId}@ignit.app`,
        name: userId,
        role: typeof role === 'string' && role.length > 0 ? role : 'user',
      },
    };
  }
}

function makeDoc(
  bookId: number,
  extractorVersion = READING_EXTRACTOR_VERSION,
  text = 'Párrafo limpio de prueba para el lector Vigilia.',
): BookReadingDocument {
  return {
    bookId: String(bookId),
    extractorVersion,
    extractedAt: '2026-12-02T00:00:00.000Z',
    source: 'pdf',
    totalPages: 2,
    chunks: [
      { id: `c-${bookId}-1`, page: 1, offset: 0, type: 'para', text },
      { id: `c-${bookId}-2`, page: 2, offset: 1, type: 'para', text: 'Segundo párrafo normalizado.' },
    ],
  };
}

describe('VigiliaAutoTriageController (POST /admin/format-reports/auto-triage)', () => {
  let app: INestApplication<App>;
  const origCronSecret = process.env.CRON_SECRET;
  const origAutoTriageSecret = process.env.VIGILIA_AUTO_TRIAGE_CRON_SECRET;

  const mockRunAutoTriage = vi.fn(async () => ({
    skipped: false,
    auditVersion: AUDIT_RULESET_VERSION,
    extractorVersion: READING_EXTRACTOR_VERSION,
    auditedBooks: 2,
    reextractedBooks: 1,
    reportsCreated: 0,
    reportsUpdated: 0,
    reportsAutoClosed: 1,
    repairsAttempted: 1,
    repairsApplied: 1,
    repairsRejected: 0,
    canaryBooksScanned: 1,
    canaryPagesSampled: 2,
    canaryDefectsFound: 0,
    llmCallsUsed: 1,
    durationMs: 12,
    actionableIssues: {
      systemicClusters: [],
      userReports: [],
    },
  }));

  beforeEach(async () => {
    process.env.CRON_SECRET = 'shared-cron-secret';
    process.env.VIGILIA_AUTO_TRIAGE_CRON_SECRET = 'dedicated-triage-secret';
    mockRunAutoTriage.mockClear();

    const moduleRef = await Test.createTestingModule({
      controllers: [VigiliaAutoTriageController],
      providers: [
        { provide: VigiliaAutoTriageService, useValue: { runAutoTriage: mockRunAutoTriage } },
        { provide: SESSION_READER, useClass: HeaderSessionReader },
        { provide: APP_GUARD, useClass: RouteAuthGuard },
        { provide: APP_GUARD, useClass: RouteRolesGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
  });

  afterEach(async () => {
    process.env.CRON_SECRET = origCronSecret;
    process.env.VIGILIA_AUTO_TRIAGE_CRON_SECRET = origAutoTriageSecret;
    await app.close();
  });

  it('rejects anonymous, allows valid cron secrets and admin sessions, and rejects regular users', async () => {
    const server = () => app.getHttpServer();

    await request(server()).post('/admin/format-reports/auto-triage').send({}).expect(401);

    await request(server())
      .post('/admin/format-reports/auto-triage')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .send({})
      .expect(403);

    const cronRes = await request(server())
      .post('/admin/format-reports/auto-triage')
      .set('x-cron-secret', 'dedicated-triage-secret')
      .send({ maxAuditBooks: 10 })
      .expect(201);
    expect(cronRes.body.auditedBooks).toBe(2);
    expect(mockRunAutoTriage).toHaveBeenCalledWith({ maxAuditBooks: 10 });

    await request(server())
      .post('/admin/format-reports/auto-triage')
      .set('x-cron-secret', 'shared-cron-secret')
      .send({})
      .expect(201);

    await request(server())
      .post('/admin/format-reports/auto-triage')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .send({ force: true })
      .expect(201);
    expect(mockRunAutoTriage).toHaveBeenCalledTimes(3);
  });
});

describe('VigiliaAutoTriageService', () => {
  function createHarness(options?: {
    books?: Book[];
    docs?: Map<number, BookReadingDocument>;
    reports?: BookFormatReport[];
    runs?: FormatAuditRun[];
    patchBehavior?: 'apply' | 'reject';
  }) {
    const books = options?.books ?? [];
    const docs = options?.docs ?? new Map<number, BookReadingDocument>();
    const reports = options?.reports ?? [];
    const runs = options?.runs ?? [];

    const booksRepo = {
      find: vi.fn(async () => books),
      findOne: vi.fn(async ({ where }: { where: { id: number } }) =>
        books.find((b) => b.id === where.id) ?? null,
      ),
    } as unknown as Repository<Book>;

    const reportsRepo = {
      find: vi.fn(async (args?: { where?: { bookId?: number; status?: string } }) => {
        return reports.filter((r) => {
          if (args?.where?.bookId !== undefined && r.bookId !== args.where.bookId) return false;
          if (args?.where?.status !== undefined && r.status !== args.where.status) return false;
          return true;
        });
      }),
      create: vi.fn((partial: Partial<BookFormatReport>) => Object.assign(new BookFormatReport(), partial)),
      save: vi.fn(async (row: BookFormatReport) => {
        if (!row.id) {
          row.id = reports.length + 100;
          reports.push(row);
        }
        return row;
      }),
    } as unknown as Repository<BookFormatReport>;

    let runIdSeq = runs.length + 1;
    const auditRunsRepo = {
      find: vi.fn(async () => [...runs].sort((a, b) => b.id - a.id)),
      create: vi.fn((partial: Partial<FormatAuditRun>) => Object.assign(new FormatAuditRun(), partial)),
      save: vi.fn(async (row: FormatAuditRun) => {
        row.id = runIdSeq++;
        runs.push(row);
        return row;
      }),
    } as unknown as Repository<FormatAuditRun>;

    const bookStorage = {
      getJson: vi.fn(async (key: string) => {
        const match = /reading\/(\d+)\/reading\.json/.exec(key);
        if (!match) return null;
        return docs.get(Number(match[1])) ?? null;
      }),
    } as unknown as BookStorage;

    const booksAdminService = {
      reextractReading: vi.fn(async (bookId: number) => ({
        bookId,
        totalChunks: docs.get(bookId)?.chunks.length ?? 0,
        applied: true,
        reclassified: 0,
        merged: 0,
        dropped: 0,
      })),
      patchReadingChunks: vi.fn(async (bookId: number) => {
        if (options?.patchBehavior === 'reject') {
          throw new BadRequestException('Parche rechazado por degradar qualityScore');
        }
        return {
          bookId,
          totalChunks: docs.get(bookId)?.chunks.length ?? 0,
          applied: true,
          reclassified: 0,
          merged: 0,
          dropped: 0,
        };
      }),
      recordCanaryScan: vi.fn(async (dto: { bookId: number; sampledPages: number; defectsFound: number }) => ({
        id: runIdSeq++,
        ...dto,
      })),
    } as unknown as BooksAdminService;

    const service = new VigiliaAutoTriageService(
      booksRepo,
      bookStorage,
      booksAdminService,
      reportsRepo,
      auditRunsRepo,
    );

    return { service, booksAdminService, auditRunsRepo, runs };
  }

  it('respects VIGILIA_AUTO_TRIAGE_ENABLED=false feature flag', async () => {
    const { service } = createHarness();
    const res = await service.runAutoTriage({
      env: { VIGILIA_AUTO_TRIAGE_ENABLED: 'false' },
    });
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('disabled_by_flag');
  });

  it('prevents overlapping runs with in-memory lock', async () => {
    let releaseFind!: () => void;
    const pendingGate = new Promise<void>((resolve) => {
      releaseFind = resolve;
    });

    const { service, auditRunsRepo } = createHarness();
    vi.spyOn(auditRunsRepo, 'find').mockImplementationOnce(async () => {
      await pendingGate;
      return [];
    });

    const firstPromise = service.runAutoTriage({ env: {} });
    const second = await service.runAutoTriage({ env: {} });
    expect(second.skipped).toBe(true);
    expect(second.reason).toBe('already_running');

    releaseFind();
    const first = await firstPromise;
    expect(first.skipped).toBe(false);
  });

  it('sweeps stale/unread books, re-normalizes outdated extractorVersion, and runs canary scan', async () => {
    const book1 = Object.assign(new Book(), { id: 1, title: 'Outdated Extractor', published: false, reviewStatus: 'pending' });
    const book2 = Object.assign(new Book(), { id: 2, title: 'Unaudited Book', published: true, reviewStatus: 'approved' });
    const book3 = Object.assign(new Book(), { id: 3, title: 'Perfect Book', published: true, reviewStatus: 'approved' });

    const docs = new Map<number, BookReadingDocument>([
      [1, makeDoc(1, Math.max(1, READING_EXTRACTOR_VERSION - 1))],
      [2, makeDoc(2, READING_EXTRACTOR_VERSION)],
      [3, makeDoc(3, READING_EXTRACTOR_VERSION)],
    ]);

    const runs = [
      Object.assign(new FormatAuditRun(), {
        id: 1,
        bookId: 3,
        actor: 'admin',
        auditVersion: AUDIT_RULESET_VERSION,
        scoreAfter: 100,
        defectsAfter: 0,
      }),
    ];

    const { service, booksAdminService } = createHarness({
      books: [book1, book2, book3],
      docs,
      runs,
    });

    const res = await service.runAutoTriage({ env: {}, maxCanaryBooks: 1 });
    expect(res.skipped).toBe(false);
    expect(res.reextractedBooks).toBe(1);
    expect(res.auditedBooks).toBe(2);
    expect(res.canaryBooksScanned).toBe(1);
    expect(res.canaryPagesSampled).toBeGreaterThan(0);

    const reextractSpy = vi.spyOn(booksAdminService, 'reextractReading');
    const canarySpy = vi.spyOn(booksAdminService, 'recordCanaryScan');
    expect(reextractSpy).toHaveBeenCalledWith(1, { actor: 'backend-cron' });
    expect(canarySpy).toHaveBeenCalledTimes(1);
    expect(runs.some((r) => r.bookId === 2 && r.actor === 'backend-cron')).toBe(true);
  });

  it('runs bounded LLM auto-repair with backend-cron actor and counts rejected guardrail patches', async () => {
    const book1 = Object.assign(new Book(), { id: 10, title: 'Table Book', published: true, reviewStatus: 'approved' });
    const docs = new Map<number, BookReadingDocument>([
      [10, makeDoc(10, READING_EXTRACTOR_VERSION, 'CLIENTES id nombre 1 Ana 2 Luis')],
    ]);
    const report1 = Object.assign(new BookFormatReport(), {
      id: 50,
      bookId: 10,
      chunkId: 'c-10-1',
      page: 1,
      reason: 'broken_layout',
      excerpt: 'CLIENTES id nombre',
      metadata: JSON.stringify({ source: 'auto_audit', rule: 'flattened_table' }),
      status: 'open',
      reportCount: 2,
    });
    const runs = [
      Object.assign(new FormatAuditRun(), {
        id: 1,
        bookId: 10,
        actor: 'admin',
        auditVersion: AUDIT_RULESET_VERSION,
        scoreAfter: 90,
        defectsAfter: 1,
      }),
    ];

    const llmEnv = {
      LLM_BASE_URL: 'https://llm.test/v1',
      LLM_API_KEY: 'test-key',
      LLM_MODEL: 'test-model',
    };
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  patches: [
                    {
                      op: 'set_table',
                      id: 'c-10-1',
                      rows: [
                        ['id', 'nombre'],
                        ['1', 'Ana'],
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const appliedHarness = createHarness({
      books: [book1],
      docs,
      reports: [Object.assign(new BookFormatReport(), report1)],
      runs: [...runs],
      patchBehavior: 'apply',
    });

    const appliedRes = await appliedHarness.service.runAutoTriage({
      env: llmEnv,
      fetchImpl: fetchMock,
      maxCanaryBooks: 0,
    });
    expect(appliedRes.repairsAttempted).toBe(1);
    expect(appliedRes.repairsApplied).toBe(1);
    expect(appliedRes.repairsRejected).toBe(0);
    const patchSpy = vi.spyOn(appliedHarness.booksAdminService, 'patchReadingChunks');
    expect(patchSpy).toHaveBeenCalledWith(
      10,
      [
        {
          op: 'set_table',
          id: 'c-10-1',
          rows: [
            ['id', 'nombre'],
            ['1', 'Ana'],
          ],
        },
      ],
      { actor: 'backend-cron', enforceSafetyLimits: true },
    );

    const rejectedHarness = createHarness({
      books: [book1],
      docs,
      reports: [Object.assign(new BookFormatReport(), report1)],
      runs: [...runs],
      patchBehavior: 'reject',
    });
    const rejectedRes = await rejectedHarness.service.runAutoTriage({
      env: llmEnv,
      fetchImpl: fetchMock,
      maxCanaryBooks: 0,
    });
    expect(rejectedRes.repairsAttempted).toBe(1);
    expect(rejectedRes.repairsApplied).toBe(0);
    expect(rejectedRes.repairsRejected).toBe(1);
  });

  it('returns actionableIssues with systemic clusters (>=2 books) and real user reports', async () => {
    const book1 = Object.assign(new Book(), {
      id: 21,
      title: 'Álgebra Lineal',
      filePath: 'books/21.igb',
      storageKey: 'books/21.igb',
      reviewStatus: 'approved',
      published: true,
    });
    const book2 = Object.assign(new Book(), {
      id: 22,
      title: 'Sistemas Operativos',
      filePath: 'books/22.igb',
      storageKey: 'books/22.igb',
      reviewStatus: 'approved',
      published: true,
    });

    const runs: FormatAuditRun[] = [
      Object.assign(new FormatAuditRun(), {
        id: 1,
        bookId: 21,
        actor: 'backend-cron',
        auditVersion: AUDIT_RULESET_VERSION,
        scoreBefore: null,
        scoreAfter: 90,
        defectsBefore: null,
        defectsAfter: 2,
        createdAt: new Date(),
      }),
      Object.assign(new FormatAuditRun(), {
        id: 2,
        bookId: 22,
        actor: 'backend-cron',
        auditVersion: AUDIT_RULESET_VERSION,
        scoreBefore: null,
        scoreAfter: 92,
        defectsBefore: null,
        defectsAfter: 1,
        createdAt: new Date(),
      }),
    ];

    const reports: BookFormatReport[] = [
      // Systemic rule across 2 books (should be included in systemicClusters)
      Object.assign(new BookFormatReport(), {
        id: 101,
        bookId: 21,
        userId: 'system:audit',
        chunkId: 'c-21-1',
        page: 4,
        reason: 'ocr_noise',
        excerpt: 'palab- ra cortada',
        metadata: JSON.stringify({ source: 'auto_audit', rule: 'hyphen_line_break' }),
        status: 'open',
        reportCount: 1,
        createdAt: new Date(),
      }),
      Object.assign(new BookFormatReport(), {
        id: 102,
        bookId: 22,
        userId: 'system:audit',
        chunkId: 'c-22-1',
        page: 9,
        reason: 'ocr_noise',
        excerpt: 'proce- sos activos',
        metadata: JSON.stringify({ source: 'auto_audit', rule: 'hyphen_line_break' }),
        status: 'open',
        reportCount: 1,
        createdAt: new Date(),
      }),
      // Single-book auto-audit rule (should NOT be in systemicClusters or userReports)
      Object.assign(new BookFormatReport(), {
        id: 103,
        bookId: 21,
        userId: 'system:audit',
        chunkId: 'c-21-2',
        page: 12,
        reason: 'missing_content',
        excerpt: 'Fig. 3',
        metadata: JSON.stringify({ source: 'auto_audit', rule: 'missing_diagram' }),
        status: 'open',
        reportCount: 1,
        createdAt: new Date(),
      }),
      // Real user report (should be in userReports)
      Object.assign(new BookFormatReport(), {
        id: 104,
        bookId: 22,
        userId: 'user-abc',
        chunkId: 'c-22-5',
        page: 18,
        reason: 'broken_layout',
        description: 'La tabla sale cortada en móvil',
        excerpt: 'Tabla 2.1',
        screenshotKey: 'format-reports/104.png',
        metadata: null,
        status: 'open',
        reportCount: 2,
        createdAt: new Date(),
      }),
      // Real user report with spoofed auto_audit metadata (must STILL stay in userReports and NOT enter systemicClusters)
      Object.assign(new BookFormatReport(), {
        id: 105,
        bookId: 21,
        userId: 'user-xyz',
        chunkId: 'c-21-9',
        page: 7,
        reason: 'broken_layout',
        description: 'Margen raro',
        excerpt: 'Capítulo 1',
        screenshotKey: null,
        metadata: JSON.stringify({ source: 'auto_audit' }),
        status: 'open',
        reportCount: 1,
        createdAt: new Date(),
      }),
    ];

    const harness = createHarness({
      books: [book1, book2],
      docs: new Map([
        [21, makeDoc(21)],
        [22, makeDoc(22)],
      ]),
      reports,
      runs,
    });

    const res = await harness.service.runAutoTriage({
      maxRepairs: 0,
      maxCanaryBooks: 0,
    });

    expect(res.actionableIssues.systemicClusters).toEqual([
      {
        rule: 'hyphen_line_break',
        reason: 'ocr_noise',
        openCount: 2,
        bookCount: 2,
        sampleBooks: [
          { bookId: 21, title: 'Álgebra Lineal', page: 4, excerpt: 'palab- ra cortada' },
          { bookId: 22, title: 'Sistemas Operativos', page: 9, excerpt: 'proce- sos activos' },
        ],
      },
    ]);

    expect(res.actionableIssues.userReports).toEqual([
      {
        reportId: 104,
        bookId: 22,
        bookTitle: 'Sistemas Operativos',
        page: 18,
        chunkId: 'c-22-5',
        reason: 'broken_layout',
        description: 'La tabla sale cortada en móvil',
        excerpt: 'Tabla 2.1',
        hasScreenshot: true,
        reportCount: 2,
      },
      {
        reportId: 105,
        bookId: 21,
        bookTitle: 'Álgebra Lineal',
        page: 7,
        chunkId: 'c-21-9',
        reason: 'broken_layout',
        description: 'Margen raro',
        excerpt: 'Capítulo 1',
        hasScreenshot: false,
        reportCount: 1,
      },
    ]);
  });
});
