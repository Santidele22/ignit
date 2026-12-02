import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Creates `format_audit_runs` for immutable Before→After quality score
 * traceability, `auditVersion` tracking, and Canary Deep-Scan hit rates.
 */
export class FormatAuditRuns1796100000000 implements MigrationInterface {
  name = 'FormatAuditRuns1796100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "format_audit_runs" (
        "id" SERIAL PRIMARY KEY,
        "bookId" integer NOT NULL,
        "actor" varchar(32) NOT NULL,
        "auditVersion" varchar(16) NOT NULL,
        "scoreBefore" double precision,
        "scoreAfter" double precision NOT NULL,
        "defectsBefore" integer,
        "defectsAfter" integer NOT NULL,
        "outlierCount" integer NOT NULL DEFAULT 0,
        "byRuleJson" text,
        "canarySampledPages" integer NOT NULL DEFAULT 0,
        "canaryDefectsFound" integer NOT NULL DEFAULT 0,
        "notes" text,
        "createdAt" timestamp NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_format_audit_runs_bookId" ON "format_audit_runs" ("bookId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_format_audit_runs_createdAt" ON "format_audit_runs" ("createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_format_audit_runs_createdAt"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_format_audit_runs_bookId"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "format_audit_runs"`);
  }
}
