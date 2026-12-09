import { createHash, randomUUID } from 'node:crypto';

import { validationError } from '@skeletonstructure/core/api';

import {
  PAYMENT_INTENT_STATUSES,
  type PaymentIntentStatus,
  type PaymentMetadata,
} from './types.js';

const PROVIDER_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const REFERENCE_PATTERN = /^[A-Za-z0-9_.:-]{1,200}$/;
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const METADATA_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const FORBIDDEN_METADATA_KEYS = /password|token|secret|cookie|authorization|databaseurl|card/i;
const MAX_METADATA_BYTES = 16_384;
const MAX_METADATA_KEYS = 32;
const MAX_AMOUNT = 2_147_483_647;

export function newPrefixedId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

export function assertProvider(value: string): void {
  if (!PROVIDER_PATTERN.test(value)) {
    throw validationError([{ path: 'provider', message: 'Payment provider is invalid.' }]);
  }
}

export function assertReference(value: string): void {
  if (!REFERENCE_PATTERN.test(value)) {
    throw validationError([{ path: 'reference', message: 'Payment reference is invalid.' }]);
  }
}

export function assertIdempotencyKey(value: string | undefined): void {
  if (value !== undefined && !IDEMPOTENCY_PATTERN.test(value)) {
    throw validationError([
      {
        path: 'headers.idempotency-key',
        message: 'Idempotency-Key must be 1 to 200 safe characters.',
      },
    ]);
  }
}

export function assertAmount(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_AMOUNT) {
    throw validationError([
      { path: 'amount', message: 'Amount must be a positive integer in minor units.' },
    ]);
  }
}

export function assertCurrency(value: string): void {
  if (!CURRENCY_PATTERN.test(value)) {
    throw validationError([{ path: 'currency', message: 'Currency must be an ISO 4217 code.' }]);
  }
}

export function assertStatus(value: string): asserts value is PaymentIntentStatus {
  if (!(PAYMENT_INTENT_STATUSES as readonly string[]).includes(value)) {
    throw validationError([{ path: 'status', message: 'Payment status is invalid.' }]);
  }
}

export function validateMetadata(
  value: Readonly<Record<string, unknown>> | undefined,
): PaymentMetadata {
  if (value === undefined) return {};
  const entries = Object.entries(value);
  if (entries.length > MAX_METADATA_KEYS) {
    throw validationError([{ path: 'metadata', message: 'Payment metadata has too many keys.' }]);
  }
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, entry] of entries) {
    if (!METADATA_KEY_PATTERN.test(key) || FORBIDDEN_METADATA_KEYS.test(key)) {
      throw validationError([{ path: 'metadata', message: 'Payment metadata key is invalid.' }]);
    }
    if (
      entry !== null &&
      typeof entry !== 'string' &&
      typeof entry !== 'number' &&
      typeof entry !== 'boolean'
    ) {
      throw validationError([{ path: 'metadata', message: 'Payment metadata value is invalid.' }]);
    }
    if (typeof entry === 'number' && !Number.isFinite(entry)) {
      throw validationError([{ path: 'metadata', message: 'Payment metadata value is invalid.' }]);
    }
    result[key] = entry;
  }
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > MAX_METADATA_BYTES) {
    throw validationError([{ path: 'metadata', message: 'Payment metadata is too large.' }]);
  }
  return result;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object' && value !== null) {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) result[key] = canonicalize(source[key]);
    return result;
  }
  return value;
}

export function hashRequest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(value)), 'utf8')
    .digest('hex');
}

interface CursorPosition {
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
