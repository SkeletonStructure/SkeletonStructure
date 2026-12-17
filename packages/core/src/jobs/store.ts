import { createHash, randomUUID } from 'node:crypto';

import { and, asc, eq, isNull, lt, lte, or } from 'drizzle-orm';

import type { HealthResult } from '../api/index.js';
import type { Database } from '../database/index.js';
import { jobs } from '../database/schema.js';
import { JobError } from './errors.js';
import type { JobExecutor, JobFailure, JobRecord, JobStore } from './types.js';

const NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;
const MAX_PAYLOAD_BYTES = 65_536;
const MAX_ERROR_CODE_LENGTH = 64;
const MAX_ERROR_MESSAGE_LENGTH = 200;

function assertName(value: string, field: string): void {
  if (!NAME_PATTERN.test(value)) {
    throw new JobError('JOB_INVALID_INPUT', `${field} is invalid.`);
  }
}

function assertOptionalIdempotencyKey(value: string | undefined): void {
  if (value !== undefined && !IDEMPOTENCY_PATTERN.test(value)) {
    throw new JobError('JOB_INVALID_INPUT', 'idempotencyKey is invalid.');
  }
}

function serializePayload(payload: unknown): string {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(payload ?? null);
  } catch {
    throw new JobError('JOB_INVALID_INPUT', 'payload must be JSON serializable.');
  }
  if (typeof serialized !== 'string') {
    throw new JobError('JOB_INVALID_INPUT', 'payload must be JSON serializable.');
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new JobError('JOB_INVALID_INPUT', 'payload is too large.');
  }
  return serialized;
}

function hashPayload(serialized: string): string {
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

function safeFailureMessage(message: string): string {
  const cleaned = [...message]
    .filter((character) => (character.codePointAt(0) ?? 0) > 0x1f)
    .join('')
    .slice(0, MAX_ERROR_MESSAGE_LENGTH);
  return cleaned.length > 0 ? cleaned : 'Job handler failed.';
}

function assertFailure(failure: JobFailure): void {
  if (
    failure.code.length === 0 ||
    failure.code.length > MAX_ERROR_CODE_LENGTH ||
    /[^A-Z0-9_]/.test(failure.code)
  ) {
    throw new JobError('JOB_INVALID_INPUT', 'Failure code is invalid.');
  }
}

function toJobRecord<TPayload>(row: typeof jobs.$inferSelect): JobRecord<TPayload> {
  return {
    id: row.id,
    queue: row.queue,
    type: row.type,
    payload: row.payload as TPayload,
    state: row.state as JobRecord['state'],
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    availableAt: row.availableAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.idempotencyKey === null ? {} : { idempotencyKey: row.idempotencyKey }),
    ...(row.lockedAt === null ? {} : { lockedAt: row.lockedAt }),
    ...(row.leaseExpiresAt === null ? {} : { leaseExpiresAt: row.leaseExpiresAt }),
    ...(row.leaseToken === null ? {} : { leaseToken: row.leaseToken }),
    ...(row.lastErrorCode === null ? {} : { lastErrorCode: row.lastErrorCode }),
    ...(row.lastErrorMessage === null ? {} : { lastErrorMessage: row.lastErrorMessage }),
  };
}

function executorOf(executor: JobExecutor | undefined, database: Database): Database['db'] {
  return (executor ?? database.db) as unknown as Database['db'];
}

/** PostgreSQL-backed at-least-once job queue using bounded leases and SKIP LOCKED. */
export function createJobStore(database: Database): JobStore {
  return {
    async enqueue(input, executor) {
      assertName(input.queue, 'queue');
      assertName(input.type, 'type');
      assertOptionalIdempotencyKey(input.idempotencyKey);
      const maxAttempts = input.maxAttempts ?? 5;
      if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) {
        throw new JobError('JOB_INVALID_INPUT', 'maxAttempts must be between 1 and 20.');
      }
      const serialized = serializePayload(input.payload);
      const payloadHash = hashPayload(serialized);
      const now = new Date();
      const values = {
        id: `job_${randomUUID()}`,
        queue: input.queue,
        type: input.type,
        payload: JSON.parse(serialized) as Record<string, unknown>,
        payloadHash,
        ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
        state: 'pending',
        attempts: 0,
        maxAttempts,
        availableAt: input.availableAt ?? now,
        createdAt: now,
        updatedAt: now,
      };

      const target = executorOf(executor, database);
      if (input.idempotencyKey === undefined) {
        const inserted = await target.insert(jobs).values(values).returning();
        return toJobRecord<typeof input.payload>(inserted[0] as typeof jobs.$inferSelect);
      }

      const inserted = await target.insert(jobs).values(values).onConflictDoNothing().returning();
      const row = inserted[0];
      if (row !== undefined) {
        return toJobRecord<typeof input.payload>(row);
      }

      const [existing] = await target
        .select()
        .from(jobs)
        .where(and(eq(jobs.queue, input.queue), eq(jobs.idempotencyKey, input.idempotencyKey)))
        .limit(1);
      if (
        existing === undefined ||
        existing.type !== input.type ||
        existing.payloadHash !== payloadHash
      ) {
        throw new JobError('JOB_IDEMPOTENCY_CONFLICT', 'The idempotency key was reused.');
      }
      return toJobRecord<typeof input.payload>(existing);
    },

    async claim(input) {
      assertName(input.queue, 'queue');
      if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) {
        throw new JobError('JOB_INVALID_INPUT', 'limit must be between 1 and 100.');
      }
      if (!Number.isInteger(input.leaseMs) || input.leaseMs < 1000) {
        throw new JobError('JOB_INVALID_INPUT', 'leaseMs must be at least 1000.');
      }
      const now = input.now ?? new Date();
      return database.transaction(async (tx) => {
        const candidates = await tx
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.queue, input.queue),
              eq(jobs.state, 'pending'),
              lte(jobs.availableAt, now),
              or(isNull(jobs.leaseExpiresAt), lt(jobs.leaseExpiresAt, now)),
            ),
          )
          .orderBy(asc(jobs.availableAt), asc(jobs.createdAt), asc(jobs.id))
          .limit(input.limit)
          .for('update', { skipLocked: true });

        const claimed: JobRecord[] = [];
        for (const candidate of candidates) {
          const attempts = candidate.attempts + 1;
          if (attempts > candidate.maxAttempts) {
            await tx
              .update(jobs)
              .set({ state: 'dead', leaseToken: null, leaseExpiresAt: null, updatedAt: now })
              .where(and(eq(jobs.id, candidate.id), eq(jobs.state, 'pending')));
            continue;
          }
          const leaseToken = `lease_${randomUUID()}`;
          const updated = await tx
            .update(jobs)
            .set({
              state: 'processing',
              attempts,
              leaseToken,
              lockedAt: now,
              leaseExpiresAt: new Date(now.getTime() + input.leaseMs),
              updatedAt: now,
            })
            .where(and(eq(jobs.id, candidate.id), eq(jobs.state, 'pending')))
            .returning();
          const row = updated[0];
          if (row !== undefined) claimed.push(toJobRecord(row));
        }
        return claimed;
      });
    },

    async get(id) {
      const [row] = await database.db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
      return row === undefined ? undefined : toJobRecord(row);
    },

    async complete(id, leaseToken, executor) {
      const now = new Date();
      const updated = await executorOf(executor, database)
        .update(jobs)
        .set({
          state: 'succeeded',
          leaseToken: null,
          lockedAt: null,
          leaseExpiresAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          updatedAt: now,
        })
        .where(and(eq(jobs.id, id), eq(jobs.state, 'processing'), eq(jobs.leaseToken, leaseToken)))
        .returning({ id: jobs.id });
      if (updated.length === 0) {
        throw new JobError('JOB_NOT_FOUND', 'Job lease is no longer valid.');
      }
    },

    async fail(id, leaseToken, failure, options = {}, executor) {
      assertFailure(failure);
      const now = new Date();
      const [current] = await database.db
        .select({ attempts: jobs.attempts, maxAttempts: jobs.maxAttempts })
        .from(jobs)
        .where(eq(jobs.id, id))
        .limit(1);
      if (current === undefined) {
        throw new JobError('JOB_NOT_FOUND', 'Job was not found.');
      }
      const exhausted = options.terminal === true || current.attempts >= current.maxAttempts;
      const updated = await executorOf(executor, database)
        .update(jobs)
        .set({
          state: exhausted ? 'dead' : 'pending',
          availableAt: exhausted ? now : (options.retryAt ?? now),
          leaseToken: null,
          lockedAt: null,
          leaseExpiresAt: null,
          lastErrorCode: failure.code,
          lastErrorMessage: safeFailureMessage(failure.message),
          updatedAt: now,
        })
        .where(and(eq(jobs.id, id), eq(jobs.state, 'processing'), eq(jobs.leaseToken, leaseToken)))
        .returning();
      const row = updated[0];
      if (row === undefined) {
        throw new JobError('JOB_NOT_FOUND', 'Job lease is no longer valid.');
      }
      return toJobRecord(row);
    },

    async recoverExpired(now) {
      const timestamp = now ?? new Date();
      return database.transaction(async (tx) => {
        const expired = await tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.state, 'processing'), lt(jobs.leaseExpiresAt, timestamp)));
        let recovered = 0;
        for (const row of expired) {
          const exhausted = row.attempts >= row.maxAttempts;
          const updated = await tx
            .update(jobs)
            .set({
              state: exhausted ? 'dead' : 'pending',
              availableAt: timestamp,
              leaseToken: null,
              lockedAt: null,
              leaseExpiresAt: null,
              lastErrorCode: exhausted ? 'JOB_LEASE_EXPIRED' : row.lastErrorCode,
              lastErrorMessage: exhausted
                ? 'Job lease expired after the final attempt.'
                : row.lastErrorMessage,
              updatedAt: timestamp,
            })
            .where(
              and(
                eq(jobs.id, row.id),
                eq(jobs.state, 'processing'),
                row.leaseToken === null
                  ? isNull(jobs.leaseToken)
                  : eq(jobs.leaseToken, row.leaseToken),
              ),
            )
            .returning({ id: jobs.id });
          recovered += updated.length;
        }
        return recovered;
      });
    },

    async health(): Promise<HealthResult> {
      try {
        await database.db.select({ id: jobs.id }).from(jobs).limit(1);
        return { status: 'ok' };
      } catch {
        return { status: 'error', reason: 'JOB_STORE_UNAVAILABLE' };
      }
    },
  };
}
