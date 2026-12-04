import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PoolClientLike } from './types.js';

const SOURCE_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../migrations/', import.meta.url));
const BUILT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../migrations/', import.meta.url));

const MIGRATION_LOCK_NAMESPACE = 1_934_793_174;
const MIGRATION_LOCK_KEY = 1;

const JOURNAL_PATH = ['meta', '_journal.json'] as const;
const MIGRATION_TAG_PATTERN = /^[A-Za-z0-9_-]+$/;
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

export interface JournalMigration {
  readonly tag: string;
  readonly when: number;
  readonly hash: string;
  readonly statements: readonly string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function defaultMigrationsFolder(): string {
  for (const candidate of [BUILT_MIGRATIONS_FOLDER, SOURCE_MIGRATIONS_FOLDER]) {
    if (existsSync(candidate)) return candidate;
  }
  return SOURCE_MIGRATIONS_FOLDER;
}

/**
 * Reads one Drizzle migrations folder and describes every journaled migration
 * the same way Drizzle records it: SHA-256 of the raw SQL file, with statements
 * split on Drizzle's breakpoint marker. Tags are validated so a journal cannot
 * reference a path outside the folder.
 */
export function readJournalMigrations(migrationsFolder: string): readonly JournalMigration[] {
  const journalPath = join(migrationsFolder, ...JOURNAL_PATH);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(journalPath, 'utf8')) as unknown;
  } catch {
    throw new Error('Invalid migration journal.');
  }

  if (!isObject(parsed) || !Array.isArray(parsed.entries)) {
    throw new Error('Invalid migration journal.');
  }

  return parsed.entries.map((entry: unknown) => {
    const tag = isObject(entry) ? entry.tag : undefined;
    const when = isObject(entry) ? entry.when : undefined;

    if (
      typeof tag !== 'string' ||
      !MIGRATION_TAG_PATTERN.test(tag) ||
      typeof when !== 'number' ||
      !Number.isFinite(when)
    ) {
      throw new Error('Invalid migration journal entry.');
    }

    let contents: string;
    try {
      contents = readFileSync(join(migrationsFolder, `${tag}.sql`), 'utf8');
    } catch {
      throw new Error(`Migration file is unavailable for tag "${tag}".`);
    }

    return {
      tag,
      when,
      hash: createHash('sha256').update(contents).digest('hex'),
      statements: contents.split(STATEMENT_BREAKPOINT),
    };
  });
}

export async function withMigrationAdvisoryLock<T>(
  client: PoolClientLike,
  operation: () => Promise<T>,
): Promise<T> {
  const lockValues = [MIGRATION_LOCK_NAMESPACE, MIGRATION_LOCK_KEY] as const;
  await client.query('SELECT pg_advisory_lock($1, $2)', lockValues);

  try {
    return await operation();
  } finally {
    await client.query('SELECT pg_advisory_unlock($1, $2)', lockValues);
  }
}

function firstRow(result: unknown): unknown {
  if (Array.isArray(result)) return result[0];
  if (typeof result === 'object' && result !== null && 'rows' in result) {
    const rows = (result as { rows?: readonly unknown[] }).rows;
    return rows?.[0];
  }
  return undefined;
}

function allRows(result: unknown): readonly unknown[] {
  if (Array.isArray(result)) return result;
  if (isObject(result) && Array.isArray(result.rows)) return result.rows;
  return [];
}

export async function countAppliedMigrations(client: PoolClientLike): Promise<number> {
  let result: unknown;
  try {
    result = await client.query(
      'SELECT count(*)::int AS count FROM "drizzle"."__drizzle_migrations"',
    );
  } catch {
    return 0;
  }

  const row = firstRow(result);
  if (typeof row !== 'object' || row === null || !('count' in row)) return 0;

  const count = (row as { count?: unknown }).count;
  if (typeof count === 'number' && Number.isInteger(count)) return count;
  if (typeof count === 'string' && /^\d+$/.test(count)) return Number(count);
  return 0;
}

async function readAppliedMigrationHashes(client: PoolClientLike): Promise<ReadonlySet<string>> {
  const result = await client.query('SELECT hash FROM "drizzle"."__drizzle_migrations"');
  const hashes = new Set<string>();

  for (const row of allRows(result)) {
    if (isObject(row) && typeof row.hash === 'string') hashes.add(row.hash);
  }

  return hashes;
}

async function readLatestMigrationTime(client: PoolClientLike): Promise<number> {
  const result = await client.query(
    'SELECT max(created_at) AS latest FROM "drizzle"."__drizzle_migrations"',
  );
  const row = firstRow(result);
  if (!isObject(row)) return 0;

  const latest = row.latest;
  if (typeof latest === 'number' && Number.isFinite(latest)) return latest;
  if (typeof latest === 'string' && /^\d+$/.test(latest)) return Number(latest);
  return 0;
}

/**
 * Applies migrations that Drizzle's timestamp-based runner skipped.
 *
 * Drizzle only compares a migration's journal timestamp with the single latest
 * `drizzle.__drizzle_migrations` row, so a migration inserted into history
 * before the latest applied migration is treated as already covered. That is
 * exactly what happens to the v0.2.0 core audit migration on a v0.1.0 database.
 *
 * Missing files are applied in journal order and recorded with a `created_at`
 * later than the current maximum, keeping the shared history monotonic so
 * Drizzle never re-applies them and future migrations still run.
 */
export async function applyMissingMigrations(
  client: PoolClientLike,
  migrationsFolder: string,
): Promise<number> {
  const expected = readJournalMigrations(migrationsFolder);
  if (expected.length === 0) return 0;

  const applied = await readAppliedMigrationHashes(client);
  const missing = expected.filter((migration) => !applied.has(migration.hash));
  if (missing.length === 0) return 0;

  let createdAt = await readLatestMigrationTime(client);

  await client.query('BEGIN');
  try {
    for (const migration of missing) {
      for (const statement of migration.statements) {
        if (statement.trim() === '') continue;
        await client.query(statement);
      }

      createdAt += 1;
      await client.query(
        'INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)',
        [migration.hash, createdAt],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  const appliedAfter = await readAppliedMigrationHashes(client);
  if (expected.some((migration) => !appliedAfter.has(migration.hash))) {
    throw new Error('Database migration did not apply all expected migrations.');
  }

  return missing.length;
}
