import type { JobError, JobErrorCode } from './errors.js';
import { JobError as JobFailureError } from './errors.js';
import type { BackgroundWorker, JobHandler, JobRecord, JobWorkerOptions } from './types.js';

const NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

interface ResolvedWorkerOptions {
  readonly store: JobWorkerOptions['store'];
  readonly handlers: readonly JobHandler[];
  readonly queue: string;
  readonly pollIntervalMs: number;
  readonly batchSize: number;
  readonly concurrency: number;
  readonly leaseMs: number;
  readonly baseRetryDelayMs: number;
  readonly maxRetryDelayMs: number;
  readonly logger: JobWorkerOptions['logger'];
  readonly audit: JobWorkerOptions['audit'];
  readonly now: () => Date;
}

function isJobError(error: unknown): error is JobError {
  return error instanceof JobFailureError;
}

function failureCode(error: unknown): JobErrorCode | string {
  if (isJobError(error)) return error.code;
  return 'JOB_HANDLER_FAILED';
}

function failureMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return 'Job handler failed.';
}

function resolveOptions(options: JobWorkerOptions): ResolvedWorkerOptions {
  if (!NAME_PATTERN.test(options.queue)) {
    throw new JobFailureError('JOB_INVALID_INPUT', 'queue is invalid.');
  }
  const seen = new Set<string>();
  for (const handler of options.handlers) {
    if (!NAME_PATTERN.test(handler.type)) {
      throw new JobFailureError('JOB_INVALID_INPUT', 'Handler type is invalid.');
    }
    if (seen.has(handler.type)) {
      throw new JobFailureError('JOB_INVALID_INPUT', 'Handler type is registered more than once.');
    }
    seen.add(handler.type);
    if (typeof handler.schema?.safeParse !== 'function') {
      throw new JobFailureError('JOB_INVALID_INPUT', 'Handler schema is invalid.');
    }
    if (typeof handler.handle !== 'function') {
      throw new JobFailureError('JOB_INVALID_INPUT', 'Handler is missing handle().');
    }
  }

  const pollIntervalMs = options.pollIntervalMs ?? 1000;
  const batchSize = options.batchSize ?? 10;
  const concurrency = options.concurrency ?? 4;
  const leaseMs = options.leaseMs ?? 30_000;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 1000;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? 60_000;
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 100) {
    throw new JobFailureError('JOB_INVALID_INPUT', 'pollIntervalMs must be at least 100.');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new JobFailureError('JOB_INVALID_INPUT', 'batchSize must be between 1 and 100.');
  }
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) {
    throw new JobFailureError('JOB_INVALID_INPUT', 'concurrency must be between 1 and 32.');
  }
  if (!Number.isInteger(leaseMs) || leaseMs < 1000) {
    throw new JobFailureError('JOB_INVALID_INPUT', 'leaseMs must be at least 1000.');
  }
  if (
    !Number.isInteger(baseRetryDelayMs) ||
    baseRetryDelayMs < 0 ||
    !Number.isInteger(maxRetryDelayMs) ||
    maxRetryDelayMs < baseRetryDelayMs
  ) {
    throw new JobFailureError('JOB_INVALID_INPUT', 'Retry delays are invalid.');
  }
  if (options.now !== undefined && typeof options.now !== 'function') {
    throw new JobFailureError('JOB_INVALID_INPUT', 'now must be a function.');
  }

  return {
    store: options.store,
    handlers: options.handlers,
    queue: options.queue,
    pollIntervalMs,
    batchSize,
    concurrency,
    leaseMs,
    baseRetryDelayMs,
    maxRetryDelayMs,
    logger: options.logger,
    audit: options.audit,
    now: options.now ?? (() => new Date()),
  };
}

/** Optional in-process worker. Applications own startup, shutdown, and handler registration. */
export function createBackgroundWorker(options: JobWorkerOptions): BackgroundWorker {
  const resolved = resolveOptions(options);
  const handlers = new Map(resolved.handlers.map((handler) => [handler.type, handler]));
  const inFlight = new Set<Promise<void>>();
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activeBatch: Promise<number> | undefined;

  const recordAudit = async (
    action: `jobs.${string}`,
    outcome: 'success' | 'failure',
    job: JobRecord,
    metadata: Record<string, string | number | boolean | null> = {},
  ): Promise<void> => {
    if (resolved.audit === undefined) return;
    try {
      await resolved.audit.record({
        action,
        outcome,
        subjectId: job.id,
        metadata: { queue: job.queue, type: job.type, attempts: job.attempts, ...metadata },
      });
    } catch {
      resolved.logger?.warn('audit.record_failed', { action });
    }
  };

  const retryDelay = (attempts: number): number =>
    Math.min(resolved.maxRetryDelayMs, resolved.baseRetryDelayMs * 2 ** Math.max(0, attempts - 1));

  const processJob = async (job: JobRecord): Promise<void> => {
    const task = (async () => {
      const handler = handlers.get(job.type);
      if (handler === undefined) {
        await resolved.store.fail(
          job.id,
          job.leaseToken ?? '',
          {
            code: 'JOB_HANDLER_MISSING',
            message: 'No handler is registered for this job type.',
          },
          { terminal: true },
        );
        await recordAudit('jobs.handler_failure', 'failure', job, { code: 'JOB_HANDLER_MISSING' });
        return;
      }

      const parsed = handler.schema.safeParse(job.payload);
      if (!parsed.success) {
        await resolved.store.fail(
          job.id,
          job.leaseToken ?? '',
          {
            code: 'JOB_INVALID_PAYLOAD',
            message: 'Job payload failed schema validation.',
          },
          { terminal: true },
        );
        await recordAudit('jobs.handler_failure', 'failure', job, { code: 'JOB_INVALID_PAYLOAD' });
        return;
      }

      try {
        await handler.handle(parsed.data, { job });
        await resolved.store.complete(job.id, job.leaseToken ?? '');
        await recordAudit('jobs.handler_success', 'success', job);
        resolved.logger?.debug('jobs.job_completed', { queue: job.queue, type: job.type });
      } catch (error) {
        const code = failureCode(error);
        const retryAt = new Date(resolved.now().getTime() + retryDelay(job.attempts));
        try {
          await resolved.store.fail(
            job.id,
            job.leaseToken ?? '',
            { code, message: failureMessage(error) },
            { retryAt },
          );
        } catch (failError) {
          resolved.logger?.error('jobs.fail_failed', { code: failureCode(failError) });
        }
        await recordAudit('jobs.handler_failure', 'failure', job, { code });
        resolved.logger?.warn('jobs.job_failed', { queue: job.queue, type: job.type, code });
      }
    })();

    inFlight.add(task);
    try {
      await task;
    } finally {
      inFlight.delete(task);
    }
  };

  const runBatch = async (): Promise<number> => {
    const now = resolved.now();
    const claimed = await resolved.store.claim({
      queue: resolved.queue,
      limit: resolved.batchSize,
      leaseMs: resolved.leaseMs,
      now,
    });
    const pending = [...claimed];
    const active = new Set<Promise<void>>();
    while (pending.length > 0) {
      while (active.size < resolved.concurrency && pending.length > 0) {
        const job = pending.shift();
        if (job === undefined) break;
        const task = processJob(job).finally(() => active.delete(task));
        active.add(task);
      }
      if (active.size === 0) break;
      await Promise.all([...active]);
    }
    return claimed.length;
  };

  const runOnceWithGuard = async (guard: () => boolean): Promise<number> => {
    if (activeBatch !== undefined) return activeBatch;
    activeBatch = (async () => {
      try {
        await resolved.store.recoverExpired(resolved.now());
      } catch (error) {
        resolved.logger?.error('jobs.recovery_failed', { code: failureCode(error) });
      }
      return guard() ? runBatch() : 0;
    })();
    try {
      return await activeBatch;
    } finally {
      activeBatch = undefined;
    }
  };

  const runOnce = (): Promise<number> => runOnceWithGuard(() => true);

  const schedule = (): void => {
    if (!started || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void tick();
    }, resolved.pollIntervalMs);
    timer.unref?.();
  };

  const tick = async (): Promise<void> => {
    if (!started) return;
    try {
      await runOnceWithGuard(() => started);
    } catch (error) {
      resolved.logger?.error('jobs.poll_failed', { code: failureCode(error) });
    } finally {
      schedule();
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      void tick();
    },
    async stop() {
      started = false;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      // A poll may already have claimed work without registering it in
      // `inFlight` yet, so drain the active batch before snapshotting in-flight
      // handlers.
      if (activeBatch !== undefined) {
        await Promise.allSettled([activeBatch]);
      }
      await Promise.allSettled([...inFlight]);
    },
    runOnce,
  };
}
