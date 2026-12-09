import type { AppConfig } from '@skeletonstructure/core/config';
import type { Database } from '@skeletonstructure/core/database';
import { describe, expect, it } from 'vitest';

import {
  createPaymentsModule,
  createPaymentsService,
  PAYMENTS_PERMISSIONS,
  paymentsModuleConfigSchema,
} from '../src/index.js';

const fakeDatabase = {
  db: {},
  transaction: async (fn: (tx: never) => Promise<unknown>) => fn({} as never),
  health: async () => ({ status: 'ok' }),
  migrate: async () => ({ appliedCount: 0, upToDate: true }),
  close: async () => undefined,
} as unknown as Database;

const fakeConfig = {
  modules: {
    payments: {
      enabled: true,
      defaultProvider: 'generic',
      requireIdempotencyKey: true,
    },
  },
} as unknown as AppConfig;

describe('payments module (unit)', () => {
  it('validates module config defaults', () => {
    expect(paymentsModuleConfigSchema.parse({})).toEqual({
      defaultProvider: 'generic',
      requireIdempotencyKey: true,
    });
    expect(() => paymentsModuleConfigSchema.parse({ defaultProvider: 'Stripe!' })).toThrow();
  });

  it('declares self-scoped intent routes and no refund surface', () => {
    const module = createPaymentsModule({ appConfig: fakeConfig, database: fakeDatabase });
    expect(module.routeHandlers.map((route) => `${route.method} ${route.path}`)).toEqual([
      'POST /payments/intents',
      'GET /payments/intents',
      'GET /payments/intents/:id',
      'POST /payments/intents/:id/cancel',
    ]);
    expect(PAYMENTS_PERMISSIONS.map((permission) => permission.key)).toEqual([
      'payments:create',
      'payments:read:self',
      'payments:cancel:self',
    ]);
  });

  it('rejects unsigned, stale, or unconfigured webhooks before persistence', async () => {
    const service = createPaymentsService({
      database: fakeDatabase,
      config: { defaultProvider: 'generic', requireIdempotencyKey: true },
      webhookSecret: 'whsec_test',
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    });
    await expect(
      service.handleWebhook({
        rawBody: '{"id":"evt_1"}',
        signature: '0'.repeat(64),
        timestamp: String(Math.floor(Date.parse('2026-01-01T00:00:00.000Z') / 1000)),
      }),
    ).rejects.toMatchObject({ status: 401 });

    await expect(
      service.handleWebhook({
        rawBody: '{}',
        signature: '0'.repeat(64),
        timestamp: '1',
      }),
    ).rejects.toMatchObject({ status: 401 });

    const unconfigured = createPaymentsService({
      database: fakeDatabase,
      config: {},
    });
    await expect(
      unconfigured.handleWebhook({ rawBody: '{}', signature: '0'.repeat(64), timestamp: '1' }),
    ).rejects.toMatchObject({ message: 'Payment webhooks are not configured.' });
  });
});
