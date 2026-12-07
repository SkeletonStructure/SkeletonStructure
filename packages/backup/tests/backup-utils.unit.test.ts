import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BackupError,
  manifestPathFor,
  parseDatabaseUrl,
  readManifest,
  redactText,
  sha256File,
  writeFileAtomic,
} from '../src/lib.js';

describe('backup utils', () => {
  it('redacts database urls and passwords from text', () => {
    const secret = 'super-secret';
    const text = 'failed postgres://user:super-secret@localhost:5432/db PGPASSWORD=super-secret';
    const redacted = redactText(text, [secret]);
    expect(redacted).not.toContain(secret);
    expect(redacted).not.toContain('postgres://user');
    expect(redacted).toContain('[REDACTED]');
  });

  it('parses postgresql urls and rejects missing/invalid values', () => {
    expect(
      parseDatabaseUrl('postgres://user:pass@localhost:5432/app', 'DATABASE_URL').hostname,
    ).toBe('localhost');
    expect(() => parseDatabaseUrl('', 'DATABASE_URL')).toThrowError(BackupError);
    expect(() => parseDatabaseUrl('mysql://localhost/db', 'DATABASE_URL')).toThrowError(
      BackupError,
    );
  });

  it('writes and reads a checksum manifest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skeleton-backup-test-'));
    try {
      const file = join(dir, 'backup.dump');
      writeFileSync(file, 'hello');
      const manifestPath = manifestPathFor(file);
      const manifest = {
        version: 1 as const,
        format: 'custom' as const,
        file: 'backup.dump',
        sizeBytes: 5,
        sha256: sha256File(file),
        createdAt: new Date().toISOString(),
      };
      writeFileAtomic(manifestPath, `${JSON.stringify(manifest)}\n`);
      expect(readManifest(manifestPath)).toEqual(manifest);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
