import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export type BackupFormat = 'custom';

export interface BackupManifest {
  readonly version: 1;
  readonly format: BackupFormat;
  readonly file: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly createdAt: string;
  readonly pgDumpVersion?: string;
}

export interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export class BackupError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

const MAX_OUTPUT = 16 * 1024;

function cap(value: string): string {
  return value.length <= MAX_OUTPUT ? value : `${value.slice(0, MAX_OUTPUT)}…`;
}

export function redactText(value: string, secrets: readonly string[]): string {
  let out = value;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(/postgres(?:ql)?:\/\/[^\s'"()]+/gi, 'postgres://[REDACTED]');
  out = out.replace(/PGPASSWORD=[^\s]*/g, 'PGPASSWORD=[REDACTED]');
  return cap(out);
}

export function safeErrorMessage(error: unknown): string {
  if (error instanceof BackupError) return error.message;
  return 'Backup operation failed.';
}

export function parseDatabaseUrl(raw: string | undefined, label: string): URL {
  if (!raw || raw.trim() === '') {
    throw new BackupError('MISSING_DATABASE_URL', `${label} is required.`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BackupError('INVALID_DATABASE_URL', `${label} is not a valid URL.`);
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new BackupError('INVALID_DATABASE_URL', `${label} must be a PostgreSQL URL.`);
  }
  if (!url.hostname || !url.pathname || url.pathname === '/') {
    throw new BackupError(
      'INVALID_DATABASE_URL',
      `${label} is missing required connection fields.`,
    );
  }
  return url;
}

export function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\//, ''));
}

export function connectionEnv(
  url: URL,
  ssl: boolean | undefined,
): { env: NodeJS.ProcessEnv; secrets: string[] } {
  const secrets = [
    url.password,
    url.username,
    url.host,
    url.hostname,
    url.pathname,
    url.toString(),
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  try {
    if (url.password) secrets.push(decodeURIComponent(url.password));
  } catch {
    /* ignore */
  }
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    LANG: process.env.LANG ?? 'C',
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGDATABASE: databaseName(url),
  };
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  const urlMode = url.searchParams.get('sslmode');
  if (urlMode) {
    // An explicit URL setting is an operator decision and is preserved.
    env.PGSSLMODE = urlMode;
  } else if (ssl === true) {
    // Match the application's verified-TLS expectation instead of silently downgrading to require.
    env.PGSSLMODE = 'verify-full';
  } else if (ssl === false) {
    env.PGSSLMODE = 'disable';
  }
  return { env, secrets };
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; secrets: readonly string[]; timeoutMs?: number },
): Promise<CommandResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new BackupError('COMMAND_TIMEOUT', `${basename(command)} timed out.`));
    }, options.timeoutMs ?? 120_000);

    child.stdout.on('data', (chunk: Buffer | string) => {
      if (stdout.length < MAX_OUTPUT) stdout += String(chunk);
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (stderr.length < MAX_OUTPUT) stderr += String(chunk);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const err = error as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        reject(
          new BackupError(
            'TOOL_NOT_FOUND',
            `${basename(command)} is required but was not found on PATH.`,
          ),
        );
        return;
      }
      reject(new BackupError('COMMAND_FAILED', `${basename(command)} could not be started.`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolvePromise({
        code: code ?? 1,
        stdout: cap(stdout),
        stderr: redactText(stderr, options.secrets),
      });
    });
  });
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function manifestPathFor(backupPath: string): string {
  return `${backupPath}.sha256.json`;
}

export function syncDir(path: string): void {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function writeFileAtomic(path: string, content: string): void {
  const dir = dirname(path);
  const temp = join(dir, `.${basename(path)}.tmp-${process.pid}-${randomUUID()}`);
  try {
    writeFileSync(temp, content, { mode: 0o600 });
    const fd = openSync(temp, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
    try {
      syncDir(dir);
    } catch {
      /* best effort */
    }
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export function moveFileAtomic(from: string, to: string): void {
  // The staging file is created in the destination directory, so rename is a
  // same-filesystem atomic operation. Do not fall back to copy: a partial copy
  // must never appear at the published path.
  renameSync(from, to);
  try {
    syncDir(dirname(to));
  } catch {
    /* best effort */
  }
}

export function assertFileExists(path: string, label: string): void {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(path);
  } catch {
    throw new BackupError('FILE_NOT_FOUND', `${label} was not found.`);
  }
  if (!stat.isFile()) throw new BackupError('FILE_NOT_FOUND', `${label} is not a file.`);
  if (stat.size <= 0) throw new BackupError('INVALID_BACKUP', `${label} is empty.`);
}

export function ensureParentDir(path: string): void {
  const dir = dirname(path);
  const marker = join(dir, `.skeleton-backup-write-test-${process.pid}-${randomUUID()}`);
  try {
    writeFileSync(marker, '', { flag: 'wx' });
  } catch {
    throw new BackupError('PATH_NOT_WRITABLE', 'Backup output directory is not writable.');
  }
  try {
    unlinkSync(marker);
  } catch {
    /* best effort; a write-test file is harmless */
  }
}

export function stagingPathFor(path: string): string {
  return join(dirname(path), `.${basename(path)}.tmp-${process.pid}-${randomUUID()}`);
}

export function createPrivateFile(path: string): void {
  writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
}

export function syncFile(path: string): void {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function removeIfExists(path: string): void {
  rmSync(path, { force: true });
}

export function resolvePath(path: string): string {
  return resolve(path);
}

export function fileSize(path: string): number {
  return statSync(path).size;
}

export function readManifest(path: string): BackupManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new BackupError('INVALID_MANIFEST', 'Backup checksum manifest is invalid.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new BackupError('INVALID_MANIFEST', 'Backup checksum manifest is invalid.');
  }
  const m = parsed as Record<string, unknown>;
  if (
    m.version !== 1 ||
    m.format !== 'custom' ||
    typeof m.file !== 'string' ||
    typeof m.sizeBytes !== 'number' ||
    typeof m.sha256 !== 'string' ||
    typeof m.createdAt !== 'string'
  ) {
    throw new BackupError('INVALID_MANIFEST', 'Backup checksum manifest is invalid.');
  }
  if (!/^[a-f0-9]{64}$/.test(m.sha256)) {
    throw new BackupError('INVALID_MANIFEST', 'Backup checksum manifest is invalid.');
  }
  return m as unknown as BackupManifest;
}
