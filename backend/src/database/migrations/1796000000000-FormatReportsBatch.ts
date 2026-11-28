import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Extends `book_format_reports` with triage status, deduplication counter,
 * user description, screenshot object key, and client context metadata so
 * reports can be batched and resolved continuously in `/admin`.
 */
export class FormatReportsBatch1796000000000 implements MigrationInterface {
  name = 'FormatReportsBatch1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "description" text`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "screenshotKey" varchar(255)`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "screenshotMime" varchar(64)`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "metadata" text`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "status" varchar(32) NOT NULL DEFAULT 'open'`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "reportCount" integer NOT NULL DEFAULT 1`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "resolvedAt" timestamp`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "resolvedBy" text`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "resolutionNote" text`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" ADD COLUMN IF NOT EXISTS "updatedAt" timestamp NOT NULL DEFAULT now()`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_book_format_reports_status" ON "book_format_reports" ("status")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_book_format_reports_status"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "updatedAt"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "resolutionNote"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "resolvedBy"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "resolvedAt"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "reportCount"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "status"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "metadata"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "screenshotMime"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "screenshotKey"`);
    await queryRunner.query(`ALTER TABLE "book_format_reports" DROP COLUMN IF EXISTS "description"`);
  }
}
