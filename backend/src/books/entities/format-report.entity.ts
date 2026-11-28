import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Book } from './book.entity.js';

export const DEFAULT_FORMAT_REPORT_REASON = 'broken_layout' as const;
export const FORMAT_REPORT_EXCERPT_MAX_LENGTH = 400;
export const FORMAT_REPORT_DESCRIPTION_MAX_LENGTH = 2000;
export const FORMAT_REPORT_RESOLUTION_NOTE_MAX_LENGTH = 1000;
export const FORMAT_REPORT_SCREENSHOT_MAX_BYTES = 600 * 1024;
export const FORMAT_REPORT_METADATA_MAX_LENGTH = 2000;

export const FORMAT_REPORT_REASONS = [
  'broken_layout',
  'ocr_noise',
  'split_code',
  'bad_heading',
  'missing_content',
  'other',
] as const;

export type FormatReportReason = (typeof FORMAT_REPORT_REASONS)[number];

export const FORMAT_REPORT_STATUSES = [
  'open',
  'in_progress',
  'fixed',
  'wontfix',
] as const;

export type FormatReportStatus = (typeof FORMAT_REPORT_STATUSES)[number];

/**
 * Reader-submitted (and future automated) telemetry flagging formatting,
 * layout, or extraction issues on a specific chunk/page inside Vigilia
 * (`POST /books/:id/format-reports`), triaged in `/admin`.
 */
@Entity('book_format_reports')
export class BookFormatReport {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int' })
  bookId: number;

  @ManyToOne(() => Book, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'bookId' })
  book?: Book | null;

  @Index()
  @Column({ type: 'text' })
  userId: string;

  @Column({ type: 'varchar', length: 64 })
  chunkId: string;

  @Column({ type: 'int' })
  page: number;

  @Column({ type: 'varchar', length: 64 })
  reason: string;

  @Column({ type: 'text', nullable: true })
  excerpt?: string | null;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  screenshotKey?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  screenshotMime?: string | null;

  @Column({ type: 'text', nullable: true })
  metadata?: string | null;

  @Index()
  @Column({ type: 'varchar', length: 32, default: 'open' })
  status: FormatReportStatus;

  @Column({ type: 'int', default: 1 })
  reportCount: number;

  @Column({ type: Date, nullable: true })
  resolvedAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  resolvedBy?: string | null;

  @Column({ type: 'text', nullable: true })
  resolutionNote?: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
