import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeDatabase, type Database, initializeDatabase } from '../../src/database/index.js';
import { createJobStore, JobError } from '../../src/jobs/index.js';

let container: StartedPostgreSqlContainer | undefined;
let database: Database;
let store: ReturnType<typeof createJobStore>;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('skeleton_test')
    .withUsername('skeleton')
    .withPassword('skeleton')
    .start();
  database = await initializeDatabase({
    url: container.getConnectionUri(),
    ssl: false,
    pool: { max: 5, idleTimeoutMs: 30_000, connectTimeoutMs: 10_000 },
  });
  await database.migrate();
  store = createJobStore(database);
}, 180_000);

beforeEach(async () => {
  await database.db.execute(sql`TRUNCATE TABLE core_jobs`);
});

afterAll(async () => {
  await closeDatabase();
  await container?.stop();
}, 60_000);

const base = {
  queue: 'default',
  type: 'email.send',
  payload: { to: 'a@example.com' },
} as const;

describe('PostgreSQL job store (integration)', () => {
  it('enqueues idempotently and rejects a reused key with different payload', async () => {
    const first = await store.enqueue({ ...base, idempotencyKey: 'send-1' }, undefined);
    const replay = await store.enqueue({ ...base, idempotencyKey: 'send-1' }, undefined);
    expect(replay.id).toBe(first.id);

    await expect(
      store.enqueue({ ...base, payload: { to: 'b@example.com' }, idempotencyKey: 'send-1' }),
    ).rejects.toMatchObject({ code: 'JOB_IDEMPOTENCY_CONFLICT' });
  });

  it('leases a job once, completes it, and refuses a stale lease', async () => {
    await store.enqueue(base);
    const [claimed] = await store.claim({ queue: 'default', limit: 10, leaseMs: 30_000 });
    expect(claimed).toMatchObject({ type: 'email.send', state: 'processing', attempts: 1 });
    expect(claimed?.leaseToken).toBeDefined();

    expect(await store.claim({ queue: 'default', limit: 10, leaseMs: 30_000 })).toEqual([]);

    await store.complete(claimed?.id ?? '', claimed?.leaseToken ?? '');
    expect(await store.get(claimed?.id ?? '')).toMatchObject({ state: 'succeeded' });
    await expect(
      store.complete(claimed?.id ?? '', claimed?.leaseToken ?? ''),
    ).rejects.toBeInstanceOf(JobError);
  });

  it('defers retries until availableAt and moves exhausted jobs to dead', async () => {
    const enqueued = await store.enqueue({ ...base, maxAttempts: 2 });
    const now = new Date();
    const [claimed] = await store.claim({
      queue: 'default',
      limit: 1,
      leaseMs: 30_000,
      now,
    });
    expect(claimed?.id).toBe(enqueued.id);

    const retryAt = new Date(now.getTime() + 60_000);
    const failed = await store.fail(
      enqueued.id,
      claimed?.leaseToken ?? '',
      { code: 'JOB_HANDLER_FAILED', message: 'boom' },
      { retryAt },
    );
    expect(failed.state).toBe('pending');
    expect(await store.claim({ queue: 'default', limit: 1, leaseMs: 30_000, now })).toEqual([]);

    const [retried] = await store.claim({
      queue: 'default',
      limit: 1,
      leaseMs: 30_000,
      now: retryAt,
    });
    expect(retried?.attempts).toBe(2);

    const dead = await store.fail(enqueued.id, retried?.leaseToken ?? '', {
      code: 'JOB_HANDLER_FAILED',
      message: 'boom again',
    });
    expect(dead.state).toBe('dead');
  });

  it('recovers expired leases and eventually dead-letters exhausted attempts', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const enqueued = await store.enqueue({ ...base, maxAttempts: 1, availableAt: now });
    const [claimed] = await store.claim({ queue: 'default', limit: 1, leaseMs: 1000, now });
    expect(claimed?.id).toBe(enqueued.id);

    const later = new Date(now.getTime() + 5000);
    expect(await store.recoverExpired(later)).toBe(1);
    expect(await store.get(enqueued.id)).toMatchObject({ state: 'dead' });
  });

  it('validates queue names before touching the database', async () => {
    await expect(store.enqueue({ ...base, queue: 'Invalid Queue' })).rejects.toMatchObject({
      code: 'JOB_INVALID_INPUT',
    });
  });
});
