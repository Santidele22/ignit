import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import JSZip from 'jszip';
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
import { BookKind } from '../../common/enums/book-kind.enum.js';
import { User } from '../../users/entities/user.entity.js';
import { Book } from '../entities/book.entity.js';
import { BOOK_STORAGE, type BookStorage } from '../storage/book-storage.js';
import { DailyCatalogController } from './daily-catalog.controller.js';
import { DailyCatalogService } from './daily-catalog.service.js';
import { inferBookKindFromSubjects, normalizeBookKey } from './daily-catalog.sources.js';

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

async function buildSampleEpub(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>El Principito</dc:title>
    <dc:creator>Antoine de Saint-Exupéry</dc:creator>
    <dc:language>es</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
  );
  const paragraphs = Array.from(
    { length: 12 },
    (_, i) => `<p>Párrafo número ${i + 1} con texto literario suficiente para pasar la auditoría de calidad.</p>`,
  ).join('\n');
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cap 1</title></head><body><h1>Capítulo I</h1>${paragraphs}</body></html>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('DailyCatalogController & DailyCatalogService', () => {
  let app: INestApplication<App>;
  let service: DailyCatalogService;
  let books: Book[];
  let storedBuffers: Map<string, Buffer>;
  const origCronSecret = process.env.CRON_SECRET;

  beforeEach(async () => {
    process.env.CRON_SECRET = 'test-cron-secret-123';
    books = [
      {
        id: 1,
        title: 'Existing Book',
        author: 'Known Author',
        fileHash: 'existing-hash',
      } as Book,
    ];
    storedBuffers = new Map();

    const booksRepo = {
      find: vi.fn(async () => books),
      create: vi.fn((dto: Partial<Book>) => ({ ...dto }) as Book),
      save: vi.fn(async (row: Book) => {
        if (!row.id) {
          row.id = books.length + 1;
          books.push(row);
        }
        return row;
      }),
    } as unknown as Repository<Book>;

    const usersRepo = {
      findOne: vi.fn(async () => ({ id: 'admin-1', role: 'admin' }) as User),
    } as unknown as Repository<User>;

    const storage: BookStorage = {
      strategy: 'local',
      persist: vi.fn(async () => 'stored.epub'),
      remove: vi.fn(async () => undefined),
      resolveDownload: vi.fn(),
      putBuffer: vi.fn(async (key: string, data: Buffer) => {
        storedBuffers.set(key, data);
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [DailyCatalogController],
      providers: [
        DailyCatalogService,
        { provide: getRepositoryToken(Book), useValue: booksRepo },
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: BOOK_STORAGE, useValue: storage },
        { provide: SESSION_READER, useValue: new HeaderSessionReader() },
        { provide: APP_GUARD, useClass: RouteAuthGuard },
        { provide: APP_GUARD, useClass: RouteRolesGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    service = moduleRef.get(DailyCatalogService);
  });

  afterEach(async () => {
    process.env.CRON_SECRET = origCronSecret;
    await app.close();
  });

  const server = () => app.getHttpServer();

  it('infers book kinds and normalizes title/author keys', () => {
    expect(inferBookKindFromSubjects(['Computer Science', 'Algorithms'])).toBe(BookKind.TECNICO);
    expect(inferBookKindFromSubjects(['Stoic Philosophy'])).toBe(BookKind.FILOSOFIA);
    expect(inferBookKindFromSubjects(['Fiction'])).toBe(BookKind.NO_TECNICO);
    expect(inferBookKindFromSubjects(['Fiction'], 'pt')).toBe(BookKind.LETRAS);
    expect(inferBookKindFromSubjects(['Portuguese Grammar'])).toBe(BookKind.LETRAS);
    expect(normalizeBookKey('Árboles, Vol. 1', 'José Pérez')).toBe('arboles vol 1::jose perez');
  });

  it('rejects unauthorized callers and allows valid x-cron-secret or admin session', async () => {
    await request(server()).post('/admin/catalog/daily-ingest').send({}).expect(401);
    await request(server())
      .post('/admin/catalog/daily-ingest')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .send({})
      .expect(403);

    const spy = vi.spyOn(service, 'ingestDailyBooks').mockResolvedValueOnce({
      requested: 5,
      ingestedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      books: [],
    });

    await request(server())
      .post('/admin/catalog/daily-ingest')
      .set('x-cron-secret', 'test-cron-secret-123')
      .send({ count: 5 })
      .expect(201);

    expect(spy).toHaveBeenCalledWith({ count: 5, languages: undefined });
  });

  it('requires an admin session for the ingest history endpoint and returns grouped days', async () => {
    await request(server()).get('/admin/catalog/daily-ingest/history').expect(401);
    await request(server())
      .get('/admin/catalog/daily-ingest/history')
      .set('x-test-user', 'reader-1')
      .set('x-test-role', 'user')
      .expect(403);

    const spy = vi.spyOn(service, 'ingestHistory').mockResolvedValueOnce({
      days: [
        {
          day: '2026-12-01',
          books: [
            {
              id: 90,
              title: 'Orgullo y Prejuicio',
              author: 'Jane Austen',
              published: true,
              reviewedAt: '2026-12-01T14:00:05.000Z',
            },
          ],
        },
      ],
      total: 1,
    });

    const res = await request(server())
      .get('/admin/catalog/daily-ingest/history')
      .set('x-test-user', 'admin-1')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(spy).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      days: [expect.objectContaining({ day: '2026-12-01' })],
      total: 1,
    });
    expect(res.body.days[0].books[0]).toMatchObject({
      id: 90,
      title: 'Orgullo y Prejuicio',
    });
  });

  it('ingestHistory groups recent auto-ingested books by day and keeps retired ones', async () => {
    const historyRepo = {
      find: vi.fn(async () => [
        {
          id: 90,
          title: 'Orgullo y Prejuicio',
          author: 'Jane Austen',
          published: true,
          reviewNote: 'Ingesta automática diaria (1342)',
          reviewedAt: new Date('2026-12-01T14:00:05.000Z'),
        },
        {
          id: 91,
          title: 'Retirado Ayer',
          author: 'Anónimo',
          published: false,
          reviewNote: 'Ingesta automática diaria (11)',
          reviewedAt: new Date('2026-11-30T14:00:05.000Z'),
        },
        {
          id: 92,
          title: 'Fuera de ventana',
          author: 'Viejo',
          published: true,
          reviewNote: 'Ingesta automática diaria (22)',
          reviewedAt: new Date('2026-10-01T14:00:05.000Z'),
        },
      ]),
    } as unknown as Repository<Book>;

    const historyModule = await Test.createTestingModule({
      controllers: [DailyCatalogController],
      providers: [
        DailyCatalogService,
        { provide: getRepositoryToken(Book), useValue: historyRepo },
        { provide: getRepositoryToken(User), useValue: {
          findOne: vi.fn(async () => null),
        } as unknown as Repository<User> },
        { provide: BOOK_STORAGE, useValue: { strategy: 'local' } as unknown as BookStorage },
        { provide: SESSION_READER, useValue: new HeaderSessionReader() },
        { provide: APP_GUARD, useClass: RouteAuthGuard },
        { provide: APP_GUARD, useClass: RouteRolesGuard },
      ],
    }).compile();

    const historyApp = historyModule.createNestApplication();
    historyApp.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await historyApp.init();

    try {
      const res = await request(historyApp.getHttpServer())
        .get('/admin/catalog/daily-ingest/history?days=14')
        .set('x-test-user', 'admin-1')
        .set('x-test-role', 'admin')
        .expect(200);

      expect(res.body.total).toBe(2);
      expect(res.body.days).toHaveLength(2);
      expect(res.body.days[0].day).toBe('2026-12-01');
      expect(res.body.days[1].books[0]).toMatchObject({ id: 91, published: false });
    } finally {
      await historyApp.close();
    }
  });

  it('deduplicates existing titles and ingests valid public-domain EPUBs as IGB1', async () => {
    const epubBuf = await buildSampleEpub();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(epubBuf), { status: 200 })) as unknown as typeof fetch;

    const result = await service.ingestDailyBooks({
      count: 5,
      fetchImpl: fetchMock,
      candidatesOverride: [
        {
          externalId: 'gutendex:0',
          title: 'Existing Book',
          author: 'Known Author',
          description: 'Duplicate',
          epubUrl: 'https://example.test/dup.epub',
          coverUrl: null,
          license: 'Public Domain',
          publisher: 'Project Gutenberg',
          kind: BookKind.NO_TECNICO,
          language: 'es',
        },
        {
          externalId: 'gutendex:99',
          title: 'El Principito',
          author: 'Antoine de Saint-Exupéry',
          description: 'Clásico',
          epubUrl: 'https://example.test/principito.epub',
          coverUrl: 'https://example.test/cover.jpg',
          license: 'Public Domain',
          publisher: 'Project Gutenberg',
          kind: BookKind.NO_TECNICO,
          language: 'es',
        },
      ],
    });

    expect(result.skippedCount).toBe(1);
    expect(result.ingestedCount).toBe(1);
    expect(result.books[0]).toMatchObject({
      title: 'El Principito',
      kind: BookKind.NO_TECNICO,
      externalId: 'gutendex:99',
    });
    expect(books).toHaveLength(2);
    expect(books[1]).toMatchObject({
      published: true,
      reviewStatus: 'approved',
      contentTier: 'public_open',
      license: 'Public Domain',
    });
    expect(storedBuffers.size).toBe(1);
  });
});
