import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  createLocalObjectStorage,
  createMemoryObjectStorage,
  StorageError,
} from '../../src/storage/index.js';

const temporaryDirectories: string[] = [];

async function temporaryRoot(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'skeleton-storage-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function replaceDataFile(root: string, key: string, bytes: Uint8Array): Promise<void> {
  const stem = createHash('sha256').update(key, 'utf8').digest('hex');
  await writeFile(join(root, `${stem}.bin`), bytes, { mode: 0o600 });
}

afterAll(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

const body = new TextEncoder().encode('hello object storage');

describe('memory object storage', () => {
  it('puts, heads, gets, and deletes objects with stable metadata', async () => {
    const storage = createMemoryObjectStorage();
    const metadata = await storage.put({
      key: 'uploads/item-1.txt',
      body,
      contentType: 'text/plain',
      metadata: { owner: 'user_1' },
    });
    expect(metadata).toMatchObject({
      key: 'uploads/item-1.txt',
      size: body.byteLength,
      contentType: 'text/plain',
      metadata: { owner: 'user_1' },
    });
    expect(await storage.head('uploads/item-1.txt')).toMatchObject({ etag: metadata.etag });

    const stored = await storage.get('uploads/item-1.txt');
    expect(stored === undefined ? undefined : new TextDecoder().decode(stored.body)).toBe(
      'hello object storage',
    );
    expect(await storage.delete('uploads/item-1.txt')).toBe(true);
    expect(await storage.get('uploads/item-1.txt')).toBeUndefined();
  });

  it('rejects traversal keys, oversized objects, and secret metadata', async () => {
    const storage = createMemoryObjectStorage({ maxObjectBytes: 4 });
    await expect(
      storage.put({ key: '../escape', body, contentType: 'text/plain' }),
    ).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
    await expect(
      storage.put({ key: 'a/b', body, contentType: 'text/plain' }),
    ).rejects.toMatchObject({ code: 'STORAGE_OBJECT_TOO_LARGE' });
    await expect(
      createMemoryObjectStorage().put({ key: 'a', body, metadata: { apiToken: 'secret' } }),
    ).rejects.toMatchObject({ code: 'STORAGE_INVALID_INPUT' });
  });
});

describe('local object storage', () => {
  it('persists objects across adapter instances and replaces atomically', async () => {
    const root = await temporaryRoot();
    const first = createLocalObjectStorage({ root });
    const created = await first.put({
      key: 'photos/a.jpg',
      body,
      contentType: 'image/jpeg',
      metadata: { owner: 'user_1' },
    });

    const second = createLocalObjectStorage({ root });
    const loaded = await second.get('photos/a.jpg');
    expect(loaded?.etag).toBe(created.etag);
    expect(loaded === undefined ? undefined : new TextDecoder().decode(loaded.body)).toBe(
      'hello object storage',
    );

    const replacement = new TextEncoder().encode('replacement');
    const updated = await second.put({
      key: 'photos/a.jpg',
      body: replacement,
      contentType: 'image/jpeg',
    });
    expect(updated.createdAt).toEqual(created.createdAt);
    expect(updated.etag).not.toBe(created.etag);

    expect(await second.delete('photos/a.jpg')).toBe(true);
    expect(await createLocalObjectStorage({ root }).get('photos/a.jpg')).toBeUndefined();
  });

  it('fails closed when body bytes disagree with published metadata', async () => {
    const root = await temporaryRoot();
    const storage = createLocalObjectStorage({ root });
    const key = 'audit-object';
    const original = new TextEncoder().encode('old-data');
    await storage.put({ key, body: original, contentType: 'text/plain' });

    await replaceDataFile(root, key, new TextEncoder().encode('replacement-body'));
    await expect(storage.get(key)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });

    await replaceDataFile(root, key, new TextEncoder().encode('old-datu'));
    await expect(storage.get(key)).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });

  it('does not turn keys into filesystem paths and reports health', async () => {
    const root = await temporaryRoot();
    const storage = createLocalObjectStorage({ root });
    await storage.put({ key: 'safe/key.txt', body, contentType: 'text/plain' });
    expect(await storage.health?.()).toEqual({ status: 'ok' });
    expect(await storage.get('safe/key.txt')).toBeDefined();
    await expect(storage.put({ key: 'safe/../key.txt', body })).rejects.toBeInstanceOf(
      StorageError,
    );
  });
});
