import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Core owns one infrastructure table: the append-only security audit log.
 * Application domain tables remain module-local.
 */
export const auditEvents = pgTable(
  'core_audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
    requestId: text('request_id'),
    actorId: text('actor_id'),
    subjectId: text('subject_id'),
    action: text('action').notNull(),
    outcome: text('outcome').notNull(),
    metadata: jsonb('metadata')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
  },
  (table) => [
    index('core_audit_events_occurred_at_idx').on(table.occurredAt),
    index('core_audit_events_actor_id_idx').on(table.actorId),
    index('core_audit_events_request_id_idx').on(table.requestId),
    check('core_audit_events_outcome_check', sql`${table.outcome} in ('success', 'failure')`),
  ],
);

/**
 * Durable at-least-once work queue. Jobs are infrastructure state: applications
 * register typed handlers and own their payload semantics.
 */
export const jobs = pgTable(
  'core_jobs',
  {
    id: text('id').primaryKey(),
    queue: text('queue').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    payloadHash: text('payload_hash').notNull(),
    idempotencyKey: text('idempotency_key'),
    state: text('state').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    leaseToken: text('lease_token'),
    lastErrorCode: text('last_error_code'),
    lastErrorMessage: text('last_error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'core_jobs_state_check',
      sql`${table.state} in ('pending', 'processing', 'succeeded', 'failed', 'dead')`,
    ),
    check('core_jobs_attempts_check', sql`${table.attempts} >= 0`),
    check(
      'core_jobs_max_attempts_check',
      sql`${table.maxAttempts} > 0 and ${table.maxAttempts} <= 20`,
    ),
    uniqueIndex('core_jobs_queue_idempotency_key_unique').on(table.queue, table.idempotencyKey),
    index('core_jobs_claim_idx').on(table.queue, table.state, table.availableAt),
    index('core_jobs_lease_idx').on(table.leaseExpiresAt),
  ],
);
