import 'reflect-metadata';
import {
  ForbiddenException,
  INestApplication,
  NotFoundException,
  UnauthorizedException,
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
import { RouteAuthGuard } from '../auth/guards/route-auth.guard.js';
import { RouteRolesGuard } from '../auth/guards/route-roles.guard.js';
import {
  SESSION_READER,
  type RouteSession,
  type SessionReader,
} from '../auth/guards/session-reader.js';
import { BookKind } from '../common/enums/book-kind.enum.js';
import { ReadingStatus } from '../common/enums/reading-status.enum.js';
import { User } from '../users/entities/user.entity.js';
import { BooksController } from './books.controller.js';
import { BooksService } from './books.service.js';
import { Book } from './entities/book.entity.js';
import { DownloadEvent } from './entities/download-event.entity.js';
import { BookFormatReport } from './entities/format-report.entity.js';
import { ReadingState } from './entities/reading-state.entity.js';
import { BOOK_STORAGE, type BookStorage } from './storage/book-storage.js';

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

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 1,
    title: 'Design Patterns',
    author: 'GoF',
    description: 'Software design patterns.',
    status: ReadingStatus.READING,
    kind: BookKind.TECNICO,
    published: true,
    reviewStatus: 'approved',
    ownerId: 'owner-1',
    filePath: 'patterns.pdf',
    originalName: 'patterns.pdf',
    mimeType: 'application/pdf',
    ...overrides,
  } as Book;
}

describe('Book format reports (T4 / S4)', () => {
  let app: INestApplication<App>;
  let service: BooksService;
  let books: Book[];
  let reports: BookFormatReport[];

  beforeEach(async () => {
    books = [
      makeBook({ id: 1, published: true, reviewStatus: 'approved', ownerId: 'owner-1' }),
      makeBook({ id: 2, published: false, reviewStatus: 'pending', ownerId: 'owner-1' }),
    ];
    reports = [];

    const booksRepo = {
      findOne: vi.fn(async ({ where }: { where: { id?: number } }) =>
        books.find((b) => b.id === where.id) ?? null,
      ),
      find: vi.fn(async () => books),
      count: vi.fn(async () => books.length),
      create: vi.fn((dto: Partial<Book>) => ({ id: books.length + 1, ...dto })),
      save: vi.fn(async (book: Book) => book),
    } as unknown as Repository<Book>;

    const downloadEventsRepo = {} as Repository<DownloadEvent>;
    const readingStatesRepo = {} as Repository<ReadingState>;
    const usersRepo = {} as Repository<User>;
    const formatReportsRepo = {
      create: vi.fn((dto: Partial<BookFormatReport>) =>
        Object.assign(new BookFormatReport(), dto),
      ),
      findOne: vi.fn(
        async ({
          where,
        }: {
          where?: Partial<Pick<BookFormatReport, 'bookId' | 'chunkId' | 'reason' | 'status'>>;
        }) =>
          reports.find(
            (r) =>
              (where?.bookId === undefined || r.bookId === where.bookId) &&
              (where?.chunkId === undefined || r.chunkId === where.chunkId) &&
              (where?.reason === undefined || r.reason === where.reason) &&
              (where?.status === undefined || (r.status ?? 'open') === where.status),
          ) ?? null,
      ),
      save: vi.fn(async (row: BookFormatReport) => {
        const existingIndex = row.id ? reports.findIndex((r) => r.id === row.id) : -1;
        const saved = Object.assign(new BookFormatReport(), row, {
          id: row.id ?? reports.length + 1,
          excerpt: row.excerpt ?? null,
          status: row.status ?? 'open',
          reportCount: row.reportCount ?? 1,
          createdAt: row.createdAt ?? new Date('2026-11-28T15:00:00.000Z'),
          updatedAt: new Date('2026-11-28T15:00:00.000Z'),
        });
        if (existingIndex >= 0) {
          reports[existingIndex] = saved;
        } else {
          reports.push(saved);
        }
        return saved;
      }),
      find: vi.fn(async ({ where }: { where?: { bookId?: number } }) =>
        reports
          .filter((r) => (where?.bookId !== undefined ? r.bookId === where.bookId : true))
          .slice()
          .reverse(),
      ),
    } as unknown as Repository<BookFormatReport>;

    const putBuffer = vi.fn(async () => undefined);
    const storage: BookStorage = {
      strategy: 'local',
      persist: vi.fn(async () => 'stored.pdf'),
      remove: vi.fn(async () => undefined),
      resolveDownload: vi.fn(),
      putBuffer,
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [BooksController],
      providers: [
        BooksService,
        { provide: getRepositoryToken(Book), useValue: booksRepo },
        { provide: getRepositoryToken(DownloadEvent), useValue: downloadEventsRepo },
        { provide: getRepositoryToken(ReadingState), useValue: readingStatesRepo },
        { provide: getRepositoryToken(User), useValue: usersRepo },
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

    service = moduleRef.get(BooksService);
  });

  afterEach(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer();

  it('requires authentication (401) to submit a format report', async () => {
    await request(server())
      .post('/books/1/format-reports')
      .send({ chunkId: 'c-12-3', page: 12, reason: 'broken_layout' })
      .expect(401);

    expect(reports).toHaveLength(0);
  });

  it('returns 404 when reporting on an unreadable private book', async () => {
    await request(server())
      .post('/books/2/format-reports')
      .set('x-test-user', 'reader-2')
      .set('x-test-role', 'user')
      .send({ chunkId: 'c-3-1', page: 3, reason: 'ocr_noise' })
      .expect(404);

    expect(reports).toHaveLength(0);
  });

  it('validates payload and rejects invalid reports with 400', async () => {
    await request(server())
      .post('/books/1/format-reports')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .send({ chunkId: '', page: 0, excerpt: 'x'.repeat(401) })
      .expect(400);

    expect(reports).toHaveLength(0);
  });

  it('persists a valid format report (201) with default reason and returns summary envelope', async () => {
    const res = await request(server())
      .post('/books/1/format-reports')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .send({
        chunkId: 'c-12-3',
        page: 12,
        excerpt: 'Broken paragraph excerpt',
      })
      .expect(201);

    expect(res.body).toEqual({
      id: 1,
      bookId: 1,
      chunkId: 'c-12-3',
      page: 12,
      reason: 'broken_layout',
      status: 'open',
      reportCount: 1,
      hasScreenshot: false,
      createdAt: '2026-11-28T15:00:00.000Z',
    });

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      bookId: 1,
      userId: 'reader-1',
      chunkId: 'c-12-3',
      page: 12,
      reason: 'broken_layout',
      excerpt: 'Broken paragraph excerpt',
    });
  });

  it('restricts listing format reports to admins (401 anonymous, 403 non-admin, 200 admin)', async () => {
    await request(server())
      .post('/books/1/format-reports')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .send({
        chunkId: 'c-4-0',
        page: 4,
        reason: 'split_code',
        excerpt: 'fn main() {',
      })
      .expect(201);

    await request(server()).get('/books/1/format-reports').expect(401);

    await request(server())
      .get('/books/1/format-reports')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .expect(403);

    const listRes = await request(server())
      .get('/books/1/format-reports')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0]).toMatchObject({
      id: 1,
      bookId: 1,
      userId: 'reader-1',
      chunkId: 'c-4-0',
      page: 4,
      reason: 'split_code',
      excerpt: 'fn main() {',
    });
  });

  it('enforces auth, access, truncation, and admin checks at the service layer as well', async () => {
    await expect(
      service.createFormatReport(1, { chunkId: 'c-1-0', page: 1 }, null),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      service.createFormatReport(
        2,
        { chunkId: 'c-1-0', page: 1 },
        { id: 'other-user', role: 'user' },
      ),
    ).rejects.toThrow(NotFoundException);

    await service.createFormatReport(
      1,
      {
        chunkId: 'c-2-1',
        page: 2,
        reason: 'bad_heading',
        excerpt: 'a'.repeat(450),
      },
      { id: 'reader-9', role: 'user' },
    );

    expect(reports[0]?.excerpt).toHaveLength(400);

    await expect(
      service.listFormatReports(1, { id: 'reader-9', role: 'user' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.listFormatReports(999, { id: 'admin-1', role: 'admin' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('deduplicates open reports on (bookId, chunkId, reason) and stores valid screenshots', async () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const first = await request(server())
      .post('/books/1/format-reports')
      .set('x-test-user', 'reader-1')
      .send({
        chunkId: 'c-4-2',
        page: 4,
        reason: 'split_code',
        description: 'El bloque de código se cortó a la mitad',
        screenshotDataUrl: `data:image/png;base64,${tinyPngBase64}`,
        metadata: { platform: 'web', viewport: '1280x800' },
      })
      .expect(201);

    expect(first.body).toMatchObject({
      id: 1,
      bookId: 1,
      chunkId: 'c-4-2',
      reason: 'split_code',
      status: 'open',
      reportCount: 1,
      hasScreenshot: true,
    });

    const second = await request(server())
      .post('/books/1/format-reports')
      .set('x-test-user', 'reader-2')
      .send({
        chunkId: 'c-4-2',
        page: 4,
        reason: 'split_code',
      })
      .expect(201);

    expect(second.body.id).toBe(1);
    expect(second.body.reportCount).toBe(2);
    expect(reports).toHaveLength(1);
  });

  it('rejects invalid screenshot data URLs with 400', async () => {
    await request(server())
      .post('/books/1/format-reports')
      .set('x-test-user', 'reader-1')
      .send({
        chunkId: 'c-1-0',
        page: 1,
        screenshotDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      })
      .expect(400);
  });
});
