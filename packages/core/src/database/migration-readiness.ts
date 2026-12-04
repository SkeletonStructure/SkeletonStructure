import { sql } from 'drizzle-orm';

import type { ReadinessCheck } from '../api/types.js';
import { readJournalMigrations } from './migrations.js';
import type { Database } from './types.js';

const PENDING_REASON = 'MIGRATIONS_PENDING';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Computes the SHA-256 hashes Drizzle records for each SQL migration in the
 * supplied folders. No migration file is modified or executed here.
 */
export function readExpectedMigrationHashes(
  migrationsFolders: readonly string[],
): readonly string[] {
  const hashes = new Set<string>();

  for (const folder of migrationsFolders) {
    for (const migration of readJournalMigrations(folder)) {
      hashes.add(migration.hash);
    }
  }

  return [...hashes];
}

function resultRows(result: unknown): readonly unknown[] {
  if (Array.isArray(result)) return result;
  if (isObject(result) && Array.isArray(result.rows)) return result.rows;
  return [];
}

async function readAppliedMigrationHashes(database: Database): Promise<ReadonlySet<string>> {
  const result: unknown = await database.db.execute(
    sql`SELECT hash FROM "drizzle"."__drizzle_migrations"`,
  );

  const hashes = new Set<string>();
  for (const row of resultRows(result)) {
    if (isObject(row) && typeof row.hash === 'string') hashes.add(row.hash);
  }
  return hashes;
}

export interface MigrationReadinessOptions {
  readonly database: Database;
  /** Explicit migration folders owned by the application and its modules. */
  readonly migrationsFolders: readonly string[];
  readonly checkId?: string;
}

/**
 * Builds an opt-in readiness check that fails closed when the database has not
 * applied every expected migration. Results expose only a fixed reason code.
 */
export function createMigrationReadinessCheck(options: MigrationReadinessOptions): ReadinessCheck {
  const expected = readExpectedMigrationHashes(options.migrationsFolders);
  const id = options.checkId ?? 'migration';

  return {
    id,
    check: async () => {
      try {
        const applied = await readAppliedMigrationHashes(options.database);
        const pending = expected.some((hash) => !applied.has(hash));
        return pending ? { status: 'error', reason: PENDING_REASON } : { status: 'ok' };
      } catch {
        return { status: 'error', reason: PENDING_REASON };
      }
    },
  };
}
