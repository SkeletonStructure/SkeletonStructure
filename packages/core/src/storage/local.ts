import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { HealthResult } from '../api/index.js';
import {
  type ObjectStorage,
  StorageError,
  type StorageObjectMetadata,
  type StoredObject,
} from './types.js';
import { resolveMaxObjectBytes, validateObjectKey, validatePutInput } from './util.js';

export interface LocalObjectStorageOptions {
  /** Application-owned directory. Keys never become filesystem paths directly. */
  readonly root: string;
  readonly maxObjectBytes?: number;
}

interface SerializedMetadata {
  readonly key: string;
  readonly size: number;
  readonly contentType: string;
  readonly etag: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly metadata: Readonly<Record<string, string>>;
}

function fileStem(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
  );
}

function parseMetadata(serialized: string, key: string): StorageObjectMetadata {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new StorageError('STORAGE_UNAVAILABLE', 'Stored object metadata is unreadable.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new StorageError('STORAGE_UNAVAILABLE', 'Stored object metadata is unreadable.');
  }
  const value = parsed as Partial<SerializedMetadata>;
  const metadata =
    typeof value.metadata === 'object' && value.metadata !== null && !Array.isArray(value.metadata)
      ? value.metadata
      : undefined;
  if (
    value.key !== key ||
    typeof value.size !== 'number' ||
    !Number.isInteger(value.size) ||
    value.size < 0 ||
    typeof value.contentType !== 'string' ||
    typeof value.etag !== 'string' ||
    typeof value.createdAt !== 'string' ||
    typeof value.updatedAt !== 'string' ||
    metadata === undefined ||
    Object.values(metadata).some((entry) => typeof entry !== 'string')
  ) {
    throw new StorageError('STORAGE_UNAVAILABLE', 'Stored object metadata is unreadable.');
  }
  const createdAt = new Date(value.createdAt);
  const updatedAt = new Date(value.updatedAt);
  if (Number.isNaN(createdAt.getTime()) || Number.isNaN(updatedAt.getTime())) {
    throw new StorageError('STORAGE_UNAVAILABLE', 'Stored object metadata is unreadable.');
  }
  return {
    key,
    size: value.size,
    contentType: value.contentType,
    etag: value.etag,
    createdAt,
    updatedAt,
    metadata: metadata as Record<string, string>,
  };
}

function serializeMetadata(metadata: StorageObjectMetadata): string {
  const value: SerializedMetadata = {
    key: metadata.key,
    size: metadata.size,
    contentType: metadata.contentType,
    etag: metadata.etag,
    createdAt: metadata.createdAt.toISOString(),
    updatedAt: metadata.updatedAt.toISOString(),
    metadata: metadata.metadata,
  };
  return JSON.stringify(value);
}

function assertBodyMatchesMetadata(body: Uint8Array, metadata: StorageObjectMetadata): void {
  if (
    body.byteLength !== metadata.size ||
    createHash('sha256').update(body).digest('hex') !== metadata.etag
  ) {
    throw new StorageError(
      'STORAGE_UNAVAILABLE',
      'Stored object data does not match its metadata.',
    );
  }
}

/** Local filesystem adapter with hash-only paths and atomic publish. */
export function createLocalObjectStorage(options: LocalObjectStorageOptions): ObjectStorage {
  if (typeof options.root !== 'string' || options.root.trim().length === 0) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Storage root is invalid.');
  }
  const root = resolve(options.root);
  const maxObjectBytes = resolveMaxObjectBytes(options.maxObjectBytes);

  const dataPath = (key: string): string => resolve(root, `${fileStem(key)}.bin`);
  const metadataPath = (key: string): string => resolve(root, `${fileStem(key)}.json`);

  async function readMetadata(key: string): Promise<StorageObjectMetadata | undefined> {
    try {
      return parseMetadata(await readFile(metadataPath(key), 'utf8'), key);
    } catch (error) {
      if (isNotFound(error)) return undefined;
      if (error instanceof StorageError) throw error;
      throw new StorageError('STORAGE_UNAVAILABLE', 'Stored object metadata is unavailable.');
    }
  }

  return {
    id: 'local',
    async put(input) {
      const validated = validatePutInput(input, maxObjectBytes);
      const existing = await readMetadata(validated.key);
      const now = new Date();
      const metadata: StorageObjectMetadata = {
        key: validated.key,
        size: validated.body.byteLength,
        contentType: validated.contentType,
        etag: validated.etag,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        metadata: validated.metadata,
      };
      await mkdir(root, { recursive: true });
      const token = randomUUID();
      const dataTemp = resolve(root, `.${fileStem(validated.key)}-${token}.tmp`);
      const metadataTemp = resolve(root, `.${fileStem(validated.key)}-${token}.meta.tmp`);
      try {
        await writeFile(dataTemp, validated.body, { mode: 0o600 });
        await writeFile(metadataTemp, serializeMetadata(metadata), { mode: 0o600 });
        await rename(dataTemp, dataPath(validated.key));
        await rename(metadataTemp, metadataPath(validated.key));
      } catch {
        await rm(dataTemp, { force: true }).catch(() => undefined);
        await rm(metadataTemp, { force: true }).catch(() => undefined);
        throw new StorageError('STORAGE_UNAVAILABLE', 'Object storage is unavailable.');
      }
      return metadata;
    },
    async get(key): Promise<StoredObject | undefined> {
      validateObjectKey(key);
      const metadata = await readMetadata(key);
      if (metadata === undefined) return undefined;
      let body: Uint8Array;
      try {
        body = new Uint8Array(await readFile(dataPath(key)));
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw new StorageError('STORAGE_UNAVAILABLE', 'Object storage is unavailable.');
      }
      assertBodyMatchesMetadata(body, metadata);
      return { ...metadata, body };
    },
    async head(key) {
      validateObjectKey(key);
      return readMetadata(key);
    },
    async delete(key) {
      validateObjectKey(key);
      const existing = await readMetadata(key);
      if (existing === undefined) return false;
      await rm(dataPath(key), { force: true });
      await rm(metadataPath(key), { force: true });
      return true;
    },
    async health(): Promise<HealthResult> {
      try {
        await mkdir(root, { recursive: true });
        return { status: 'ok' };
      } catch {
        return { status: 'error', reason: 'STORAGE_UNAVAILABLE' };
      }
    },
  };
}
