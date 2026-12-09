import type { AppConfig } from '@skeletonstructure/core/config';
import type { Database } from '@skeletonstructure/core/database';
import { describe, expect, it } from 'vitest';

import {
  createNotificationsModule,
  NOTIFICATIONS_PERMISSIONS,
  notificationsModuleConfigSchema,
} from '../src/index.js';

const fakeDatabase = {
  db: {},
  transaction: async (fn: (tx: never) => Promise<unknown>) => fn({} as never),
  health: async () => ({ status: 'ok' }),
  migrate: async () => ({ appliedCount: 0, upToDate: true }),
  close: async () => undefined,
} as unknown as Database;

const fakeConfig = {
  modules: { notifications: { enabled: true } },
} as unknown as AppConfig;

describe('notifications module (unit)', () => {
  it('accepts an empty config and declares self-scoped permissions', () => {
    expect(notificationsModuleConfigSchema.parse({})).toEqual({});
    expect(NOTIFICATIONS_PERMISSIONS.map((permission) => permission.key)).toEqual([
      'notifications:read:self',
      'notifications:update:self',
    ]);
  });

  it('declares only authenticated, self-scoped routes', () => {
    const module = createNotificationsModule({
      appConfig: fakeConfig,
      database: fakeDatabase,
    });
    expect(module.routeHandlers.map((route) => `${route.method} ${route.path}`)).toEqual([
      'GET /notifications',
      'POST /notifications/:id/read',
      'POST /notifications/read-all',
    ]);
    expect(module.routeHandlers.every((route) => route.permission !== undefined)).toBe(true);
    expect(module.definition.id).toBe('notifications');
    expect(module.definition.requires).toBeUndefined();
  });
});
