import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Book } from './book.entity.js';

export const DEFAULT_FORMAT_REPORT_REASON = 'broken_layout' as const;
export const FORMAT_REPORT_EXCERPT_MAX_LENGTH = 400;

export const FORMAT_REPORT_REASONS = [
  'broken_layout',
  'ocr_noise',
  'split_code',
  'bad_heading',
  'other',
] as const;

export type FormatReportReason = (typeof FORMAT_REPORT_REASONS)[number];

/**
 * Lightweight reader telemetry flagging formatting or extraction issues on a
 * specific chunk/page inside Vigilia (`POST /books/:id/format-reports`).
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

  @CreateDateColumn()
  createdAt: Date;
}
