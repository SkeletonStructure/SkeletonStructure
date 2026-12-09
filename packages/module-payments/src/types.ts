export const PAYMENT_INTENT_STATUSES = [
  'requires_payment',
  'processing',
  'succeeded',
  'canceled',
  'failed',
] as const;

export type PaymentIntentStatus = (typeof PAYMENT_INTENT_STATUSES)[number];

export type PaymentMetadataValue = string | number | boolean | null;
export type PaymentMetadata = Readonly<Record<string, PaymentMetadataValue>>;

export interface PaymentIntent {
  readonly id: string;
  readonly ownerRef: string;
  readonly reference: string;
  readonly provider: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: PaymentIntentStatus;
  readonly providerReference?: string;
  readonly idempotencyKey?: string;
  readonly metadata: PaymentMetadata;
  readonly failureCode?: string;
  readonly failureMessage?: string;
  readonly canceledAt?: Date;
  readonly succeededAt?: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreatePaymentIntentInput {
  readonly reference: string;
  readonly amount: number;
  readonly currency: string;
  readonly provider?: string;
  readonly metadata?: PaymentMetadata;
  readonly idempotencyKey?: string;
}

export interface CreatePaymentIntentContext {
  readonly ownerRef: string;
  readonly idempotencyKey?: string;
}

export interface ListPaymentIntentsInput {
  readonly ownerRef: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly status?: PaymentIntentStatus;
}

export interface PaymentIntentPage {
  readonly paymentIntents: readonly PaymentIntent[];
  readonly nextCursor?: string;
}

export interface PaymentsConfig {
  readonly defaultProvider?: string;
  readonly requireIdempotencyKey?: boolean;
}

export type PaymentWebhookEventType =
  | 'payment_intent.processing'
  | 'payment_intent.succeeded'
  | 'payment_intent.canceled'
  | 'payment_intent.failed';

export interface PaymentWebhookInput {
  /** Exact UTF-8 request body used to compute the signature. */
  readonly rawBody: string | Uint8Array;
  /** Lowercase or uppercase hex HMAC-SHA256 digest of `${timestamp}.${rawBody}`. */
  readonly signature: string;
  /** Unix timestamp in seconds. Used for replay protection and the signed value. */
  readonly timestamp: string;
}

export type PaymentWebhookOutcome = 'applied' | 'duplicate' | 'ignored';

export interface PaymentWebhookResult {
  readonly outcome: PaymentWebhookOutcome;
  readonly intent?: PaymentIntent;
}
