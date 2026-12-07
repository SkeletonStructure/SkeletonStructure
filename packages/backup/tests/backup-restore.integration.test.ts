import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createBackup, restoreBackup, verifyBackup } from '../src/commands.js';
import { manifestPathFor } from '../src/lib.js';

type PgContainer = StartedPostgreSqlContainer;

function psql(container: PgContainer, database: string, sql: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      container.getId(),
      'psql',
      '-X',
      '-At',
      '-U',
      container.getUsername(),
      '-d',
      database,
      '-c',
      sql,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}

function createDb(container: PgContainer, name: string): void {
  psql(container, 'postgres', `CREATE DATABASE ${name};`);
}

function dbUrl(container: PgContainer, database: string): string {
  return `postgres://${container.getUsername()}:${container.getPassword()}@${container.getHost()}:${container.getMappedPort(5432)}/${database}`;
}

function stagingArtifacts(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.startsWith('.') && name.includes('.tmp-'));
}

/**
 * The supported combination is a PostgreSQL 16 server with PostgreSQL 16 client tools.
 * The host has newer client tools, so these shims run the container's own PG16 tools.
 * The temp directory is bind-mounted at /skeleton-backup so dump files remain on the host.
 */
function installPg16ClientShims(container: PgContainer, hostDir: string): string {
  const binDir = join(hostDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const shimPath = join(hostDir, 'shim.cjs');
  writeFileSync(
    shimPath,
    `
const { spawnSync } = require('node:child_process');
const container = process.argv[2];
const hostDir = process.argv[3];
const tool = process.argv[4];
const containerDir = '/skeleton-backup';
const args = process.argv.slice(5).map((arg) =>
  arg.startsWith(hostDir) ? containerDir + arg.slice(hostDir.length) : arg,
);
const envArgs = [];
for (const key of ['PGPASSWORD', 'PGUSER', 'PGDATABASE', 'PGSSLMODE']) {
  if (process.env[key] !== undefined) envArgs.push('-e', key);
}
const result = spawnSync(
  'docker',
  [
    'exec',
    ...envArgs,
    '-e',
    'PGHOST=127.0.0.1',
    '-e',
    'PGPORT=5432',
    container,
    tool,
    ...args,
  ],
  { encoding: 'utf8' },
);
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
process.exitCode = result.status ?? 1;
`,
    { mode: 0o755 },
  );
  for (const tool of ['pg_dump', 'pg_restore', 'psql']) {
    writeFileSync(
      join(binDir, tool),
      `#!/bin/sh\nexec node '${shimPath}' '${container.getId()}' '${hostDir}' ${tool} "$@"\n`,
      { mode: 0o755 },
    );
  }
  return binDir;
}

describe('backup/restore (PostgreSQL 16)', () => {
  let container: PgContainer;
  let tempDir: string;
  let originalPath: string;
  let binDir: string;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'skeleton-backup-int-'));
    chmodSync(tempDir, 0o777);
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withBindMounts([{ source: tempDir, target: '/skeleton-backup', mode: 'rw' }])
      .start();
    binDir = installPg16ClientShims(container, tempDir);
    originalPath = process.env.PATH ?? '';
    process.env.PATH = `${binDir}${delimiter}${originalPath}`;
  }, 120_000);

  afterAll(async () => {
    if (originalPath !== undefined) process.env.PATH = originalPath;
    if (container) await container.stop();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it('backs up, verifies, restores into an empty PostgreSQL 16 database, and rejects bad artifacts', async () => {
    const sourceDb = 'skeleton_backup_source';
    const targetDb = 'skeleton_backup_target';
    createDb(container, sourceDb);

    // Representative schema + data (real SQL). Includes FK relationships.
    psql(
      container,
      sourceDb,
      `
      CREATE TABLE users (
        id uuid PRIMARY KEY,
        email text NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE catalog_items (
        id uuid PRIMARY KEY,
        name text NOT NULL,
        price_cents integer NOT NULL
      );
      CREATE TABLE orders (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id),
        status text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE order_items (
        id uuid PRIMARY KEY,
        order_id uuid NOT NULL REFERENCES orders(id),
        catalog_item_id uuid NOT NULL REFERENCES catalog_items(id),
        quantity integer NOT NULL
      );
      INSERT INTO users (id, email) VALUES ('11111111-1111-1111-1111-111111111111', 'alice@example.com');
      INSERT INTO catalog_items (id, name, price_cents) VALUES ('22222222-2222-2222-2222-222222222222', 'Widget', 1299);
      INSERT INTO orders (id, user_id, status) VALUES ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'paid');
      INSERT INTO order_items (id, order_id, catalog_item_id, quantity) VALUES ('44444444-4444-4444-4444-444444444444', '33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', 2);
      `,
    );

    const sourceUrl = dbUrl(container, sourceDb);
    const targetUrl = dbUrl(container, targetDb);
    const backupPath = join(tempDir, 'source.dump');
    const manifestPath = manifestPathFor(backupPath);

    // Actual backup against PostgreSQL 16.
    const backup = await createBackup({ databaseUrl: sourceUrl, outputPath: backupPath });
    expect(backup.backupPath).toBe(backupPath);
    expect(backup.format).toBe('custom');
    expect(backup.sizeBytes).toBeGreaterThan(0);
    expect(existsSync(backupPath)).toBe(true);
    expect(existsSync(manifestPath)).toBe(true);
    expect(existsSync(`${backupPath}.tmp`)).toBe(false);
    expect(existsSync(`${manifestPath}.tmp`)).toBe(false);
    expect(statSync(backupPath).mode & 0o777).toBe(0o600);
    expect(statSync(manifestPath).mode & 0o777).toBe(0o600);
    expect(stagingArtifacts(tempDir)).toEqual([]);

    // Verify.
    const verified = await verifyBackup({ backupPath });
    expect(verified.checksumVerified).toBe(true);
    expect(verified.archiveReadable).toBe(true);

    // No overwrite.
    await expect(
      createBackup({ databaseUrl: sourceUrl, outputPath: backupPath }),
    ).rejects.toMatchObject({
      code: 'OUTPUT_EXISTS',
    });

    // Tampered backup is rejected.
    const tampered = join(tempDir, 'tampered.dump');
    writeFileSync(tampered, readFileSync(backupPath));
    writeFileSync(`${tampered}.sha256.json`, readFileSync(manifestPath));
    // Make manifest name match tampered file name
    const tamperedManifest = JSON.parse(readFileSync(`${tampered}.sha256.json`, 'utf8')) as Record<
      string,
      unknown
    >;
    tamperedManifest.file = 'tampered.dump';
    writeFileSync(`${tampered}.sha256.json`, JSON.stringify(tamperedManifest));
    writeFileSync(tampered, Buffer.concat([readFileSync(tampered), Buffer.from([0xff])]));
    await expect(verifyBackup({ backupPath: tampered })).rejects.toMatchObject({
      code: 'VERIFY_FAILED',
    });

    // Missing file rejected.
    await expect(verifyBackup({ backupPath: join(tempDir, 'missing.dump') })).rejects.toMatchObject(
      {
        code: 'FILE_NOT_FOUND',
      },
    );

    // Restore into a separate empty PostgreSQL 16 database.
    createDb(container, targetDb);
    const restore = await restoreBackup({
      backupPath,
      targetDatabaseUrl: targetUrl,
      sourceDatabaseUrl: sourceUrl,
    });
    expect(restore.targetDatabase).toBe(targetDb);

    // Data and relationships restored.
    expect(psql(container, targetDb, 'SELECT count(*) FROM users;')).toBe('1');
    expect(psql(container, targetDb, 'SELECT count(*) FROM catalog_items;')).toBe('1');
    expect(psql(container, targetDb, 'SELECT count(*) FROM orders;')).toBe('1');
    expect(psql(container, targetDb, 'SELECT count(*) FROM order_items;')).toBe('1');
    expect(
      psql(
        container,
        targetDb,
        `SELECT o.status || ':' || u.email || ':' || ci.name || ':' || oi.quantity
         FROM orders o
         JOIN users u ON u.id = o.user_id
         JOIN order_items oi ON oi.order_id = o.id
         JOIN catalog_items ci ON ci.id = oi.catalog_item_id;`,
      ),
    ).toBe('paid:alice@example.com:Widget:2');

    // Restored DB supports application-style operations (FK enforcement works).
    const fkError = (() => {
      try {
        psql(
          container,
          targetDb,
          `INSERT INTO orders (id, user_id, status) VALUES ('55555555-5555-5555-5555-555555555555', '99999999-9999-9999-9999-999999999999', 'paid');`,
        );
        return null;
      } catch (error) {
        return error as Error;
      }
    })();
    expect(fkError).not.toBeNull();

    // Existing non-empty target is refused (no overwrite/drop/recreate).
    await expect(
      restoreBackup({ backupPath, targetDatabaseUrl: targetUrl, sourceDatabaseUrl: sourceUrl }),
    ).rejects.toMatchObject({ code: 'TARGET_NOT_EMPTY' });

    // A target with only a non-table object is still non-empty.
    const viewTargetDb = 'skeleton_backup_view_target';
    createDb(container, viewTargetDb);
    psql(container, viewTargetDb, 'CREATE VIEW non_table_object AS SELECT 1 AS value;');
    await expect(
      restoreBackup({
        backupPath,
        targetDatabaseUrl: dbUrl(container, viewTargetDb),
        sourceDatabaseUrl: sourceUrl,
      }),
    ).rejects.toMatchObject({ code: 'TARGET_NOT_EMPTY' });

    // Unsafe restore target (same as source) refused.
    await expect(
      restoreBackup({ backupPath, targetDatabaseUrl: sourceUrl, sourceDatabaseUrl: sourceUrl }),
    ).rejects.toMatchObject({ code: 'UNSAFE_TARGET' });

    // Mismatched client/server major versions fail closed before dumping.
    const fakeBin = join(tempDir, 'fake-bin');
    mkdirSync(fakeBin, { recursive: true });
    writeFileSync(join(fakeBin, 'pg_dump'), '#!/bin/sh\necho "pg_dump (PostgreSQL) 17.6"\n', {
      mode: 0o755,
    });
    const previousPath = process.env.PATH ?? '';
    process.env.PATH = `${fakeBin}${delimiter}${previousPath}`;
    try {
      await expect(
        createBackup({ databaseUrl: sourceUrl, outputPath: join(tempDir, 'mismatch.dump') }),
      ).rejects.toMatchObject({ code: 'UNSUPPORTED_PG_TOOL_VERSION' });
      expect(existsSync(join(tempDir, 'mismatch.dump'))).toBe(false);
      expect(existsSync(manifestPathFor(join(tempDir, 'mismatch.dump')))).toBe(false);
    } finally {
      process.env.PATH = previousPath;
    }

    // Failed backup leaves no published partial artifact.
    const badOut = join(tempDir, 'bad.dump');
    // Use invalid URL to force failure before publish.
    await expect(
      createBackup({ databaseUrl: 'postgres://bad:bad@127.0.0.1:1/nope', outputPath: badOut }),
    ).rejects.toBeTruthy();
    expect(existsSync(badOut)).toBe(false);
    expect(existsSync(manifestPathFor(badOut))).toBe(false);
    expect(stagingArtifacts(tempDir)).toEqual([]);
  }, 180_000);
});
