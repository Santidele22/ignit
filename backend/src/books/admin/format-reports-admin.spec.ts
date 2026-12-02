import 'reflect-metadata';
import {
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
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
import { BookFormatReport } from '../entities/format-report.entity.js';
import { BOOK_STORAGE, type BookStorage } from '../storage/book-storage.js';
import { BooksAdminService } from './books-admin.service.js';
import { FormatReportsAdminController } from './format-reports-admin.controller.js';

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

describe('Admin Format Reports (GET/PATCH /admin/format-reports)', () => {
  let app: INestApplication<App>;
  let reports: BookFormatReport[];
  let buffers: Map<string, Buffer>;

  beforeEach(async () => {
    buffers = new Map<string, Buffer>([
      ['reports/book-1/shot.png', Buffer.from('png-bytes')],
    ]);

    reports = [
      Object.assign(new BookFormatReport(), {
        id: 10,
        bookId: 1,
        book: { id: 1, title: 'Clean Code', author: 'Robert Martin' } as Book,
        userId: 'reader-1',
        chunkId: 'c-5-2',
        page: 5,
        reason: 'split_code',
        excerpt: 'function foo() {',
        description: 'Código partido entre páginas',
        screenshotKey: 'reports/book-1/shot.png',
        screenshotMime: 'image/png',
        metadata: JSON.stringify({ platform: 'web', viewport: '1440x900' }),
        status: 'open',
        reportCount: 3,
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
        createdAt: new Date('2026-11-28T16:00:00.000Z'),
        updatedAt: new Date('2026-11-28T16:30:00.000Z'),
      }),
      Object.assign(new BookFormatReport(), {
        id: 11,
        bookId: 2,
        book: { id: 2, title: 'Martín Fierro', author: 'José Hernández' } as Book,
        userId: 'reader-2',
        chunkId: 'c-1-1',
        page: 1,
        reason: 'ocr_noise',
        excerpt: 'Aquí me pongo...',
        description: null,
        screenshotKey: null,
        screenshotMime: null,
        metadata: null,
        status: 'fixed',
        reportCount: 1,
        resolvedAt: new Date('2026-11-28T16:40:00.000Z'),
        resolvedBy: 'admin-1',
        resolutionNote: 'Reprocesado con v6',
        createdAt: new Date('2026-11-28T15:00:00.000Z'),
        updatedAt: new Date('2026-11-28T16:40:00.000Z'),
      }),
    ];

    const booksRepo = {
      find: vi.fn(async () => [
        { id: 777, title: 'Clean Code', author: 'Robert Martin', published: true, reviewStatus: 'approved' } as Book,
      ]),
      findOne: vi.fn(async ({ where }: { where: { id: number } }) =>
        where.id === 777
          ? ({ id: 777, title: 'Clean Code', author: 'Robert Martin', published: true, reviewStatus: 'approved' } as Book)
          : null,
      ),
    } as unknown as Repository<Book>;
    const filterReports = (
      where?: Partial<Pick<BookFormatReport, 'status' | 'reason' | 'bookId'>>,
    ) =>
      reports.filter(
        (r) =>
          (where?.status === undefined || r.status === where.status) &&
          (where?.reason === undefined || r.reason === where.reason) &&
          (where?.bookId === undefined || r.bookId === where.bookId),
      );

    const formatReportsRepo = {
      create: vi.fn((dto: Partial<BookFormatReport>) =>
        Object.assign(new BookFormatReport(), dto),
      ),
      find: vi.fn(
        async ({
          where,
          skip = 0,
          take = 20,
        }: {
          where?: Partial<Pick<BookFormatReport, 'status' | 'reason' | 'bookId'>>;
          skip?: number;
          take?: number;
        }) => filterReports(where).slice(skip, skip + take),
      ),
      count: vi.fn(
        async ({
          where,
        }: {
          where?: Partial<Pick<BookFormatReport, 'status' | 'reason' | 'bookId'>>;
        }) => filterReports(where).length,
      ),
      findOne: vi.fn(
        async ({
          where,
        }: {
          where: Partial<Pick<BookFormatReport, 'id' | 'bookId' | 'chunkId' | 'reason' | 'status'>>;
        }) =>
          reports.find(
            (r) =>
              (where.id === undefined || r.id === where.id) &&
              (where.bookId === undefined || r.bookId === where.bookId) &&
              (where.chunkId === undefined || r.chunkId === where.chunkId) &&
              (where.reason === undefined || r.reason === where.reason) &&
              (where.status === undefined || r.status === where.status),
          ) ?? null,
      ),
      save: vi.fn(async (row: BookFormatReport) => {
        if (!row.id) {
          row.id = reports.length + 100;
          reports.push(row);
        }
        return row;
      }),
    } as unknown as Repository<BookFormatReport>;

    const storage: BookStorage = {
      strategy: 'local',
      persist: vi.fn(async () => 'stored.pdf'),
      remove: vi.fn(async () => undefined),
      resolveDownload: vi.fn(),
      getBuffer: vi.fn(async (key: string) => buffers.get(key) ?? null),
      getJson: vi.fn(async (key: string) => {
        if (key === 'reading/777/reading.json') {
          return {
            bookId: '777',
            pdfPages: 6,
            ocrPending: false,
            extractorVersion: 7,
            chunks: [
              { id: 'c-1-1', type: 'para', page: 1, offset: 0, text: 'Texto \uFFFD corrupto.', mood: 'espera', cues: [] },
            ],
          };
        }
        return null;
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [FormatReportsAdminController],
      providers: [
        BooksAdminService,
        { provide: getRepositoryToken(Book), useValue: booksRepo },
        { provide: getRepositoryToken(BookFormatReport), useValue: formatReportsRepo },
        { provide: BOOK_STORAGE, useValue: storage },
        { provide: SESSION_READER, useValue: new HeaderSessionReader() },
        { provide: APP_GUARD, useClass: RouteAuthGuard },
        { provide: APP_GUARD, useClass: RouteRolesGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer();

  it('requires admin role for all admin format report endpoints', async () => {
    await request(server()).get('/admin/format-reports').expect(401);
    await request(server())
      .get('/admin/format-reports')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .expect(403);
    await request(server())
      .patch('/admin/format-reports/10')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .send({ status: 'fixed' })
      .expect(403);
    await request(server())
      .get('/admin/format-reports/10/screenshot')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .expect(403);
  });

  it('lists open reports by default and supports status=all', async () => {
    const openRes = await request(server())
      .get('/admin/format-reports')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(openRes.body.total).toBe(1);
    expect(openRes.body.items[0]).toMatchObject({
      id: 10,
      bookTitle: 'Clean Code',
      reason: 'split_code',
      reportCount: 3,
      hasScreenshot: true,
      status: 'open',
      metadata: { platform: 'web', viewport: '1440x900' },
    });

    const allRes = await request(server())
      .get('/admin/format-reports?status=all')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(allRes.body.total).toBe(2);

    const pagedRes = await request(server())
      .get('/admin/format-reports?status=all&page=2&pageSize=1')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(pagedRes.body.offset).toBe(1);
    expect(pagedRes.body.limit).toBe(1);
    expect(pagedRes.body.items).toHaveLength(1);
    expect(pagedRes.body.items[0].id).toBe(11);
  });

  it('updates status and resolution metadata via PATCH', async () => {
    const res = await request(server())
      .patch('/admin/format-reports/10')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .send({ status: 'fixed', resolutionNote: 'Arreglado en extractor v7' })
      .expect(200);

    expect(res.body).toMatchObject({
      id: 10,
      status: 'fixed',
      resolvedBy: 'admin-1',
      resolutionNote: 'Arreglado en extractor v7',
    });
    expect(res.body.resolvedAt).toBeTruthy();
  });

  it('serves screenshot bytes with nosniff and returns 404 when absent', async () => {
    const shotRes = await request(server())
      .get('/admin/format-reports/10/screenshot')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(shotRes.headers['content-type']).toContain('image/png');
    expect(shotRes.headers['x-content-type-options']).toBe('nosniff');
    expect(shotRes.body.toString()).toBe('png-bytes');

    await request(server())
      .get('/admin/format-reports/11/screenshot')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(404);
  });

  it('audits reading documents deterministically and batches issues without duplicating', async () => {
    const first = await request(server())
      .post('/admin/format-reports/audit')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .send({ bookId: 777 })
      .expect(201);

    expect(first.body).toEqual({
      auditedBooks: 1,
      issuesFound: 1,
      reportsCreated: 1,
      reportsUpdated: 0,
      reportsAutoClosed: 0,
    });

    const second = await request(server())
      .post('/admin/format-reports/audit')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .send({ bookId: 777 })
      .expect(201);

    expect(second.body).toEqual({
      auditedBooks: 1,
      issuesFound: 1,
      reportsCreated: 0,
      reportsUpdated: 1,
      reportsAutoClosed: 0,
    });
  });

  it('authenticates via scoped IGNIT_TRIAGE_TOKEN for reports and book chunks', async () => {
    const prev = process.env.IGNIT_TRIAGE_TOKEN;
    const token = 'triage-secret-token-0123456789abcdef';
    process.env.IGNIT_TRIAGE_TOKEN = token;
    try {
      await request(server())
        .get('/admin/format-reports')
        .set('Authorization', 'Bearer wrong-token')
        .expect(401);

      const listRes = await request(server())
        .get('/admin/format-reports')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(listRes.body.total).toBe(1);

      const patchRes = await request(server())
        .patch('/admin/format-reports/10')
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'in_progress', resolutionNote: 'Triage MCP reviewing' })
        .expect(200);
      expect(patchRes.body.status).toBe('in_progress');

      const fixedRes = await request(server())
        .patch('/admin/format-reports/10')
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'fixed', resolutionNote: 'Fixed via MCP' })
        .expect(200);
      expect(fixedRes.body.resolvedBy).toBe('system:triage-mcp');

      const chunksRes = await request(server())
        .get('/admin/format-reports/books/777/chunks?page=1')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(chunksRes.body.bookId).toBe(777);
      expect(Array.isArray(chunksRes.body.chunks)).toBe(true);

      const telemetryRes = await request(server())
        .get('/admin/format-reports/telemetry')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(telemetryRes.body.latestAuditVersion).toBe('v2');
      expect(Array.isArray(telemetryRes.body.patternClusters)).toBe(true);

      const canaryRes = await request(server())
        .post('/admin/format-reports/canary')
        .set('Authorization', `Bearer ${token}`)
        .send({ bookId: 777, sampledPages: 5, defectsFound: 0, notes: 'Clean sample' })
        .expect(201);
      expect(canaryRes.body.bookId).toBe(777);
      expect(canaryRes.body.sampledPages).toBe(5);
    } finally {
      if (prev === undefined) delete process.env.IGNIT_TRIAGE_TOKEN;
      else process.env.IGNIT_TRIAGE_TOKEN = prev;
    }
  });
});
