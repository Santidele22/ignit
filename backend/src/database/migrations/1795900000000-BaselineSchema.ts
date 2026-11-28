import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Idempotent baseline & additive schema migration for Ignit PostgreSQL prod.
 * Safe to run on both a fresh database and an existing Neon prod instance.
 */
export class BaselineSchema1795900000000 implements MigrationInterface {
  name = 'BaselineSchema1795900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user" (
        "id" text PRIMARY KEY,
        "name" text NOT NULL,
        "email" text UNIQUE NOT NULL,
        "emailVerified" boolean NOT NULL DEFAULT false,
        "role" text
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "books" (
        "id" SERIAL PRIMARY KEY,
        "title" text NOT NULL,
        "author" text NOT NULL,
        "description" text NOT NULL,
        "status" varchar(20) NOT NULL,
        "kind" varchar(20) NOT NULL DEFAULT 'no_tecnico',
        "review" text,
        "published" boolean NOT NULL DEFAULT false,
        "filePath" text,
        "originalName" text,
        "filePages" integer,
        "fileSize" bigint,
        "fileHash" varchar(64),
        "mimeType" text,
        "contentTier" varchar(24) NOT NULL DEFAULT 'private_user',
        "contentHash" varchar(64),
        "igbPath" text,
        "igbSize" integer,
        "coverUrl" text,
        "publisher" text,
        "translator" text,
        "illustrator" text,
        "isbn" varchar(32),
        "license" text,
        "ctaLabel" varchar(120),
        "ctaUrl" text,
        "readsStartedCount" integer NOT NULL DEFAULT 0,
        "offlineDownloadsCount" integer NOT NULL DEFAULT 0,
        "ctaClicksCount" integer NOT NULL DEFAULT 0,
        "reviewStatus" varchar(20) NOT NULL DEFAULT 'pending',
        "reviewNote" text,
        "reviewedBy" text,
        "reviewedAt" timestamp,
        "aiSafety" varchar(10),
        "aiQuality" integer,
        "aiNotes" text,
        "aiStatus" varchar(10),
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        "deletedAt" timestamp,
        "ownerId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "contentTier" varchar(24) NOT NULL DEFAULT 'private_user'`);
    await queryRunner.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "contentHash" varchar(64)`);
    await queryRunner.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "igbPath" text`);
    await queryRunner.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "igbSize" integer`);
    await queryRunner.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "deletedAt" timestamp`);

    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_kind" ON "books" ("kind")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_published" ON "books" ("published")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_fileHash" ON "books" ("fileHash")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_contentTier" ON "books" ("contentTier")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_contentHash" ON "books" ("contentHash")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_reviewStatus" ON "books" ("reviewStatus")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_books_ownerId" ON "books" ("ownerId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "reading_states" (
        "id" SERIAL PRIMARY KEY,
        "userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
        "bookId" integer NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
        "progressJson" text,
        "marksJson" text,
        "wordsJson" text,
        "status" varchar(20) NOT NULL DEFAULT 'queued',
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_reading_states_user_book" UNIQUE ("userId", "bookId")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "download_events" (
        "id" SERIAL PRIMARY KEY,
        "ip" text NOT NULL,
        "bookId" integer NOT NULL,
        "createdAt" timestamp NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "book_format_reports" (
        "id" SERIAL PRIMARY KEY,
        "bookId" integer NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
        "userId" text NOT NULL,
        "chunkId" varchar(64) NOT NULL,
        "page" integer NOT NULL,
        "reason" varchar(64) NOT NULL DEFAULT 'broken_layout',
        "excerpt" text,
        "description" text,
        "screenshotKey" varchar(255),
        "screenshotMime" varchar(64),
        "metadata" text,
        "status" varchar(32) NOT NULL DEFAULT 'open',
        "reportCount" integer NOT NULL DEFAULT 1,
        "resolvedAt" timestamp,
        "resolvedBy" text,
        "resolutionNote" text,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_book_format_reports_bookId" ON "book_format_reports" ("bookId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_book_format_reports_userId" ON "book_format_reports" ("userId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_book_format_reports_status" ON "book_format_reports" ("status")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "devices" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" text NOT NULL,
        "platform" varchar(32) NOT NULL,
        "name" varchar(120) NOT NULL,
        "publicKeyPem" text NOT NULL,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "lastSeenAt" timestamp NOT NULL,
        "revokedAt" timestamp
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_devices_userId" ON "devices" ("userId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "licenses" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" text NOT NULL,
        "bookId" integer NOT NULL,
        "deviceId" text NOT NULL,
        "wrappedCek" text NOT NULL,
        "issuedAt" timestamp NOT NULL DEFAULT now(),
        "expiresAt" timestamp,
        "revokedAt" timestamp,
        "signature" varchar(128) NOT NULL,
        CONSTRAINT "UQ_licenses_user_book_device" UNIQUE ("userId", "bookId", "deviceId")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_licenses_userId" ON "licenses" ("userId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_licenses_bookId" ON "licenses" ("bookId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_licenses_deviceId" ON "licenses" ("deviceId")`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "book_entitlements" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" text NOT NULL,
        "bookId" integer NOT NULL,
        "grantedAt" timestamp NOT NULL DEFAULT now(),
        "expiresAt" timestamp,
        "revokedAt" timestamp,
        CONSTRAINT "UQ_book_entitlements_user_book" UNIQUE ("userId", "bookId")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_book_entitlements_userId" ON "book_entitlements" ("userId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_book_entitlements_bookId" ON "book_entitlements" ("bookId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "book_format_reports"`);
  }
}
