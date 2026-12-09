import { createHmac } from 'node:crypto';

import { createServer } from '@skeletonstructure/core/api';
import { type AppConfig, defineConfig, env, loadConfig } from '@skeletonstructure/core/config';
import { closeDatabase, type Database, initializeDatabase } from '@skeletonstructure/core/database';
import { composeModuleRegistry } from '@skeletonstructure/core/modules';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createPaymentsModule,
  type PaymentProviderPort,
  runPaymentsMigrations,
} from '../src/index.js';

const WEBHOOK_SECRET = 'whsec_test_secret';
const NOW = new Date('2026-01-01T00:00:00.000Z');

interface Envelope {
  readonly data?: Record<string, unknown>;
  readonly error?: { readonly code?: string };
}

let container: StartedPostgreSqlContainer | undefined;
let appConfig: AppConfig;
let database: Database;
let api: ReturnType<typeof createPaymentsModule>['api'];
let providerSequence = 0;
let provider: PaymentProviderPort & {
  createIntent: ReturnType<typeof vi.fn>;
  cancelIntent: ReturnType<typeof vi.fn>;
};
let app: Awaited<ReturnType<typeof createServer>>;

function sign(body: string, timestamp = String(Math.floor(NOW.getTime() / 1000))): string {
  return createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${body}`, 'utf8').digest('hex');
}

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
        modules: {
          payments: { enabled: true, defaultProvider: 'generic', requireIdempotencyKey: true },
        },
      }),
  });
  database = await initializeDatabase(appConfig.database);
  await runPaymentsMigrations(database);

  provider = {
    id: 'fake',
    createIntent: vi.fn(async () => ({ providerReference: `pi_external_${++providerSequence}` })),
    cancelIntent: vi.fn(async () => undefined),
  } as unknown as typeof provider;

  const payments = createPaymentsModule({
    appConfig,
    database,
    provider,
    webhookSecret: WEBHOOK_SECRET,
    now: () => NOW,
  });
  api = payments.api;
  const registry = composeModuleRegistry({
    appConfig,
    database,
    modules: [payments.definition],
  });
  const activationReport = await registry.activate();
  app = await createServer({
    appConfig,
    database,
    activationReport,
    routeHandlers: payments.routeHandlers,
    authenticator: {
      authenticate: async (request) => {
        const id = request.headers['x-user-id'];
        if (typeof id !== 'string') return undefined;
        return {
          id,
          permissions: ['payments:create', 'payments:read:self', 'payments:cancel:self'],
        };
      },
    },
  });
}, 180_000);

beforeEach(async () => {
  await database.db.execute(sql`TRUNCATE TABLE payments_payment_intents, payments_webhook_events`);
  provider.createIntent.mockClear();
  provider.cancelIntent.mockClear();
  providerSequence = 0;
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

describe('payments module (Fastify + PostgreSQL integration)', () => {
  it('creates idempotent intents through the provider and scopes reads to the owner', async () => {
    const created = await api.create(
      { reference: 'ord_1', amount: 1999, currency: 'USD' },
      { ownerRef: 'user_1', idempotencyKey: 'create-ord-1' },
    );
    expect(created).toMatchObject({
      status: 'requires_payment',
      providerReference: 'pi_external_1',
      amount: 1999,
      currency: 'USD',
    });
    expect(provider.createIntent).toHaveBeenCalledTimes(1);

    const replay = await api.create(
      { reference: 'ord_1', amount: 1999, currency: 'USD' },
      { ownerRef: 'user_1', idempotencyKey: 'create-ord-1' },
    );
    expect(replay.id).toBe(created.id);
    expect(provider.createIntent).toHaveBeenCalledTimes(1);

    await expect(
      api.create(
        { reference: 'ord_1', amount: 5000, currency: 'USD' },
        { ownerRef: 'user_1', idempotencyKey: 'create-ord-1' },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_CONFLICT' });

    expect(await api.list({ ownerRef: 'user_1' })).toMatchObject({
      paymentIntents: [{ id: created.id }],
    });
    await expect(api.getById(created.id, 'user_2')).rejects.toMatchObject({ status: 404 });
  });

  it('cancels pending intents through the provider and is idempotent', async () => {
    const created = await api.create(
      { reference: 'ord_2', amount: 1000, currency: 'EUR' },
      { ownerRef: 'user_1', idempotencyKey: 'create-ord-2' },
    );
    const canceled = await api.cancel(created.id, 'user_1');
    expect(canceled.status).toBe('canceled');
    expect(provider.cancelIntent).toHaveBeenCalledWith({ providerReference: 'pi_external_1' });
    expect((await api.cancel(created.id, 'user_1')).status).toBe('canceled');
    expect(provider.cancelIntent).toHaveBeenCalledTimes(1);
  });

  it('verifies webhook signatures, applies terminal transitions, and deduplicates events', async () => {
    const created = await api.create(
      { reference: 'ord_3', amount: 2500, currency: 'USD' },
      { ownerRef: 'user_1', idempotencyKey: 'create-ord-3' },
    );
    const event = JSON.stringify({
      id: 'evt_1',
      type: 'payment_intent.succeeded',
      providerReference: 'pi_external_1',
    });
    const signature = sign(event);
    const timestamp = String(Math.floor(NOW.getTime() / 1000));

    const applied = await api.handleWebhook({ rawBody: event, signature, timestamp });
    expect(applied.outcome).toBe('applied');
    expect(applied.intent).toMatchObject({ id: created.id, status: 'succeeded' });
    expect(applied.intent?.succeededAt).toBeDefined();

    const duplicate = await api.handleWebhook({ rawBody: event, signature, timestamp });
    expect(duplicate.outcome).toBe('duplicate');

    const ignored = await api.handleWebhook({
      rawBody: JSON.stringify({
        id: 'evt_2',
        type: 'payment_intent.succeeded',
        providerReference: 'pi_unknown',
      }),
      signature: sign(
        JSON.stringify({
          id: 'evt_2',
          type: 'payment_intent.succeeded',
          providerReference: 'pi_unknown',
        }),
      ),
      timestamp,
    });
    expect(ignored.outcome).toBe('ignored');

    await expect(
      api.handleWebhook({ rawBody: event, signature: '0'.repeat(64), timestamp }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('enforces idempotency, authentication, and validation at the HTTP boundary', async () => {
    const missingKey = await app.inject({
      method: 'POST',
      url: '/v1/payments/intents',
      headers: { 'x-user-id': 'user_1' },
      payload: { reference: 'ord_4', amount: 100, currency: 'USD' },
    });
    expect(missingKey.statusCode).toBe(400);

    const created = await app.inject({
      method: 'POST',
      url: '/v1/payments/intents',
      headers: { 'x-user-id': 'user_1', 'idempotency-key': 'create-ord-4' },
      payload: { reference: 'ord_4', amount: 100, currency: 'USD' },
    });
    expect(created.statusCode).toBe(200);
    expect(bodyOf(created).data).toMatchObject({ reference: 'ord_4', amount: 100 });

    const list = await app.inject({
      method: 'GET',
      url: '/v1/payments/intents',
      headers: { 'x-user-id': 'user_1' },
    });
    expect(list.statusCode).toBe(200);
    expect(bodyOf(list).data?.paymentIntents).toHaveLength(1);

    const unauthenticated = await app.inject({ method: 'GET', url: '/v1/payments/intents' });
    expect(unauthenticated.statusCode).toBe(401);

    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/payments/intents',
      headers: { 'x-user-id': 'user_1', 'idempotency-key': 'create-ord-5' },
      payload: { reference: 'ord_5', amount: -1, currency: 'USD' },
    });
    expect(invalid.statusCode).toBe(400);
  });
});
