import { randomUUID } from 'node:crypto';

import { validationError } from '@skeletonstructure/core/api';

const NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const REFERENCE_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const DEDUPE_PATTERN = /^[A-Za-z0-9_.:-]{1,200}$/;
const DATA_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const FORBIDDEN_DATA_KEYS = /password|token|secret|cookie|authorization|databaseurl/i;
const MAX_DATA_BYTES = 16_384;
const MAX_DATA_KEYS = 32;

export function newPrefixedId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

export function assertKind(value: string): void {
  if (!NAME_PATTERN.test(value)) {
    throw validationError([{ path: 'kind', message: 'Notification kind is invalid.' }]);
  }
}

export function assertRecipient(value: string): void {
  if (!REFERENCE_PATTERN.test(value)) {
    throw validationError([
      { path: 'recipientRef', message: 'Notification recipient is invalid.' },
    ]);
  }
}

export function assertDedupeKey(value: string | undefined): void {
  if (value !== undefined && !DEDUPE_PATTERN.test(value)) {
    throw validationError([{ path: 'dedupeKey', message: 'Notification dedupe key is invalid.' }]);
  }
}

export function validateData(
  value: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, string | number | boolean | null>> {
  if (value === undefined) return {};
  const entries = Object.entries(value);
  if (entries.length > MAX_DATA_KEYS) {
    throw validationError([{ path: 'data', message: 'Notification data has too many keys.' }]);
  }
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, entry] of entries) {
    if (!DATA_KEY_PATTERN.test(key) || FORBIDDEN_DATA_KEYS.test(key)) {
      throw validationError([{ path: 'data', message: 'Notification data key is invalid.' }]);
    }
    if (
      entry !== null &&
      typeof entry !== 'string' &&
      typeof entry !== 'number' &&
      typeof entry !== 'boolean'
    ) {
      throw validationError([{ path: 'data', message: 'Notification data value is invalid.' }]);
    }
    if (typeof entry === 'number' && !Number.isFinite(entry)) {
      throw validationError([{ path: 'data', message: 'Notification data value is invalid.' }]);
    }
    result[key] = entry;
  }
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_DATA_BYTES) {
    throw validationError([{ path: 'data', message: 'Notification data is too large.' }]);
  }
  return result;
}

export interface CursorPosition {
  readonly createdAt: string;
  readonly id: string;
}

export function encodeCursor(createdAt: Date, id: string): string {
  const position: CursorPosition = { createdAt: createdAt.toISOString(), id };
  return Buffer.from(JSON.stringify(position), 'utf8').toString('base64url');
}

export function decodeCursor(value: string | undefined): CursorPosition | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { createdAt?: unknown }).createdAt === 'string' &&
      typeof (parsed as { id?: unknown }).id === 'string'
    ) {
      const createdAt = (parsed as { createdAt: string }).createdAt;
      if (Number.isNaN(Date.parse(createdAt))) throw new Error('invalid date');
      return { createdAt, id: (parsed as { id: string }).id };
    }
  } catch {
    // Reported as a client validation error below.
  }
  throw validationError([{ path: 'query.cursor', message: 'Invalid pagination cursor.' }]);
}

export function parseLimit(value: unknown, fallback = 20, maximum = 100): number {
  if (value === undefined) return fallback;
  const limit =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : Number.NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) {
    throw validationError([
      { path: 'query.limit', message: `Limit must be between 1 and ${maximum}.` },
    ]);
  }
  return limit;
}
