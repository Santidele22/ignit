import { Logger } from '@nestjs/common';
import { pathToFileURL } from 'node:url';
import type { DataSource } from 'typeorm';
import { dbMode, postgresBacked } from '../config/db-mode.js';
import { createMigrationsDataSource } from './data-source.js';

const logger = new Logger('DatabaseMigrations');

export interface RunMigrationsOptions {
  force?: boolean;
  showOnly?: boolean;
  isProdMode?: boolean;
  isPostgres?: boolean;
  dataSourceFactory?: () => DataSource;
}

/**
 * Runs pending TypeORM migrations automatically before production server boot
 * (or when invoked manually via `pnpm run migration:run`). Fails fast if any
 * migration throws so the server never boots with a broken schema.
 */
export async function runProdMigrations(
  options: RunMigrationsOptions = {},
): Promise<{ ran: number; skipped: boolean; pending?: boolean }> {
  const isProdMode = options.isProdMode ?? dbMode === 'prod';
  const isPostgres = options.isPostgres ?? postgresBacked;
  const force = options.force ?? false;

  if (!force && (!isProdMode || !isPostgres)) {
    return { ran: 0, skipped: true };
  }

  const ds = (options.dataSourceFactory ?? (() => createMigrationsDataSource()))();
  await ds.initialize();
  try {
    if (options.showOnly) {
      const pending = await ds.showMigrations();
      logger.log(`Pending migrations check: ${pending ? 'pending migrations exist' : 'up to date'}`);
      return { ran: 0, skipped: false, pending };
    }
    const executed = await ds.runMigrations();
    logger.log(
      executed.length > 0
        ? `Applied ${executed.length} migration(s): ${executed.map((m) => m.name).join(', ')}`
        : 'Database schema is up to date (0 pending migrations).',
    );
    return { ran: executed.length, skipped: false };
  } finally {
    await ds.destroy();
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  await import('../config/bootstrap-env.js');
  const showOnly = process.argv.includes('--show');
  runProdMigrations({ force: true, showOnly })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Database migration failed:', err);
      process.exit(1);
    });
}
