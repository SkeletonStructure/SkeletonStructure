import { HttpError, validationError } from '@skeletonstructure/core/api';
import type { Database } from '@skeletonstructure/core/database';
import { and, asc, eq, isNull, lt, or } from 'drizzle-orm';

import { notifications as notificationsTable } from './schema.js';
import type {
  CreateNotificationInput,
  ListNotificationsInput,
  Notification,
  NotificationData,
  NotificationPage,
  NotificationsConfig,
} from './types.js';
import {
  assertDedupeKey,
  assertKind,
  assertRecipient,
  decodeCursor,
  encodeCursor,
  newPrefixedId,
  parseLimit,
  validateData,
} from './util.js';

function toNotification(row: typeof notificationsTable.$inferSelect): Notification {
  return {
    id: row.id,
    recipientRef: row.recipientRef,
    kind: row.kind,
    title: row.title,
    body: row.body,
    data: row.data,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.dedupeKey === null ? {} : { dedupeKey: row.dedupeKey }),
    ...(row.readAt === null ? {} : { readAt: row.readAt }),
  };
}

function validateText(title: string, body: string): void {
  if (title.length < 1 || title.length > 200) {
    throw validationError([
      { path: 'title', message: 'Title must be between 1 and 200 characters.' },
    ]);
  }
  if (body.length > 4000) {
    throw validationError([{ path: 'body', message: 'Body must not exceed 4000 characters.' }]);
  }
}

export interface NotificationsService {
  create(input: CreateNotificationInput): Promise<Notification>;
  list(input: ListNotificationsInput): Promise<NotificationPage>;
  markRead(id: string, recipientRef: string): Promise<Notification>;
  markAllRead(recipientRef: string): Promise<number>;
}

export function createNotificationsService(
  database: Database,
  _config: NotificationsConfig = {},
): NotificationsService {
  async function ownedOrThrow(id: string, recipientRef: string): Promise<Notification> {
    assertRecipient(recipientRef);
    const [row] = await database.db
      .select()
      .from(notificationsTable)
      .where(and(eq(notificationsTable.id, id), eq(notificationsTable.recipientRef, recipientRef)))
      .limit(1);
    if (row === undefined) {
      throw new HttpError({ status: 404, code: 'NOT_FOUND' });
    }
    return toNotification(row);
  }

  return {
    async create(input) {
      assertRecipient(input.recipientRef);
      assertKind(input.kind);
      assertDedupeKey(input.dedupeKey);
      validateText(input.title, input.body);
      const data = validateData(input.data as Readonly<Record<string, unknown>> | undefined);
      const now = new Date();
      const values = {
        id: newPrefixedId('ntf'),
        recipientRef: input.recipientRef,
        kind: input.kind,
        title: input.title,
        body: input.body,
        data,
        ...(input.dedupeKey === undefined ? {} : { dedupeKey: input.dedupeKey }),
        createdAt: now,
        updatedAt: now,
      };

      return database.transaction(async (tx) => {
        if (input.dedupeKey === undefined) {
          const [row] = await tx.insert(notificationsTable).values(values).returning();
          if (row === undefined) throw new Error('Notification insert returned no row.');
          return toNotification(row);
        }

        const [inserted] = await tx
          .insert(notificationsTable)
          .values(values)
          .onConflictDoNothing()
          .returning();
        if (inserted !== undefined) return toNotification(inserted);

        const [existing] = await tx
          .select()
          .from(notificationsTable)
          .where(
            and(
              eq(notificationsTable.recipientRef, input.recipientRef),
              eq(notificationsTable.dedupeKey, input.dedupeKey),
            ),
          )
          .limit(1);
        if (existing === undefined) {
          throw new HttpError({ status: 409, code: 'CONFLICT' });
        }
        return toNotification(existing);
      });
    },

    async list(input) {
      assertRecipient(input.recipientRef);
      const limit = parseLimit(input.limit);
      const cursor = decodeCursor(input.cursor);
      const conditions = [eq(notificationsTable.recipientRef, input.recipientRef)];
      if (input.unreadOnly === true) conditions.push(isNull(notificationsTable.readAt));
      if (cursor !== undefined) {
        const createdAt = new Date(cursor.createdAt);
        const cursorCondition = or(
          lt(notificationsTable.createdAt, createdAt),
          and(eq(notificationsTable.createdAt, createdAt), lt(notificationsTable.id, cursor.id)),
        );
        if (cursorCondition !== undefined) conditions.push(cursorCondition);
      }

      const rows = await database.db
        .select()
        .from(notificationsTable)
        .where(and(...conditions))
        .orderBy(asc(notificationsTable.createdAt), asc(notificationsTable.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const pageRows = rows.slice(0, limit);
      const last = pageRows[pageRows.length - 1];
      return {
        notifications: pageRows.map(toNotification),
        ...(hasMore && last !== undefined
          ? { nextCursor: encodeCursor(last.createdAt, last.id) }
          : {}),
      };
    },

    async markRead(id, recipientRef) {
      const existing = await ownedOrThrow(id, recipientRef);
      if (existing.readAt !== undefined) return existing;
      const now = new Date();
      const [row] = await database.db
        .update(notificationsTable)
        .set({ readAt: now, updatedAt: now })
        .where(
          and(
            eq(notificationsTable.id, id),
            eq(notificationsTable.recipientRef, recipientRef),
            isNull(notificationsTable.readAt),
          ),
        )
        .returning();
      if (row !== undefined) return toNotification(row);
      return ownedOrThrow(id, recipientRef);
    },

    async markAllRead(recipientRef) {
      assertRecipient(recipientRef);
      const rows = await database.db
        .update(notificationsTable)
        .set({ readAt: new Date(), updatedAt: new Date() })
        .where(
          and(eq(notificationsTable.recipientRef, recipientRef), isNull(notificationsTable.readAt)),
        )
        .returning({ id: notificationsTable.id });
      return rows.length;
    },
  };
}

export type { NotificationData };
