import { createHmac, timingSafeEqual } from 'node:crypto';

import { HttpError, validationError } from '@skeletonstructure/core/api';
import type { Database } from '@skeletonstructure/core/database';
import { and, desc, eq, lt, or } from 'drizzle-orm';

import type { PaymentProviderPort } from './provider.js';
import { paymentIntents, paymentWebhookEvents } from './schema.js';
import {
  type CreatePaymentIntentContext,
  type CreatePaymentIntentInput,
  type ListPaymentIntentsInput,
  PAYMENT_INTENT_STATUSES,
  type PaymentIntent,
  type PaymentIntentPage,
  type PaymentIntentStatus,
  type PaymentMetadata,
  type PaymentsConfig,
  type PaymentWebhookInput,
  type PaymentWebhookResult,
} from './types.js';
import {
  assertAmount,
  assertCurrency,
  assertIdempotencyKey,
  assertProvider,
  assertReference,
  assertStatus,
  decodeCursor,
  encodeCursor,
  hashRequest,
  newPrefixedId,
  parseLimit,
  validateMetadata,
} from './util.js';

const WEBHOOK_EVENT_TYPES = [
  'payment_intent.processing',
  'payment_intent.succeeded',
  'payment_intent.canceled',
  'payment_intent.failed',
] as const;

const EVENT_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,200}$/;
const SIGNATURE_PATTERN = /^[A-Fa-f0-9]{64}$/;
const TERMINAL_STATUSES: ReadonlySet<PaymentIntentStatus> = new Set([
  'succeeded',
  'canceled',
  'failed',
]);

function toPaymentIntent(row: typeof paymentIntents.$inferSelect): PaymentIntent {
  const metadata =
    typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
      ? (row.metadata as PaymentMetadata)
      : {};
  return {
    id: row.id,
    ownerRef: row.ownerRef,
    reference: row.reference,
    provider: row.provider,
    amount: row.amount,
    currency: row.currency,
    status: row.status as PaymentIntentStatus,
    metadata,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.providerReference === null ? {} : { providerReference: row.providerReference }),
    ...(row.idempotencyKey === null ? {} : { idempotencyKey: row.idempotencyKey }),
    ...(row.failureCode === null ? {} : { failureCode: row.failureCode }),
    ...(row.failureMessage === null ? {} : { failureMessage: row.failureMessage }),
    ...(row.canceledAt === null ? {} : { canceledAt: row.canceledAt }),
    ...(row.succeededAt === null ? {} : { succeededAt: row.succeededAt }),
  };
}

function statusForEventType(type: (typeof WEBHOOK_EVENT_TYPES)[number]): PaymentIntentStatus {
  switch (type) {
    case 'payment_intent.processing':
      return 'processing';
    case 'payment_intent.succeeded':
      return 'succeeded';
    case 'payment_intent.canceled':
      return 'canceled';
    case 'payment_intent.failed':
      return 'failed';
  }
}

interface WebhookEventPayload {
  readonly id: string;
  readonly type: (typeof WEBHOOK_EVENT_TYPES)[number];
  readonly providerReference: string;
  readonly failureCode?: string;
  readonly failureMessage?: string;
}

function normalizeSignature(value: string): string {
  const trimmed = value.trim();
  const withoutPrefix = trimmed.includes('=') ? trimmed.slice(trimmed.indexOf('=') + 1) : trimmed;
  return withoutPrefix;
}

function isEventType(value: string): value is (typeof WEBHOOK_EVENT_TYPES)[number] {
  return (WEBHOOK_EVENT_TYPES as readonly string[]).includes(value);
}

function parseWebhookPayload(body: string): WebhookEventPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw validationError([{ path: 'body', message: 'Webhook body must be valid JSON.' }]);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw validationError([{ path: 'body', message: 'Webhook body must be an object.' }]);
  }
  const value = parsed as Record<string, unknown>;
  const details: { path: string; message: string }[] = [];
  if (typeof value.id !== 'string' || !EVENT_ID_PATTERN.test(value.id)) {
    details.push({ path: 'body.id', message: 'Webhook event id is invalid.' });
  }
  if (typeof value.type !== 'string' || !isEventType(value.type)) {
    details.push({ path: 'body.type', message: 'Webhook event type is invalid.' });
  }
  if (
    typeof value.providerReference !== 'string' ||
    value.providerReference.length === 0 ||
    value.providerReference.length > 200
  ) {
    details.push({ path: 'body.providerReference', message: 'Webhook reference is invalid.' });
  }
  if (value.failureCode !== undefined && typeof value.failureCode !== 'string') {
    details.push({ path: 'body.failureCode', message: 'Failure code is invalid.' });
  }
  if (value.failureMessage !== undefined && typeof value.failureMessage !== 'string') {
    details.push({ path: 'body.failureMessage', message: 'Failure message is invalid.' });
  }
  if (details.length > 0) throw validationError(details);
  return {
    id: value.id as string,
    type: value.type as WebhookEventPayload['type'],
    providerReference: value.providerReference as string,
    ...(value.failureCode === undefined ? {} : { failureCode: value.failureCode as string }),
    ...(value.failureMessage === undefined
      ? {}
      : { failureMessage: value.failureMessage as string }),
  };
}

function safeFailureMessage(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = [...value]
    .filter((character) => (character.codePointAt(0) ?? 0) > 0x1f)
    .join('')
    .slice(0, 200);
  return cleaned.length > 0 ? cleaned : undefined;
}

export interface CreatePaymentsServiceOptions {
  readonly database: Database;
  readonly config: PaymentsConfig;
  readonly provider?: PaymentProviderPort;
  /** HMAC secret used to verify application-owned webhook deliveries. */
  readonly webhookSecret?: string;
  /** Maximum accepted timestamp skew in seconds; defaults to 300. */
  readonly webhookToleranceSeconds?: number;
  readonly now?: () => Date;
}

export interface PaymentsService {
  create(
    input: CreatePaymentIntentInput,
    context: CreatePaymentIntentContext,
  ): Promise<PaymentIntent>;
  getById(id: string, ownerRef: string): Promise<PaymentIntent>;
  list(input: ListPaymentIntentsInput): Promise<PaymentIntentPage>;
  cancel(id: string, ownerRef: string): Promise<PaymentIntent>;
  /** Verifies and applies a webhook delivered by an application-owned HTTP route. */
  handleWebhook(input: PaymentWebhookInput): Promise<PaymentWebhookResult>;
}

function assertOwnerRef(value: string): void {
  if (!EVENT_ID_PATTERN.test(value)) {
    throw validationError([{ path: 'ownerRef', message: 'Payment owner is invalid.' }]);
  }
}

export function createPaymentsService(options: CreatePaymentsServiceOptions): PaymentsService {
  const { database } = options;
  const now = options.now ?? (() => new Date());
  const defaultProvider = options.config.defaultProvider ?? 'generic';
  const requireIdempotencyKey = options.config.requireIdempotencyKey ?? true;
  const webhookToleranceSeconds = options.webhookToleranceSeconds ?? 300;

  async function loadOwned(id: string, ownerRef: string): Promise<PaymentIntent> {
    const [row] = await database.db
      .select()
      .from(paymentIntents)
      .where(and(eq(paymentIntents.id, id), eq(paymentIntents.ownerRef, ownerRef)))
      .limit(1);
    if (row === undefined) {
      throw new HttpError({ status: 404, code: 'NOT_FOUND', message: 'Payment intent not found.' });
    }
    return toPaymentIntent(row);
  }

  function verifyWebhookSignature(input: PaymentWebhookInput, body: Uint8Array): void {
    if (options.webhookSecret === undefined || options.webhookSecret.length === 0) {
      throw new HttpError({
        status: 503,
        code: 'INTERNAL',
        message: 'Payment webhooks are not configured.',
      });
    }
    if (!/^\d{1,12}$/.test(input.timestamp)) {
      throw validationError([
        { path: 'headers.x-webhook-timestamp', message: 'Invalid timestamp.' },
      ]);
    }
    const timestamp = Number(input.timestamp);
    const nowSeconds = Math.floor(now().getTime() / 1000);
    if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > webhookToleranceSeconds) {
      throw new HttpError({
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'Webhook timestamp is outside the accepted window.',
      });
    }
    const normalized = normalizeSignature(input.signature);
    if (!SIGNATURE_PATTERN.test(normalized)) {
      throw new HttpError({
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'Invalid webhook signature.',
      });
    }
    const expected = createHmac('sha256', options.webhookSecret)
      .update(`${input.timestamp}.`, 'utf8')
      .update(body)
      .digest();
    const provided = Buffer.from(normalized, 'hex');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new HttpError({
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'Invalid webhook signature.',
      });
    }
  }

  async function applyWebhookEvent(event: WebhookEventPayload): Promise<PaymentWebhookResult> {
    return database.transaction(async (tx) => {
      const inserted = await tx
        .insert(paymentWebhookEvents)
        .values({
          providerEventId: event.id,
          type: event.type,
          providerReference: event.providerReference,
          receivedAt: now(),
        })
        .onConflictDoNothing()
        .returning({ providerEventId: paymentWebhookEvents.providerEventId });
      if (inserted.length === 0) return { outcome: 'duplicate' };

      const [row] = await tx
        .select()
        .from(paymentIntents)
        .where(eq(paymentIntents.providerReference, event.providerReference))
        .limit(1);
      if (row === undefined) return { outcome: 'ignored' };

      const target = statusForEventType(event.type);
      const current = row.status as PaymentIntentStatus;
      if (current === target) return { outcome: 'applied', intent: toPaymentIntent(row) };
      if (TERMINAL_STATUSES.has(current))
        return { outcome: 'ignored', intent: toPaymentIntent(row) };

      const timestamp = now();
      const failureMessage = safeFailureMessage(event.failureMessage);
      const updated = await tx
        .update(paymentIntents)
        .set({
          status: target,
          updatedAt: timestamp,
          ...(target === 'succeeded' ? { succeededAt: timestamp } : {}),
          ...(target === 'canceled' ? { canceledAt: timestamp } : {}),
          ...(target === 'failed'
            ? {
                failureCode: event.failureCode ?? 'PAYMENT_FAILED',
                ...(failureMessage === undefined ? {} : { failureMessage }),
              }
            : {}),
        })
        .where(and(eq(paymentIntents.id, row.id), eq(paymentIntents.status, current)))
        .returning();
      const updatedRow = updated[0];
      if (updatedRow === undefined) return { outcome: 'ignored' };
      return { outcome: 'applied', intent: toPaymentIntent(updatedRow) };
    });
  }

  return {
    async create(input, context) {
      assertOwnerRef(context.ownerRef);
      const provider = input.provider ?? defaultProvider;
      assertProvider(provider);
      assertReference(input.reference);
      assertAmount(input.amount);
      assertCurrency(input.currency);
      assertIdempotencyKey(input.idempotencyKey ?? context.idempotencyKey);
      const idempotencyKey = input.idempotencyKey ?? context.idempotencyKey;
      if (idempotencyKey === undefined && requireIdempotencyKey) {
        throw validationError([
          {
            path: 'headers.idempotency-key',
            message: 'Idempotency-Key header is required.',
          },
        ]);
      }
      const metadata = validateMetadata(input.metadata as Record<string, unknown> | undefined);
      const requestHash = hashRequest({
        reference: input.reference,
        amount: input.amount,
        currency: input.currency,
        provider,
        metadata,
      });

      const result = await database.transaction(async (tx) => {
        const values = {
          id: newPrefixedId('pay'),
          ownerRef: context.ownerRef,
          reference: input.reference,
          provider,
          amount: input.amount,
          currency: input.currency,
          status: 'requires_payment',
          metadata,
          requestHash,
          createdAt: now(),
          updatedAt: now(),
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        };

        if (idempotencyKey === undefined) {
          const [row] = await tx.insert(paymentIntents).values(values).returning();
          if (row === undefined) throw new Error('Payment intent insert returned no row.');
          return { intent: toPaymentIntent(row), created: true };
        }

        const [row] = await tx
          .insert(paymentIntents)
          .values(values)
          .onConflictDoNothing()
          .returning();
        if (row !== undefined) return { intent: toPaymentIntent(row), created: true };

        const [existing] = await tx
          .select()
          .from(paymentIntents)
          .where(
            and(
              eq(paymentIntents.ownerRef, context.ownerRef),
              eq(paymentIntents.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);
        if (existing === undefined) {
          throw new HttpError({ status: 409, code: 'CONFLICT' });
        }
        if (existing.requestHash !== requestHash) {
          throw new HttpError({ status: 409, code: 'IDEMPOTENCY_CONFLICT' });
        }
        return { intent: toPaymentIntent(existing), created: false };
      });

      if (!result.created || options.provider === undefined) return result.intent;

      try {
        const providerResult = await options.provider.createIntent({
          reference: input.reference,
          amount: input.amount,
          currency: input.currency,
          metadata,
        });
        if (!EVENT_ID_PATTERN.test(providerResult.providerReference)) {
          throw new Error('Provider reference is invalid.');
        }
        const status = providerResult.status ?? 'requires_payment';
        const [updated] = await database.db
          .update(paymentIntents)
          .set({
            providerReference: providerResult.providerReference,
            status,
            updatedAt: now(),
          })
          .where(
            and(
              eq(paymentIntents.id, result.intent.id),
              or(
                eq(paymentIntents.status, 'requires_payment'),
                eq(paymentIntents.status, 'processing'),
              ),
            ),
          )
          .returning();
        if (updated !== undefined) return toPaymentIntent(updated);
        const [current] = await database.db
          .select()
          .from(paymentIntents)
          .where(eq(paymentIntents.id, result.intent.id))
          .limit(1);
        return current === undefined ? result.intent : toPaymentIntent(current);
      } catch {
        await database.db
          .update(paymentIntents)
          .set({
            status: 'failed',
            failureCode: 'PAYMENT_PROVIDER_UNAVAILABLE',
            failureMessage: 'Payment provider is unavailable.',
            updatedAt: now(),
          })
          .where(
            and(
              eq(paymentIntents.id, result.intent.id),
              or(
                eq(paymentIntents.status, 'requires_payment'),
                eq(paymentIntents.status, 'processing'),
              ),
            ),
          );
        throw new HttpError({
          status: 500,
          code: 'INTERNAL',
          message: 'Payment provider is unavailable.',
        });
      }
    },

    async getById(id, ownerRef) {
      assertOwnerRef(ownerRef);
      return loadOwned(id, ownerRef);
    },

    async list(input) {
      assertOwnerRef(input.ownerRef);
      const limit = parseLimit(input.limit);
      const cursor = decodeCursor(input.cursor);
      const conditions = [eq(paymentIntents.ownerRef, input.ownerRef)];
      if (input.status !== undefined) {
        assertStatus(input.status);
        conditions.push(eq(paymentIntents.status, input.status));
      }
      if (cursor !== undefined) {
        const createdAt = new Date(cursor.createdAt);
        const cursorCondition = or(
          lt(paymentIntents.createdAt, createdAt),
          and(eq(paymentIntents.createdAt, createdAt), lt(paymentIntents.id, cursor.id)),
        );
        if (cursorCondition !== undefined) conditions.push(cursorCondition);
      }

      const rows = await database.db
        .select()
        .from(paymentIntents)
        .where(and(...conditions))
        .orderBy(desc(paymentIntents.createdAt), desc(paymentIntents.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const pageRows = rows.slice(0, limit);
      const last = pageRows[pageRows.length - 1];
      return {
        paymentIntents: pageRows.map(toPaymentIntent),
        ...(hasMore && last !== undefined
          ? { nextCursor: encodeCursor(last.createdAt, last.id) }
          : {}),
      };
    },

    async cancel(id, ownerRef) {
      assertOwnerRef(ownerRef);
      const existing = await loadOwned(id, ownerRef);
      if (existing.status === 'canceled') return existing;
      if (existing.status === 'succeeded' || existing.status === 'failed') {
        throw new HttpError({ status: 409, code: 'CONFLICT' });
      }
      if (options.provider !== undefined && existing.providerReference !== undefined) {
        try {
          await options.provider.cancelIntent({ providerReference: existing.providerReference });
        } catch {
          throw new HttpError({
            status: 500,
            code: 'INTERNAL',
            message: 'Payment provider is unavailable.',
          });
        }
      }
      const timestamp = now();
      const [row] = await database.db
        .update(paymentIntents)
        .set({ status: 'canceled', canceledAt: timestamp, updatedAt: timestamp })
        .where(
          and(
            eq(paymentIntents.id, id),
            eq(paymentIntents.ownerRef, ownerRef),
            or(
              eq(paymentIntents.status, 'requires_payment'),
              eq(paymentIntents.status, 'processing'),
            ),
          ),
        )
        .returning();
      if (row !== undefined) return toPaymentIntent(row);
      const reloaded = await loadOwned(id, ownerRef);
      if (reloaded.status === 'canceled') return reloaded;
      throw new HttpError({ status: 409, code: 'CONFLICT' });
    },

    async handleWebhook(input) {
      const body =
        typeof input.rawBody === 'string'
          ? Buffer.from(input.rawBody, 'utf8')
          : Buffer.from(input.rawBody);
      verifyWebhookSignature(input, body);
      const event = parseWebhookPayload(body.toString('utf8'));
      return applyWebhookEvent(event);
    },
  };
}

export { PAYMENT_INTENT_STATUSES };
