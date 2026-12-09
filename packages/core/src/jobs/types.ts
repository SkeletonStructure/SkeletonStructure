import type { ZodType } from 'zod';

import type { HealthResult } from '../api/index.js';
import type { Database, DatabaseTransaction } from '../database/index.js';
import type { Logger } from '../logging/index.js';

export const JOB_STATES = ['pending', 'processing', 'succeeded', 'failed', 'dead'] as const;

export type JobState = (typeof JOB_STATES)[number];

export type JobExecutor = Database['db'] | DatabaseTransaction;

export interface JobRecord<TPayload = unknown> {
  readonly id: string;
  readonly queue: string;
  readonly type: string;
  readonly payload: TPayload;
  readonly idempotencyKey?: string;
  readonly state: JobState;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly availableAt: Date;
  readonly lockedAt?: Date;
  readonly leaseExpiresAt?: Date;
  readonly leaseToken?: string;
  readonly lastErrorCode?: string;
  readonly lastErrorMessage?: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface EnqueueJobInput<TPayload = unknown> {
  readonly queue: string;
  readonly type: string;
  readonly payload: TPayload;
  readonly maxAttempts?: number;
  readonly availableAt?: Date;
  readonly idempotencyKey?: string;
}

export interface ClaimJobsInput {
  readonly queue: string;
  readonly limit: number;
  readonly leaseMs: number;
  readonly now?: Date;
}

export interface JobFailure {
  readonly code: string;
  readonly message: string;
}

export interface JobStore {
  enqueue<TPayload>(
    input: EnqueueJobInput<TPayload>,
    executor?: JobExecutor,
  ): Promise<JobRecord<TPayload>>;
  claim(input: ClaimJobsInput): Promise<readonly JobRecord[]>;
  get<TPayload = unknown>(id: string): Promise<JobRecord<TPayload> | undefined>;
  complete(id: string, leaseToken: string, executor?: JobExecutor): Promise<void>;
  fail(
    id: string,
    leaseToken: string,
    failure: JobFailure,
    options?: { readonly retryAt?: Date; readonly terminal?: boolean },
    executor?: JobExecutor,
  ): Promise<JobRecord>;
  recoverExpired(now?: Date): Promise<number>;
  health?(): Promise<HealthResult>;
}

export interface JobHandlerContext<TPayload = unknown> {
  readonly job: JobRecord<TPayload>;
}

export interface JobHandler<TPayload = unknown> {
  readonly type: string;
  readonly schema: ZodType<TPayload>;
  handle(payload: TPayload, context: JobHandlerContext<TPayload>): Promise<void> | void;
}

export interface JobWorkerOptions {
  readonly store: JobStore;
  readonly handlers: readonly JobHandler[];
  readonly queue: string;
  readonly pollIntervalMs?: number;
  readonly batchSize?: number;
  readonly concurrency?: number;
  readonly leaseMs?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly logger?: Logger;
  readonly audit?: {
    record(event: {
      readonly action: `jobs.${string}`;
      readonly outcome: 'success' | 'failure';
      readonly subjectId?: string;
      readonly metadata?: Record<string, string | number | boolean | null>;
    }): Promise<void>;
  };
  readonly now?: () => Date;
}

export interface BackgroundWorker {
  /** Starts accepting work; safe to call repeatedly. */
  start(): void;
  /** Stops claiming work and waits for the current batch to drain. */
  stop(): Promise<void>;
  /** Processes at most one batch; intended for tests and operator CLIs. */
  runOnce(): Promise<number>;
}
