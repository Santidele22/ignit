import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type FormatAuditRunActor =
  | 'ingest'
  | 'normalizer'
  | 'mcp-auto-triage'
  | 'backend-cron'
  | 'admin'
  | 'canary';

/**
 * Immutable Before→After traceability ledger for every audit, re-extraction,
 * chunk patch, or Canary Deep-Scan executed on a book.
 */
@Entity({ name: 'format_audit_runs' })
export class FormatAuditRun {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index()
  @Column({ type: 'integer' })
  bookId!: number;

  @Column({ type: 'varchar', length: 32 })
  actor!: FormatAuditRunActor;

  @Column({ type: 'varchar', length: 16 })
  auditVersion!: string;

  @Column({ type: 'double precision', nullable: true })
  scoreBefore!: number | null;

  @Column({ type: 'double precision' })
  scoreAfter!: number;

  @Column({ type: 'integer', nullable: true })
  defectsBefore!: number | null;

  @Column({ type: 'integer' })
  defectsAfter!: number;

  @Column({ type: 'integer', default: 0 })
  outlierCount!: number;

  @Column({ type: 'text', nullable: true })
  byRuleJson!: string | null;

  @Column({ type: 'integer', default: 0 })
  canarySampledPages!: number;

  @Column({ type: 'integer', default: 0 })
  canaryDefectsFound!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Index()
  @CreateDateColumn()
  createdAt!: Date;
}
