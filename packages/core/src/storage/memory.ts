import type { HealthResult } from '../api/index.js';
import type { ObjectStorage, StorageObjectMetadata } from './types.js';
import { resolveMaxObjectBytes, validateObjectKey, validatePutInput } from './util.js';

interface MemoryEntry {
  readonly body: Uint8Array;
  readonly metadata: StorageObjectMetadata;
}

export interface MemoryObjectStorageOptions {
  readonly maxObjectBytes?: number;
}

/** Test and single-process adapter. It never persists objects beyond the process. */
export function createMemoryObjectStorage(options: MemoryObjectStorageOptions = {}): ObjectStorage {
  const maxObjectBytes = resolveMaxObjectBytes(options.maxObjectBytes);
  const objects = new Map<string, MemoryEntry>();

  return {
    id: 'memory',
    async put(input) {
      const validated = validatePutInput(input, maxObjectBytes);
      const existing = objects.get(validated.key);
      const now = new Date();
      const metadata: StorageObjectMetadata = {
        key: validated.key,
        size: validated.body.byteLength,
        contentType: validated.contentType,
        etag: validated.etag,
        createdAt: existing?.metadata.createdAt ?? now,
        updatedAt: now,
        metadata: validated.metadata,
      };
      objects.set(validated.key, { body: validated.body, metadata });
      return metadata;
    },
    async get(key) {
      validateObjectKey(key);
      const entry = objects.get(key);
      if (entry === undefined) return undefined;
      return { ...entry.metadata, body: new Uint8Array(entry.body) };
    },
    async head(key) {
      validateObjectKey(key);
      return objects.get(key)?.metadata;
    },
    async delete(key) {
      validateObjectKey(key);
      return objects.delete(key);
    },
    async health(): Promise<HealthResult> {
      return { status: 'ok' };
    },
  };
}
