import { createHash } from 'node:crypto';

import { type PutObjectInput, StorageError } from './types.js';

const SEGMENT_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const CONTENT_TYPE_PATTERN =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*(?:\s*;\s*[A-Za-z0-9_-]+=[A-Za-z0-9._-]+)*$/;
const METADATA_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const FORBIDDEN_METADATA_KEYS = /password|token|secret|cookie|authorization|databaseurl/i;
const MAX_KEY_LENGTH = 512;
const MAX_METADATA_ENTRIES = 32;
const MAX_METADATA_VALUE_LENGTH = 1024;
const DEFAULT_CONTENT_TYPE = 'application/octet-stream';
const DEFAULT_MAX_OBJECT_BYTES = 10_485_760;

export interface ValidatedObject {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly etag: string;
}

export function validateObjectKey(key: string): string {
  if (key.length === 0 || key.length > MAX_KEY_LENGTH || key.startsWith('/') || key.endsWith('/')) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Object key is invalid.');
  }
  const segments = key.split('/');
  if (
    segments.length === 0 ||
    segments.some(
      (segment) => !SEGMENT_PATTERN.test(segment) || segment === '.' || segment === '..',
    )
  ) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Object key is invalid.');
  }
  return key;
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint <= 0x1f || codePoint === 0x7f) return true;
  }
  return false;
}

function validateMetadata(
  metadata: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  if (metadata === undefined) return {};
  const entries = Object.entries(metadata);
  if (entries.length > MAX_METADATA_ENTRIES) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Object metadata is invalid.');
  }
  const result: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (
      !METADATA_KEY_PATTERN.test(key) ||
      FORBIDDEN_METADATA_KEYS.test(key) ||
      value.length > MAX_METADATA_VALUE_LENGTH ||
      hasControlCharacter(value)
    ) {
      throw new StorageError('STORAGE_INVALID_INPUT', 'Object metadata is invalid.');
    }
    result[key] = value;
  }
  return result;
}

export function validatePutInput(input: PutObjectInput, maxObjectBytes: number): ValidatedObject {
  const key = validateObjectKey(input.key);
  if (!(input.body instanceof Uint8Array)) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Object body must be bytes.');
  }
  if (input.body.byteLength > maxObjectBytes) {
    throw new StorageError('STORAGE_OBJECT_TOO_LARGE', 'Object exceeds the configured size limit.');
  }
  const contentType = input.contentType ?? DEFAULT_CONTENT_TYPE;
  if (contentType.length > 200 || !CONTENT_TYPE_PATTERN.test(contentType)) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Object content type is invalid.');
  }
  const body = new Uint8Array(input.body);
  return {
    key,
    body,
    contentType,
    metadata: validateMetadata(input.metadata),
    etag: createHash('sha256').update(body).digest('hex'),
  };
}

export function resolveMaxObjectBytes(value: number | undefined): number {
  const max = value ?? DEFAULT_MAX_OBJECT_BYTES;
  if (!Number.isInteger(max) || max < 1) {
    throw new StorageError('STORAGE_INVALID_INPUT', 'Storage size limit is invalid.');
  }
  return max;
}
