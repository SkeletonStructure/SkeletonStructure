import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  type ApiRouteDefinition,
  HttpError,
  pageResult,
  successEnvelopeSchema,
} from '@skeletonstructure/core/api';
import type { AppConfig } from '@skeletonstructure/core/config';
import type { Database } from '@skeletonstructure/core/database';
import type { ModuleDefinition } from '@skeletonstructure/core/modules';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { createNotificationsService, type NotificationsService } from './service.js';
import type { NotificationsConfig } from './types.js';
import { parseLimit } from './util.js';

export { notifications } from './schema.js';
export { createNotificationsService } from './service.js';
export type {
  CreateNotificationInput,
  ListNotificationsInput,
  Notification,
  NotificationData,
  NotificationDataValue,
  NotificationPage,
  NotificationsConfig,
} from './types.js';

export const notificationsModuleConfigSchema = z.object({});

export const NOTIFICATIONS_PERMISSIONS = [
  { key: 'notifications:read:self', description: 'Read the current principal’s notifications.' },
  {
    key: 'notifications:update:self',
    description: 'Mark the current principal’s notifications as read.',
  },
] as const;

const notificationDataSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'recipientRef', 'kind', 'title', 'body', 'data', 'createdAt', 'updatedAt'],
  properties: {
    id: { type: 'string' },
    recipientRef: { type: 'string' },
    kind: { type: 'string' },
    title: { type: 'string' },
    body: { type: 'string' },
    data: { type: 'object', additionalProperties: true },
    dedupeKey: { type: 'string' },
    readAt: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

const listDataSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['notifications'],
  properties: { notifications: { type: 'array', items: notificationDataSchema } },
} as const;

/**
 * The read route wraps the resource because a notification itself carries a
 * `data` property, which the shared cursor-page detector would otherwise treat
 * as paginated metadata.
 */
const notificationDataEnvelopeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['notification'],
  properties: { notification: notificationDataSchema },
} as const;

const listQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: { type: 'string', pattern: '^\\d+$' },
    cursor: { type: 'string', minLength: 1 },
    unread: { type: 'string', enum: ['true', 'false'] },
  },
} as const;

interface NotificationRequest {
  readonly principal?: { readonly id?: string };
  readonly params?: { readonly id?: string };
  readonly query?: Record<string, unknown>;
}

function principalId(request: NotificationRequest): string {
  const id = request.principal?.id;
  if (id === undefined) {
    throw new HttpError({ status: 401, code: 'UNAUTHENTICATED' });
  }
  return id;
}

function notificationId(request: NotificationRequest): string {
  const id = request.params?.id;
  if (id === undefined || id.length === 0) {
    throw new HttpError({ status: 400, code: 'VALIDATION_ERROR' });
  }
  return id;
}

export interface NotificationsModuleOptions {
  readonly appConfig: AppConfig;
  readonly database: Database;
}

export interface NotificationsModule {
  readonly definition: ModuleDefinition<NotificationsConfig>;
  readonly routeHandlers: readonly ApiRouteDefinition[];
  readonly api: NotificationsService;
}

/** Builds the optional in-app notifications module. */
export function createNotificationsModule(
  options: NotificationsModuleOptions,
): NotificationsModule {
  const api = createNotificationsService(options.database);

  const routeHandlers: readonly ApiRouteDefinition[] = [
    {
      moduleId: 'notifications',
      method: 'GET',
      path: '/notifications',
      permission: 'notifications:read:self',
      schema: {
        ...successEnvelopeSchema(listDataSchema),
        querystring: listQuerySchema,
      },
      handler: async (request: FastifyRequest) => {
        const notificationRequest = request as NotificationRequest;
        const result = await api.list({
          recipientRef: principalId(notificationRequest),
          limit: parseLimit(notificationRequest.query?.limit),
          ...(typeof notificationRequest.query?.cursor === 'string'
            ? { cursor: notificationRequest.query.cursor }
            : {}),
          unreadOnly: notificationRequest.query?.unread === 'true',
        });
        return pageResult({ notifications: result.notifications }, result.nextCursor);
      },
    },
    {
      moduleId: 'notifications',
      method: 'POST',
      path: '/notifications/:id/read',
      permission: 'notifications:update:self',
      schema: successEnvelopeSchema(notificationDataEnvelopeSchema),
      handler: async (request: FastifyRequest) => {
        const notificationRequest = request as NotificationRequest;
        return {
          notification: await api.markRead(
            notificationId(notificationRequest),
            principalId(notificationRequest),
          ),
        };
      },
    },
    {
      moduleId: 'notifications',
      method: 'POST',
      path: '/notifications/read-all',
      permission: 'notifications:update:self',
      schema: successEnvelopeSchema({
        type: 'object',
        additionalProperties: false,
        required: ['updated'],
        properties: { updated: { type: 'integer' } },
      }),
      handler: async (request: FastifyRequest) => {
        const notificationRequest = request as NotificationRequest;
        return { updated: await api.markAllRead(principalId(notificationRequest)) };
      },
    },
  ];

  const definition: ModuleDefinition<NotificationsConfig> = {
    id: 'notifications',
    version: 1,
    stability: 'experimental',
    configSchema: notificationsModuleConfigSchema,
    permissions: [...NOTIFICATIONS_PERMISSIONS],
    register(context) {
      context.http.register({
        method: 'GET',
        path: '/notifications',
        permission: 'notifications:read:self',
      });
      context.http.register({
        method: 'POST',
        path: '/notifications/:id/read',
        permission: 'notifications:update:self',
      });
      context.http.register({
        method: 'POST',
        path: '/notifications/read-all',
        permission: 'notifications:update:self',
      });
    },
    publicApi: api,
  };

  return { definition, routeHandlers, api };
}

const SOURCE_MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations/', import.meta.url));
const BUILT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../migrations/', import.meta.url));

export function notificationsMigrationsFolder(): string {
  return existsSync(SOURCE_MIGRATIONS_FOLDER) ? SOURCE_MIGRATIONS_FOLDER : BUILT_MIGRATIONS_FOLDER;
}

export async function runNotificationsMigrations(database: Database) {
  return database.migrate({ migrationsFolder: notificationsMigrationsFolder() });
}
