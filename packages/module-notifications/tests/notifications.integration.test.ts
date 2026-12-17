import { createServer } from '@skeletonstructure/core/api';
import { type AppConfig, defineConfig, env, loadConfig } from '@skeletonstructure/core/config';
import { closeDatabase, type Database, initializeDatabase } from '@skeletonstructure/core/database';
import { composeModuleRegistry } from '@skeletonstructure/core/modules';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createNotificationsModule, runNotificationsMigrations } from '../src/index.js';

interface Envelope {
  readonly data?: Record<string, unknown>;
  readonly error?: { readonly code?: string };
}

let container: StartedPostgreSqlContainer | undefined;
let appConfig: AppConfig;
let database: Database;
let api: ReturnType<typeof createNotificationsModule>['api'];
let app: Awaited<ReturnType<typeof createServer>>;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('skeleton_test')
    .withUsername('skeleton')
    .withPassword('skeleton')
    .start();
  appConfig = await loadConfig({
    envFiles: false,
    environment: { DATABASE_URL: container.getConnectionUri() },
    config: () =>
      defineConfig({
        database: { url: env('DATABASE_URL') },
        security: { rateLimit: { enabled: false } },
        modules: { notifications: { enabled: true } },
      }),
  });
  database = await initializeDatabase(appConfig.database);
  await runNotificationsMigrations(database);

  const notifications = createNotificationsModule({ appConfig, database });
  api = notifications.api;
  const registry = composeModuleRegistry({
    appConfig,
    database,
    modules: [notifications.definition],
  });
  const activationReport = await registry.activate();
  app = await createServer({
    appConfig,
    database,
    activationReport,
    routeHandlers: notifications.routeHandlers,
    authenticator: {
      authenticate: async (request) => {
        const id = request.headers['x-user-id'];
        if (typeof id !== 'string') return undefined;
        return {
          id,
          permissions: ['notifications:read:self', 'notifications:update:self'],
        };
      },
    },
  });
}, 180_000);

beforeEach(async () => {
  await database.db.execute(sql`TRUNCATE TABLE notifications_notifications`);
});

afterAll(async () => {
  await app?.close();
  await database?.close();
  await closeDatabase();
  await container?.stop();
}, 60_000);

function bodyOf(response: { json(): unknown }): Envelope {
  return response.json() as Envelope;
}

describe('notifications module (Fastify + PostgreSQL integration)', () => {
  it('creates, lists, reads, and marks notifications for their owner only', async () => {
    const created = await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'Order confirmed',
      body: 'Your order is on its way.',
      data: { orderId: 'ord_1' },
    });

    const list = await app.inject({
      method: 'GET',
      url: '/v1/notifications',
      headers: { 'x-user-id': 'user_1' },
    });
    expect(list.statusCode).toBe(200);
    expect(bodyOf(list).data?.notifications).toHaveLength(1);

    const foreign = await app.inject({
      method: 'GET',
      url: '/v1/notifications',
      headers: { 'x-user-id': 'user_2' },
    });
    expect(bodyOf(foreign).data?.notifications).toEqual([]);

    const read = await app.inject({
      method: 'POST',
      url: `/v1/notifications/${created.id}/read`,
      headers: { 'x-user-id': 'user_1' },
    });
    expect(read.statusCode).toBe(200);
    const readNotification = bodyOf(read).data?.notification as Record<string, unknown> | undefined;
    expect(readNotification?.readAt).toBeTypeOf('string');

    const denied = await app.inject({
      method: 'POST',
      url: `/v1/notifications/${created.id}/read`,
      headers: { 'x-user-id': 'user_2' },
    });
    expect(denied.statusCode).toBe(404);
  });

  it('deduplicates by recipient and key and marks all read', async () => {
    const first = await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'Order confirmed',
      body: 'Body',
      dedupeKey: 'order:ord_1',
    });
    const second = await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'Order confirmed',
      body: 'Body',
      dedupeKey: 'order:ord_1',
    });
    expect(second.id).toBe(first.id);

    await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'Another order',
      body: 'Body',
    });
    expect(await api.markAllRead('user_1')).toBe(2);
    expect(await api.list({ recipientRef: 'user_1', unreadOnly: true })).toEqual({
      notifications: [],
    });
  });

  it('paginates forward without repeating or omitting notifications', async () => {
    await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'T1',
      body: 'Body',
    });
    await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'T2',
      body: 'Body',
    });
    await api.create({
      recipientRef: 'user_1',
      kind: 'order.confirmed',
      title: 'T3',
      body: 'Body',
    });

    const first = await api.list({ recipientRef: 'user_1', limit: 2 });
    expect(first.notifications.map((n) => n.title)).toEqual(['T1', 'T2']);
    expect(first.nextCursor).toBeTypeOf('string');

    const second = await api.list({
      recipientRef: 'user_1',
      limit: 2,
      ...(first.nextCursor === undefined ? {} : { cursor: first.nextCursor }),
    });
    expect(second.notifications.map((n) => n.title)).toEqual(['T3']);
    expect(second.nextCursor).toBeUndefined();
  });

  it('requires authentication and validates input', async () => {
    const unauthenticated = await app.inject({ method: 'GET', url: '/v1/notifications' });
    expect(unauthenticated.statusCode).toBe(401);

    await expect(
      api.create({
        recipientRef: 'user_1',
        kind: 'Invalid Kind',
        title: 'Title',
        body: 'Body',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
