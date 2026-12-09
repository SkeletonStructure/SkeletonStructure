import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const notifications = pgTable(
  'notifications_notifications',
  {
    id: text('id').primaryKey(),
    recipientRef: text('recipient_ref').notNull(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    data: jsonb('data')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
    dedupeKey: text('dedupe_key'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'notifications_notifications_kind_check',
      sql`${table.kind} ~ '^[a-z][a-z0-9_.-]{0,63}$'`,
    ),
    check(
      'notifications_notifications_title_check',
      sql`char_length(${table.title}) between 1 and 200`,
    ),
    check('notifications_notifications_body_check', sql`char_length(${table.body}) <= 4000`),
    check('notifications_notifications_data_check', sql`jsonb_typeof(${table.data}) = 'object'`),
    index('notifications_recipient_created_idx').on(table.recipientRef, table.createdAt),
    uniqueIndex('notifications_recipient_dedupe_unique').on(table.recipientRef, table.dedupeKey),
  ],
);
