import type { PaymentIntentStatus, PaymentMetadata } from './types.js';

export interface PaymentProviderIntentInput {
  readonly reference: string;
  readonly amount: number;
  readonly currency: string;
  readonly metadata: PaymentMetadata;
}

export interface PaymentProviderIntentResult {
  readonly providerReference: string;
  readonly status?: Extract<PaymentIntentStatus, 'requires_payment' | 'processing'>;
}

export interface PaymentProviderCancelInput {
  readonly providerReference: string;
}

/**
 * Application-supplied provider boundary. The foundation never ships a provider
 * SDK, never stores card data, and never creates a default remote client.
 */
export interface PaymentProviderPort {
  readonly id: string;
  createIntent(input: PaymentProviderIntentInput): Promise<PaymentProviderIntentResult>;
  cancelIntent(input: PaymentProviderCancelInput): Promise<void>;
}
