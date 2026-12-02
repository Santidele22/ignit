import { DataSource } from 'typeorm';
import { ensureVerifyFullSslMode, POSTGRES_POOL_EXTRA } from '../config/database.config.js';
import { BaselineSchema1795900000000 } from './migrations/1795900000000-BaselineSchema.js';
import { FormatReportsBatch1796000000000 } from './migrations/1796000000000-FormatReportsBatch.js';
import { FormatAuditRuns1796100000000 } from './migrations/1796100000000-FormatAuditRuns.js';

export const DOMAIN_MIGRATIONS = [
  BaselineSchema1795900000000,
  FormatReportsBatch1796000000000,
  FormatAuditRuns1796100000000,
];

export function createMigrationsDataSource(
  env: NodeJS.ProcessEnv = process.env,
): DataSource {
  const rawUrl = env.DATABASE_URL_UNPOOLED?.trim() || env.DATABASE_URL?.trim();
  if (!rawUrl) {
    throw new Error('DATABASE_URL_UNPOOLED or DATABASE_URL is required for PostgreSQL migrations.');
  }

  return new DataSource({
    type: 'postgres',
    url: ensureVerifyFullSslMode(rawUrl),
    migrations: DOMAIN_MIGRATIONS,
    synchronize: false,
    extra: { ...POSTGRES_POOL_EXTRA },
  });
}
