import { chmodSync, existsSync } from 'node:fs';
import { basename } from 'node:path';

import {
  assertFileExists,
  BackupError,
  type BackupManifest,
  connectionEnv,
  createPrivateFile,
  databaseName,
  ensureParentDir,
  fileSize,
  manifestPathFor,
  moveFileAtomic,
  parseDatabaseUrl,
  readManifest,
  removeIfExists,
  resolvePath,
  runCommand,
  safeErrorMessage,
  sha256File,
  stagingPathFor,
  syncFile,
  writeFileAtomic,
} from './lib.js';

export interface CommandIO {
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

export interface BackupResult {
  readonly backupPath: string;
  readonly manifestPath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly format: 'custom';
}

export interface VerifyResult {
  readonly backupPath: string;
  readonly manifestPath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly archiveReadable: boolean;
  readonly checksumVerified: boolean;
}

export interface RestoreResult {
  readonly backupPath: string;
  readonly targetDatabase: string;
}

interface CommonDbOptions {
  readonly databaseUrl?: string;
  readonly ssl?: boolean;
}

function out(io: CommandIO | undefined, line: string): void {
  (io?.stdout ?? ((v: string) => process.stdout.write(`${v}\n`)))(line);
}

async function toolVersion(tool: string, secrets: readonly string[]): Promise<string | undefined> {
  try {
    const result = await runCommand(tool, ['--version'], {
      env: { PATH: process.env.PATH ?? '', LANG: process.env.LANG ?? 'C' },
      secrets,
      timeoutMs: 10_000,
    });
    if (result.code !== 0) return undefined;
    const first = result.stdout.split(/\r?\n/).find((l) => l.trim().length > 0);
    return first?.trim();
  } catch {
    return undefined;
  }
}

function parsePgMajor(versionLine: string | undefined): number | undefined {
  if (!versionLine) return undefined;
  const match = versionLine.match(/\b(\d+)(?:\.\d+)?\b/);
  if (!match) return undefined;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : undefined;
}

async function serverMajorVersion(options: CommonDbOptions): Promise<number> {
  const url = parseDatabaseUrl(options.databaseUrl ?? process.env.DATABASE_URL, 'DATABASE_URL');
  const { env, secrets } = connectionEnv(url, options.ssl);
  const result = await runCommand('psql', ['-X', '-At', '-c', 'SHOW server_version_num;'], {
    env,
    secrets,
    timeoutMs: 15_000,
  });
  if (result.code !== 0) {
    throw new BackupError(
      'SERVER_VERSION_UNAVAILABLE',
      'Could not query the PostgreSQL server version. Check connectivity and credentials.',
    );
  }
  const raw = result.stdout.trim().match(/(\d{5,6})/);
  if (!raw) {
    throw new BackupError(
      'SERVER_VERSION_UNAVAILABLE',
      'Could not determine the PostgreSQL server major version.',
    );
  }
  return Math.floor(Number(raw[1]) / 10000);
}

async function ensureCompatibleClient(
  tool: 'pg_dump' | 'pg_restore',
  options: CommonDbOptions,
): Promise<void> {
  const secrets = options.databaseUrl ? [options.databaseUrl] : [];
  const version = await toolVersion(tool, secrets);
  const clientMajor = parsePgMajor(version);
  if (clientMajor === undefined) {
    throw new BackupError(
      'UNSUPPORTED_PG_TOOL_VERSION',
      `Could not determine the PostgreSQL ${tool} major version. Use matching client and server versions.`,
    );
  }
  const serverMajor = await serverMajorVersion(options);
  // Only matching major versions are supported and tested. A newer pg_dump can emit settings
  // (for example transaction_timeout) that an older server cannot restore, so we fail closed.
  if (clientMajor !== serverMajor) {
    throw new BackupError(
      'UNSUPPORTED_PG_TOOL_VERSION',
      `${tool} client major version does not match the PostgreSQL server major version. Use matching major versions.`,
    );
  }
}

function refuseExisting(path: string, label: string): void {
  if (existsSync(path)) {
    throw new BackupError('OUTPUT_EXISTS', `${label} already exists. Choose a new output path.`);
  }
}

function ensureNotSameSourceTarget(source: URL, target: URL): void {
  const sameHost =
    source.hostname === target.hostname && (source.port || '5432') === (target.port || '5432');
  const sameDb = databaseName(source) === databaseName(target);
  const sameUser = decodeURIComponent(source.username) === decodeURIComponent(target.username);
  if (sameHost && sameDb) {
    throw new BackupError(
      'UNSAFE_TARGET',
      'Restore target must not be the same database as the backup source.',
    );
  }
  // Extra guard: identical URLs.
  if (source.toString() === target.toString() || (sameHost && sameDb && sameUser)) {
    throw new BackupError('UNSAFE_TARGET', 'Restore target must not match the source database.');
  }
}

export async function createBackup(
  options: CommonDbOptions & { readonly outputPath: string },
  io?: CommandIO,
): Promise<BackupResult> {
  const sourceUrl = parseDatabaseUrl(
    options.databaseUrl ?? process.env.DATABASE_URL,
    'DATABASE_URL',
  );
  const { env, secrets } = connectionEnv(sourceUrl, options.ssl);
  const outputPath = resolvePath(options.outputPath);
  const manifestPath = manifestPathFor(outputPath);

  if (basename(outputPath) === '' || outputPath.endsWith('/')) {
    throw new BackupError('INVALID_OUTPUT_PATH', 'A backup output file path is required.');
  }
  refuseExisting(outputPath, 'Backup file');
  refuseExisting(manifestPath, 'Backup checksum manifest');
  ensureParentDir(outputPath);

  await ensureCompatibleClient('pg_dump', { ...options, databaseUrl: sourceUrl.toString() });

  const tempPath = stagingPathFor(outputPath);
  const tempManifestPath = `${tempPath}.sha256.json`;
  const createdAt = new Date().toISOString();
  const version = await toolVersion('pg_dump', secrets);
  let publishedBackup = false;
  let publishedManifest = false;

  try {
    // Pre-create the staging file with owner-only permissions so the dump is
    // never briefly readable under a permissive process umask.
    createPrivateFile(tempPath);
    const dump = await runCommand(
      'pg_dump',
      ['--format=custom', '--file', tempPath, '--no-owner', '--no-privileges'],
      { env, secrets, timeoutMs: 300_000 },
    );
    if (dump.code !== 0) {
      throw new BackupError('BACKUP_FAILED', 'pg_dump failed.');
    }

    assertFileExists(tempPath, 'Backup file');
    // pg_dump truncates the pre-created file; enforce the mode again in case a
    // different tool or platform replaced it.
    chmodSync(tempPath, 0o600);

    // Verify archive readability before publishing.
    const list = await runCommand('pg_restore', ['--list', tempPath], {
      env: { PATH: process.env.PATH ?? '', LANG: process.env.LANG ?? 'C' },
      secrets,
      timeoutMs: 120_000,
    });
    if (list.code !== 0) {
      throw new BackupError('INVALID_BACKUP', 'The generated backup archive could not be read.');
    }

    const sizeBytes = fileSize(tempPath);
    const sha256 = sha256File(tempPath);
    const manifest: BackupManifest = {
      version: 1,
      format: 'custom',
      file: basename(outputPath),
      sizeBytes,
      sha256,
      createdAt,
      ...(version ? { pgDumpVersion: version } : {}),
    };

    // Verify checksum manifest before publishing.
    writeFileAtomic(tempManifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const writtenManifest = readManifest(tempManifestPath);
    if (writtenManifest.sha256 !== sha256 || writtenManifest.sizeBytes !== sizeBytes) {
      throw new BackupError('VERIFY_FAILED', 'Backup checksum manifest verification failed.');
    }

    // Publish only after archive+checksum verification and a durability flush.
    syncFile(tempPath);
    refuseExisting(outputPath, 'Backup file');
    refuseExisting(manifestPath, 'Backup checksum manifest');
    moveFileAtomic(tempPath, outputPath);
    publishedBackup = true;
    moveFileAtomic(tempManifestPath, manifestPath);
    publishedManifest = true;

    out(io, `Backup created: ${outputPath}`);
    out(io, `Checksum manifest: ${manifestPath}`);
    out(io, `SHA-256: ${sha256}`);
    return { backupPath: outputPath, manifestPath, sha256, sizeBytes, format: 'custom' };
  } catch (error) {
    removeIfExists(tempPath);
    removeIfExists(tempManifestPath);
    // If only one of the paired files was published, remove it so no incomplete pair remains.
    if (publishedBackup && !publishedManifest) removeIfExists(outputPath);
    if (publishedManifest && !publishedBackup) removeIfExists(manifestPath);
    if (error instanceof BackupError) throw error;
    throw new BackupError('BACKUP_FAILED', 'Backup creation failed.');
  }
}

export async function verifyBackup(
  options: { readonly backupPath: string; readonly manifestPath?: string },
  io?: CommandIO,
): Promise<VerifyResult> {
  const backupPath = resolvePath(options.backupPath);
  const manifestPath = resolvePath(options.manifestPath ?? manifestPathFor(backupPath));
  assertFileExists(backupPath, 'Backup file');
  assertFileExists(manifestPath, 'Backup checksum manifest');

  const manifest = readManifest(manifestPath);
  const expectedName = basename(backupPath);
  if (manifest.file !== expectedName) {
    throw new BackupError('MANIFEST_MISMATCH', 'Checksum manifest does not match the backup file.');
  }

  const sizeBytes = fileSize(backupPath);
  if (manifest.sizeBytes !== sizeBytes) {
    throw new BackupError(
      'VERIFY_FAILED',
      'Backup file size does not match the checksum manifest.',
    );
  }

  const sha256 = sha256File(backupPath);
  if (manifest.sha256 !== sha256) {
    throw new BackupError('VERIFY_FAILED', 'Backup checksum verification failed.');
  }

  const list = await runCommand('pg_restore', ['--list', backupPath], {
    env: { PATH: process.env.PATH ?? '', LANG: process.env.LANG ?? 'C' },
    secrets: [],
    timeoutMs: 120_000,
  });
  if (list.code !== 0) {
    throw new BackupError('INVALID_BACKUP', 'Backup archive could not be read by pg_restore.');
  }

  out(io, `Backup verified: ${backupPath}`);
  out(io, 'Checksum: OK');
  out(io, 'Archive listing: OK');
  out(io, 'Note: checksum/list verification does not prove restorability. Perform restore drills.');
  return {
    backupPath,
    manifestPath,
    sha256,
    sizeBytes,
    archiveReadable: true,
    checksumVerified: true,
  };
}

async function assertTargetEmpty(targetUrl: URL, ssl: boolean | undefined): Promise<void> {
  const { env, secrets } = connectionEnv(targetUrl, ssl);
  const result = await runCommand(
    'psql',
    [
      '-X',
      '-At',
      '-c',
      `SELECT (
        (SELECT COUNT(*) FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%')
        + (SELECT COUNT(*) FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%')
        + (SELECT COUNT(*) FROM pg_catalog.pg_type t
          JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
            AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'
            AND t.typrelid = 0 AND t.typelem = 0)
        + (SELECT COUNT(*) FROM pg_catalog.pg_namespace n
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public')
            AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%')
      );`,
    ],
    { env, secrets, timeoutMs: 15_000 },
  );
  if (result.code !== 0) {
    throw new BackupError(
      'TARGET_NOT_VERIFIABLE',
      'Could not verify that the target database is empty. Restore was not started.',
    );
  }
  const count = Number(result.stdout.trim());
  if (!Number.isFinite(count)) {
    throw new BackupError(
      'TARGET_NOT_VERIFIABLE',
      'Could not verify that the target database is empty. Restore was not started.',
    );
  }
  if (count > 0) {
    throw new BackupError(
      'TARGET_NOT_EMPTY',
      'Restore target database is not empty. Provide an empty target database; restore does not drop or overwrite existing objects.',
    );
  }
}

export async function restoreBackup(
  options: CommonDbOptions & {
    readonly backupPath: string;
    readonly manifestPath?: string;
    readonly targetDatabaseUrl?: string;
    readonly sourceDatabaseUrl?: string;
  },
  io?: CommandIO,
): Promise<RestoreResult> {
  const backupPath = resolvePath(options.backupPath);
  const manifestPath = resolvePath(options.manifestPath ?? manifestPathFor(backupPath));
  // Always verify before restore.
  await verifyBackup(
    { backupPath, manifestPath },
    { stdout: () => undefined, stderr: () => undefined },
  );

  const targetUrl = parseDatabaseUrl(
    options.targetDatabaseUrl ?? process.env.TARGET_DATABASE_URL,
    'TARGET_DATABASE_URL',
  );
  const sourceRaw = options.sourceDatabaseUrl ?? options.databaseUrl ?? process.env.DATABASE_URL;
  if (sourceRaw) {
    const sourceUrl = parseDatabaseUrl(sourceRaw, 'DATABASE_URL');
    ensureNotSameSourceTarget(sourceUrl, targetUrl);
  }

  const { env, secrets } = connectionEnv(targetUrl, options.ssl);
  await ensureCompatibleClient('pg_restore', { ...options, databaseUrl: targetUrl.toString() });
  await assertTargetEmpty(targetUrl, options.ssl);

  // Safety: explicit target only; empty-target enforced; no drop/create/overwrite.
  const restore = await runCommand(
    'pg_restore',
    [
      '--dbname',
      databaseName(targetUrl),
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
      backupPath,
    ],
    { env, secrets, timeoutMs: 300_000 },
  );
  if (restore.code !== 0) {
    // Do not leak stderr contents; they may include SQL/object details.
    throw new BackupError(
      'RESTORE_FAILED',
      'pg_restore failed. The target database may be partially restored.',
    );
  }

  out(io, `Restore completed into target database: ${databaseName(targetUrl)}`);
  out(io, 'Verify application readiness and data before returning service.');
  return { backupPath, targetDatabase: databaseName(targetUrl) };
}

export function formatCliError(error: unknown): string {
  if (error instanceof BackupError) return `${error.code}: ${error.message}`;
  return `BACKUP_FAILED: ${safeErrorMessage(error)}`;
}
