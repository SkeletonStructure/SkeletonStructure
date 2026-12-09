import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  createBackgroundWorker,
  type EnqueueJobInput,
  type JobFailure,
  type JobRecord,
  type JobStore,
} from '../../src/jobs/index.js';

interface FakeStore extends JobStore {
  readonly jobs: JobRecord[];
  readonly completed: string[];
  readonly failures: {
    readonly id: string;
    readonly failure: JobFailure;
    readonly retryAt?: Date;
    readonly terminal?: boolean;
  }[];
  recoveries: number;
}

function makeStore(jobs: JobRecord[]): FakeStore {
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const completed: string[] = [];
  const failures: FakeStore['failures'] = [];
  const store: FakeStore = {
    jobs,
    completed,
    failures,
    recoveries: 0,
    async enqueue<TPayload>(input: EnqueueJobInput<TPayload>) {
      const job: JobRecord<TPayload> = {
        id: `job_${jobs.length + 1}`,
        queue: input.queue,
        type: input.type,
        payload: input.payload,
        state: 'pending',
        attempts: 0,
        maxAttempts: input.maxAttempts ?? 5,
        availableAt: input.availableAt ?? new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      jobs.push(job as JobRecord);
      byId.set(job.id, job as JobRecord);
      return job;
    },
    async claim() {
      return jobs.filter((job) => job.state === 'pending');
    },
    async get<TPayload = unknown>(id: string) {
      return byId.get(id) as JobRecord<TPayload> | undefined;
    },
    async complete(id) {
      completed.push(id);
    },
    async fail(id, _leaseToken, failure, options = {}) {
      failures.push({
        id,
        failure,
        ...(options.retryAt === undefined ? {} : { retryAt: options.retryAt }),
        ...(options.terminal === undefined ? {} : { terminal: options.terminal }),
      });
      return byId.get(id) as JobRecord;
    },
    async recoverExpired() {
      store.recoveries += 1;
      return 0;
    },
  };
  return store;
}

function job(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: 'job_1',
    queue: 'default',
    type: 'email.send',
    payload: { to: 'a@example.com' },
    state: 'pending',
    attempts: 1,
    maxAttempts: 3,
    availableAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    leaseToken: 'lease_1',
    ...overrides,
  };
}

const handler = {
  type: 'email.send',
  schema: z.object({ to: z.string().email() }),
  handle: vi.fn(async () => undefined),
};

describe('background worker', () => {
  it('claims, runs, and completes a valid job', async () => {
    const store = makeStore([job()]);
    const worker = createBackgroundWorker({ store, handlers: [handler], queue: 'default' });
    expect(await worker.runOnce()).toBe(1);
    expect(handler.handle).toHaveBeenCalledWith({ to: 'a@example.com' }, expect.anything());
    expect(store.completed).toEqual(['job_1']);
    expect(store.failures).toEqual([]);
    expect(store.recoveries).toBe(1);
  });

  it('terminally fails a job whose payload does not match the handler schema', async () => {
    handler.handle.mockClear();
    const store = makeStore([job({ payload: { to: 'not-an-email' } })]);
    const worker = createBackgroundWorker({ store, handlers: [handler], queue: 'default' });
    await worker.runOnce();
    expect(handler.handle).not.toHaveBeenCalled();
    expect(store.failures).toEqual([
      {
        id: 'job_1',
        failure: {
          code: 'JOB_INVALID_PAYLOAD',
          message: 'Job payload failed schema validation.',
        },
        terminal: true,
      },
    ]);
  });

  it('terminally fails a job with no registered handler', async () => {
    const store = makeStore([job({ type: 'unknown.type' })]);
    const worker = createBackgroundWorker({ store, handlers: [handler], queue: 'default' });
    await worker.runOnce();
    expect(store.failures[0]).toMatchObject({
      id: 'job_1',
      failure: { code: 'JOB_HANDLER_MISSING' },
      terminal: true,
    });
  });

  it('schedules an exponential retry when the handler throws', async () => {
    const failingHandler = {
      type: 'email.send',
      schema: z.object({ to: z.string() }),
      handle: vi.fn(async () => {
        throw new Error('smtp unavailable');
      }),
    };
    const now = new Date('2026-01-01T00:00:00.000Z');
    const store = makeStore([job({ attempts: 3 })]);
    const worker = createBackgroundWorker({
      store,
      handlers: [failingHandler],
      queue: 'default',
      baseRetryDelayMs: 1000,
      maxRetryDelayMs: 5000,
      now: () => now,
    });
    await worker.runOnce();
    expect(store.failures[0]).toMatchObject({
      id: 'job_1',
      failure: { code: 'JOB_HANDLER_FAILED', message: 'smtp unavailable' },
    });
    expect(store.failures[0]?.terminal).toBeUndefined();
    expect(store.failures[0]?.retryAt?.toISOString()).toBe('2026-01-01T00:00:04.000Z');
  });

  it('waits for in-flight work when stopped', async () => {
    let release: (() => void) | undefined;
    const blockingHandler = {
      type: 'email.send',
      schema: z.object({ to: z.string() }),
      handle: vi.fn(
        async () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      ),
    };
    const store = makeStore([job()]);
    const worker = createBackgroundWorker({
      store,
      handlers: [blockingHandler],
      queue: 'default',
      pollIntervalMs: 60_000,
    });
    worker.start();
    await vi.waitFor(() => expect(blockingHandler.handle).toHaveBeenCalled());
    const stopped = worker.stop();
    let resolved = false;
    void stopped.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
    release?.();
    await stopped;
    expect(store.completed).toEqual(['job_1']);
  });
});
