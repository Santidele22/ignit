import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity.js';
import { BooksAdminController } from './admin/books-admin.controller.js';
import { AiStyleReferenceController } from './admin/ai-style-reference.controller.js';
import { FormatReportsAdminController } from './admin/format-reports-admin.controller.js';
import { BooksAdminService } from './admin/books-admin.service.js';
import { VigiliaAutoTriageController } from './admin/vigilia-auto-triage.controller.js';
import { VigiliaAutoTriageService } from './admin/vigilia-auto-triage.service.js';
import { DailyCatalogController } from './catalog/daily-catalog.controller.js';
import { DailyCatalogService } from './catalog/daily-catalog.service.js';
import { BooksController } from './books.controller.js';
import { BooksService } from './books.service.js';
import { Book } from './entities/book.entity.js';
import { DownloadEvent } from './entities/download-event.entity.js';
import { BookFormatReport } from './entities/format-report.entity.js';
import { FormatAuditRun } from './entities/format-audit-run.entity.js';
import { ReadingState } from './entities/reading-state.entity.js';
import { BookOwnerGuard } from './guards/book-owner.guard.js';
import { BOOK_STORAGE, createBookStorage } from './storage/book-storage.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Book,
      DownloadEvent,
      ReadingState,
      User,
      BookFormatReport,
      FormatAuditRun,
    ]),
  ],
  controllers: [
    BooksController,
    BooksAdminController,
    AiStyleReferenceController,
    FormatReportsAdminController,
    VigiliaAutoTriageController,
    DailyCatalogController,
  ],
  providers: [
    BooksService,
    BooksAdminService,
    VigiliaAutoTriageService,
    DailyCatalogService,
    BookOwnerGuard,
    {
      provide: BOOK_STORAGE,
      useFactory: () => createBookStorage(process.env),
    },
  ],
  exports: [BOOK_STORAGE],
})
export class BooksModule {}
