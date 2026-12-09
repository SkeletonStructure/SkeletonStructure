import type { HealthResult } from '../api/index.js';

export interface StorageObjectMetadata {
  readonly key: string;
  readonly size: number;
  readonly contentType: string;
  readonly etag: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly metadata: Readonly<Record<string, string>>;
}

export interface StoredObject extends StorageObjectMetadata {
  readonly body: Uint8Array;
}

export interface PutObjectInput {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType?: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface ObjectStorage {
  readonly id: string;
  put(input: PutObjectInput): Promise<StorageObjectMetadata>;
  get(key: string): Promise<StoredObject | undefined>;
  head(key: string): Promise<StorageObjectMetadata | undefined>;
  delete(key: string): Promise<boolean>;
  health?(): Promise<HealthResult>;
  close?(): Promise<void>;
}

export type StorageErrorCode =
  | 'STORAGE_INVALID_INPUT'
  | 'STORAGE_OBJECT_TOO_LARGE'
  | 'STORAGE_UNAVAILABLE';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}
