import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Provider-agnostic payment intent. It deliberately holds no card data, order
 * status, or provider SDK state: applications own order semantics and the
 * provider integration.
 */
export const paymentIntents = pgTable(
  'payments_payment_intents',
  {
    id: text('id').primaryKey(),
    ownerRef: text('owner_ref').notNull(),
    reference: text('reference').notNull(),
    provider: text('provider').notNull(),
    amount: integer('amount').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    status: text('status').notNull().default('requires_payment'),
    providerReference: text('provider_reference'),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    failureCode: text('failure_code'),
    failureMessage: text('failure_message'),
    canceledAt: timestamp('canceled_at', { withTimezone: true }),
    succeededAt: timestamp('succeeded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('payments_payment_intents_amount_check', sql`${table.amount} > 0`),
    check(
      'payments_payment_intents_status_check',
      sql`${table.status} in ('requires_payment', 'processing', 'succeeded', 'canceled', 'failed')`,
    ),
    check('payments_payment_intents_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      'payments_payment_intents_metadata_check',
      sql`jsonb_typeof(${table.metadata}) = 'object'`,
    ),
    uniqueIndex('payments_payment_intents_owner_idempotency_key_unique').on(
      table.ownerRef,
      table.idempotencyKey,
    ),
    uniqueIndex('payments_payment_intents_provider_reference_unique').on(table.providerReference),
    index('payments_payment_intents_owner_created_idx').on(
      table.ownerRef,
      table.createdAt,
      table.id,
    ),
    index('payments_payment_intents_reference_idx').on(table.reference),
  ],
);

/** Deduplicates provider webhook deliveries without storing raw payloads. */
export const paymentWebhookEvents = pgTable('payments_webhook_events', {
  providerEventId: text('provider_event_id').primaryKey(),
  type: text('type').notNull(),
  providerReference: text('provider_reference').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
});
