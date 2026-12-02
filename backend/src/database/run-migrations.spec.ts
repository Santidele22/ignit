import { describe, expect, it, vi } from 'vitest';
import type { DataSource, QueryRunner } from 'typeorm';
import { BaselineSchema1795900000000 } from './migrations/1795900000000-BaselineSchema.js';
import { FormatReportsBatch1796000000000 } from './migrations/1796000000000-FormatReportsBatch.js';
import { FormatAuditRuns1796100000000 } from './migrations/1796100000000-FormatAuditRuns.js';
import { runProdMigrations } from './run-migrations.js';

describe('Database migrations runner (T6)', () => {
  it('skips automatic migrations outside prod/postgres unless forced', async () => {
    const factory = vi.fn();
    const res = await runProdMigrations({
      isProdMode: false,
      isPostgres: false,
      dataSourceFactory: factory,
    });
    expect(res).toEqual({ ran: 0, skipped: true });
    expect(factory).not.toHaveBeenCalled();
  });

  it('initializes, runs migrations, and destroys DataSource in prod postgres mode', async () => {
    const initialize = vi.fn(async () => undefined);
    const runMigrations = vi.fn(async () => [{ name: 'BaselineSchema1795900000000' }]);
    const destroy = vi.fn(async () => undefined);

    const ds = { initialize, runMigrations, destroy } as unknown as DataSource;
    const res = await runProdMigrations({
      isProdMode: true,
      isPostgres: true,
      dataSourceFactory: () => ds,
    });

    expect(res).toEqual({ ran: 1, skipped: false });
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(runMigrations).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('propagates migration failure (fail-fast) and still destroys DataSource', async () => {
    const initialize = vi.fn(async () => undefined);
    const runMigrations = vi.fn(async () => {
      throw new Error('DDL syntax error');
    });
    const destroy = vi.fn(async () => undefined);

    const ds = { initialize, runMigrations, destroy } as unknown as DataSource;
    await expect(
      runProdMigrations({
        isProdMode: true,
        isPostgres: true,
        dataSourceFactory: () => ds,
      }),
    ).rejects.toThrow('DDL syntax error');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('BaselineSchema1795900000000 issues idempotent IF NOT EXISTS DDL including book_format_reports', async () => {
    const queries: string[] = [];
    const qr = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
      }),
    } as unknown as QueryRunner;

    await new BaselineSchema1795900000000().up(qr);
    const joined = queries.join('\n');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS "books"');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS "reading_states"');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS "book_format_reports"');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS "licenses"');
    expect(joined).toContain('ADD COLUMN IF NOT EXISTS "igbPath"');
  });

  it('FormatReportsBatch1796000000000 issues idempotent ADD COLUMN IF NOT EXISTS DDL', async () => {
    const queries: string[] = [];
    const qr = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
      }),
    } as unknown as QueryRunner;

    await new FormatReportsBatch1796000000000().up(qr);
    const joined = queries.join('\n');
    expect(joined).toContain('ADD COLUMN IF NOT EXISTS "status"');
    expect(joined).toContain('ADD COLUMN IF NOT EXISTS "screenshotKey"');
    expect(joined).toContain('ADD COLUMN IF NOT EXISTS "reportCount"');
    expect(joined).toContain('IDX_book_format_reports_status');
  });

  it('FormatAuditRuns1796100000000 creates format_audit_runs idempotently', async () => {
    const queries: string[] = [];
    const qr = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
      }),
    } as unknown as QueryRunner;

    await new FormatAuditRuns1796100000000().up(qr);
    const joined = queries.join('\n');
    expect(joined).toContain('CREATE TABLE IF NOT EXISTS "format_audit_runs"');
    expect(joined).toContain('IDX_format_audit_runs_bookId');
  });
});
