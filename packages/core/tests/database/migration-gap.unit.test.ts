import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { applyMissingMigrations, readJournalMigrations } from '../../src/database/migrations.js';
import type { PoolClientLike } from '../../src/database/types.js';

interface JournalEntryInput {
  readonly tag: string;
  readonly when: number;
  readonly sql?: string;
}

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function makeFolder(entries: readonly JournalEntryInput[]): string {
  const folder = mkdtempSync(join(tmpdir(), 'skeleton-migration-gap-'));
  folders.push(folder);
  mkdirSync(join(folder, 'meta'));

  writeFileSync(
    join(folder, 'meta', '_journal.json'),
    JSON.stringify({
      version: '7',
      dialect: 'postgresql',
      entries: entries.map((entry, idx) => ({
        idx,
        version: '7',
        when: entry.when,
        tag: entry.tag,
        breakpoints: true,
      })),
    }),
  );

  for (const entry of entries) {
    writeFileSync(
      join(folder, `${entry.tag}.sql`),
      entry.sql ?? `CREATE TABLE "${entry.tag}" (id integer);`,
    );
  }

  return folder;
}

interface FakeClient {
  readonly client: PoolClientLike;
  readonly applied: Map<string, number>;
  readonly statements: string[];
}

function makeFakeClient(initial: ReadonlyMap<string, number>): FakeClient {
  const applied = new Map(initial);
  const statements: string[] = [];

  const client: PoolClientLike = {
    release: () => undefined,
    query: async (text: string, values?: readonly unknown[]) => {
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
        return { rows: [] };
      }
      if (text.includes('SELECT hash FROM')) {
        return { rows: [...applied.keys()].map((hash) => ({ hash })) };
      }
      if (text.includes('SELECT max(created_at)')) {
        const latest = applied.size === 0 ? null : Math.max(...applied.values());
        return { rows: [{ latest: latest === null ? null : String(latest) }] };
      }
      if (text.includes('INSERT INTO')) {
        applied.set(String(values?.[0]), Number(values?.[1]));
        return { rows: [] };
      }
      statements.push(text);
      return { rows: [] };
    },
  };

  return { client, applied, statements };
}

describe('applyMissingMigrations', () => {
  it('applies a migration inserted before the latest applied timestamp', async () => {
    const folder = makeFolder([
      { tag: '0000_a', when: 100 },
      { tag: '0001_b', when: 200 },
      { tag: '0002_c', when: 300 },
    ]);
    const [a, b, c] = readJournalMigrations(folder);
    if (a === undefined || b === undefined || c === undefined) throw new Error('fixture');

    const fake = makeFakeClient(
      new Map([
        [a.hash, 100],
        [c.hash, 300],
      ]),
    );

    await expect(applyMissingMigrations(fake.client, folder)).resolves.toBe(1);
    expect(fake.statements).toEqual(['CREATE TABLE "0001_b" (id integer);']);
    expect(fake.applied.get(a.hash)).toBe(100);
    expect(fake.applied.get(c.hash)).toBe(300);
    expect(fake.applied.get(b.hash)).toBe(301);

    await expect(applyMissingMigrations(fake.client, folder)).resolves.toBe(0);
    expect(fake.statements).toHaveLength(1);
  });

  it('applies multiple gaps in journal order with increasing timestamps', async () => {
    const folder = makeFolder([
      { tag: '0000_a', when: 100 },
      { tag: '0001_b', when: 200 },
      { tag: '0002_c', when: 300 },
    ]);
    const [a, b, c] = readJournalMigrations(folder);
    if (a === undefined || b === undefined || c === undefined) throw new Error('fixture');

    const fake = makeFakeClient(new Map([[a.hash, 100]]));

    await expect(applyMissingMigrations(fake.client, folder)).resolves.toBe(2);
    expect(fake.statements).toEqual([
      'CREATE TABLE "0001_b" (id integer);',
      'CREATE TABLE "0002_c" (id integer);',
    ]);
    expect(fake.applied.get(b.hash)).toBe(101);
    expect(fake.applied.get(c.hash)).toBe(102);
  });

  it('applies every migration when nothing is recorded', async () => {
    const folder = makeFolder([
      { tag: '0000_a', when: 100 },
      { tag: '0001_b', when: 200 },
    ]);
    const [a, b] = readJournalMigrations(folder);
    if (a === undefined || b === undefined) throw new Error('fixture');

    const fake = makeFakeClient(new Map());

    await expect(applyMissingMigrations(fake.client, folder)).resolves.toBe(2);
    expect(fake.applied.get(a.hash)).toBe(1);
    expect(fake.applied.get(b.hash)).toBe(2);
  });
});

describe('readJournalMigrations', () => {
  it('rejects a journal tag that could escape the migrations folder', () => {
    const folder = mkdtempSync(join(tmpdir(), 'skeleton-migration-gap-'));
    folders.push(folder);
    mkdirSync(join(folder, 'meta'));
    writeFileSync(
      join(folder, 'meta', '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'postgresql',
        entries: [{ idx: 0, version: '7', when: 1, tag: '../escape', breakpoints: true }],
      }),
    );

    expect(() => readJournalMigrations(folder)).toThrow('Invalid migration journal entry.');
  });

  it('rejects a journal entry whose SQL file is missing', () => {
    const folder = makeFolder([{ tag: '0000_present', when: 1 }]);
    writeFileSync(
      join(folder, 'meta', '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'postgresql',
        entries: [{ idx: 0, version: '7', when: 1, tag: '0001_missing', breakpoints: true }],
      }),
    );

    expect(() => readJournalMigrations(folder)).toThrow(
      'Migration file is unavailable for tag "0001_missing".',
    );
  });
});
