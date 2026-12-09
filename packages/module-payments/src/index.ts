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

import type { PaymentProviderPort } from './provider.js';
import { createPaymentsService, type PaymentsService } from './service.js';
import type { CreatePaymentIntentInput, PaymentIntentStatus, PaymentsConfig } from './types.js';
import { parseLimit } from './util.js';

export type { PaymentProviderPort } from './provider.js';
export { paymentIntents, paymentWebhookEvents } from './schema.js';
export { createPaymentsService } from './service.js';
export type {
  CreatePaymentIntentContext,
  CreatePaymentIntentInput,
  ListPaymentIntentsInput,
  PaymentIntent,
  PaymentIntentPage,
  PaymentIntentStatus,
  PaymentMetadata,
  PaymentMetadataValue,
  PaymentsConfig,
  PaymentWebhookEventType,
  PaymentWebhookInput,
  PaymentWebhookOutcome,
  PaymentWebhookResult,
} from './types.js';
export { PAYMENT_INTENT_STATUSES } from './types.js';

export const paymentsModuleConfigSchema = z.object({
  defaultProvider: z
    .string()
    .regex(/^[a-z][a-z0-9_.-]{0,63}$/, 'Payment provider id is invalid')
    .default('generic'),
  requireIdempotencyKey: z.boolean().default(true),
});

export const PAYMENTS_PERMISSIONS = [
  { key: 'payments:create', description: 'Create payment intents for the current principal.' },
  { key: 'payments:read:self', description: 'Read the current principal’s payment intents.' },
  { key: 'payments:cancel:self', description: 'Cancel the current principal’s payment intents.' },
] as const;

const paymentIntentDataSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'ownerRef',
    'reference',
    'provider',
    'amount',
    'currency',
    'status',
    'metadata',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: { type: 'string' },
    ownerRef: { type: 'string' },
    reference: { type: 'string' },
    provider: { type: 'string' },
    amount: { type: 'integer', minimum: 1 },
    currency: { type: 'string' },
    status: {
      type: 'string',
      enum: ['requires_payment', 'processing', 'succeeded', 'canceled', 'failed'],
    },
    providerReference: { type: 'string' },
    idempotencyKey: { type: 'string' },
    metadata: { type: 'object', additionalProperties: true },
    failureCode: { type: 'string' },
    failureMessage: { type: 'string' },
    canceledAt: { type: 'string' },
    succeededAt: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

const listDataSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['paymentIntents'],
  properties: { paymentIntents: { type: 'array', items: paymentIntentDataSchema } },
} as const;

const createBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['reference', 'amount', 'currency'],
  properties: {
    reference: { type: 'string', minLength: 1, maxLength: 200 },
    amount: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
    provider: { type: 'string', minLength: 1, maxLength: 64 },
    metadata: { type: 'object', additionalProperties: true },
  },
} as const;

const listQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: { type: 'string', pattern: '^\\d+$' },
    cursor: { type: 'string', minLength: 1 },
    status: {
      type: 'string',
      enum: ['requires_payment', 'processing', 'succeeded', 'canceled', 'failed'],
    },
  },
} as const;

const idempotencyHeadersSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    'idempotency-key': { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const;

interface PaymentRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly principal?: { readonly id?: string };
  readonly params?: { readonly id?: string };
  readonly query?: Record<string, unknown>;
  readonly body?: unknown;
}

function principalId(request: PaymentRequest): string {
  const id = request.principal?.id;
  if (id === undefined) {
    throw new HttpError({ status: 401, code: 'UNAUTHENTICATED' });
  }
  return id;
}

function intentId(request: PaymentRequest): string {
  const id = request.params?.id;
  if (id === undefined || id.length === 0) {
    throw new HttpError({ status: 400, code: 'VALIDATION_ERROR' });
  }
  return id;
}

function headerValue(request: PaymentRequest, name: string): string | undefined {
  const value = request.headers[name];
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function createInputOf(request: PaymentRequest): CreatePaymentIntentInput {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new HttpError({ status: 400, code: 'VALIDATION_ERROR' });
  }
  const body = request.body as Record<string, unknown>;
  return {
    reference: typeof body.reference === 'string' ? body.reference : '',
    amount: typeof body.amount === 'number' ? body.amount : Number.NaN,
    currency: typeof body.currency === 'string' ? body.currency : '',
    ...(typeof body.provider === 'string' ? { provider: body.provider } : {}),
    ...(typeof body.metadata === 'object' && body.metadata !== null && !Array.isArray(body.metadata)
      ? { metadata: body.metadata as Record<string, string | number | boolean | null> }
      : {}),
  };
}

export interface PaymentsModuleOptions {
  readonly appConfig: AppConfig;
  readonly database: Database;
  readonly provider?: PaymentProviderPort;
  readonly webhookSecret?: string;
  readonly webhookToleranceSeconds?: number;
  readonly now?: () => Date;
}

export interface PaymentsModule {
  readonly definition: ModuleDefinition<PaymentsConfig>;
  readonly routeHandlers: readonly ApiRouteDefinition[];
  readonly api: PaymentsService;
}

/** Builds the optional generic payments module. */
export function createPaymentsModule(options: PaymentsModuleOptions): PaymentsModule {
  const api = createPaymentsService({
    database: options.database,
    config: {
      defaultProvider: options.appConfig.modules.payments.defaultProvider,
      requireIdempotencyKey: options.appConfig.modules.payments.requireIdempotencyKey,
    },
    ...(options.provider === undefined ? {} : { provider: options.provider }),
    ...(options.webhookSecret === undefined ? {} : { webhookSecret: options.webhookSecret }),
    ...(options.webhookToleranceSeconds === undefined
      ? {}
      : { webhookToleranceSeconds: options.webhookToleranceSeconds }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  const routeHandlers: readonly ApiRouteDefinition[] = [
    {
      moduleId: 'payments',
      method: 'POST',
      path: '/payments/intents',
      permission: 'payments:create',
      schema: {
        ...successEnvelopeSchema(paymentIntentDataSchema),
        body: createBodySchema,
        headers: idempotencyHeadersSchema,
      },
      handler: async (request: FastifyRequest) => {
        const paymentRequest = request as PaymentRequest;
        const idempotencyKey = headerValue(paymentRequest, 'idempotency-key');
        return api.create(createInputOf(paymentRequest), {
          ownerRef: principalId(paymentRequest),
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        });
      },
    },
    {
      moduleId: 'payments',
      method: 'GET',
      path: '/payments/intents',
      permission: 'payments:read:self',
      schema: {
        ...successEnvelopeSchema(listDataSchema),
        querystring: listQuerySchema,
      },
      handler: async (request: FastifyRequest) => {
        const paymentRequest = request as PaymentRequest;
        const status = paymentRequest.query?.status;
        const result = await api.list({
          ownerRef: principalId(paymentRequest),
          limit: parseLimit(paymentRequest.query?.limit),
          ...(typeof paymentRequest.query?.cursor === 'string'
            ? { cursor: paymentRequest.query.cursor }
            : {}),
          ...(typeof status === 'string' ? { status: status as PaymentIntentStatus } : {}),
        });
        return pageResult({ paymentIntents: result.paymentIntents }, result.nextCursor);
      },
    },
    {
      moduleId: 'payments',
      method: 'GET',
      path: '/payments/intents/:id',
      permission: 'payments:read:self',
      schema: successEnvelopeSchema(paymentIntentDataSchema),
      handler: async (request: FastifyRequest) => {
        const paymentRequest = request as PaymentRequest;
        return api.getById(intentId(paymentRequest), principalId(paymentRequest));
      },
    },
    {
      moduleId: 'payments',
      method: 'POST',
      path: '/payments/intents/:id/cancel',
      permission: 'payments:cancel:self',
      schema: successEnvelopeSchema(paymentIntentDataSchema),
      handler: async (request: FastifyRequest) => {
        const paymentRequest = request as PaymentRequest;
        return api.cancel(intentId(paymentRequest), principalId(paymentRequest));
      },
    },
  ];

  const definition: ModuleDefinition<PaymentsConfig> = {
    id: 'payments',
    version: 1,
    stability: 'experimental',
    configSchema: paymentsModuleConfigSchema,
    permissions: [...PAYMENTS_PERMISSIONS],
    register(context) {
      for (const route of routeHandlers) {
        context.http.register({
          method: route.method,
          path: route.path,
          ...(route.permission === undefined ? {} : { permission: route.permission }),
        });
      }
    },
    publicApi: api,
  };

  return { definition, routeHandlers, api };
}

const SOURCE_MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations/', import.meta.url));
const BUILT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../migrations/', import.meta.url));

export function paymentsMigrationsFolder(): string {
  return existsSync(SOURCE_MIGRATIONS_FOLDER) ? SOURCE_MIGRATIONS_FOLDER : BUILT_MIGRATIONS_FOLDER;
}

export async function runPaymentsMigrations(database: Database) {
  return database.migrate({ migrationsFolder: paymentsMigrationsFolder() });
}
