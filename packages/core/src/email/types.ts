export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly replyTo?: string;
  readonly tags?: Readonly<Record<string, string>>;
  readonly templateId?: 'password-reset' | 'welcome' | string;
}

export interface EmailDeliveryResult {
  readonly status: 'sent' | 'skipped';
}

/** Stable provider port. Consumers depend on this interface, never a concrete adapter. */
export interface EmailProvider {
  readonly id: string;
  send(message: EmailMessage): Promise<EmailDeliveryResult>;
  health?(): Promise<{ readonly status: 'ok' | 'error' }>;
  close?(): Promise<void>;
}

export type EmailProviderErrorCode = 'EMAIL_INVALID_INPUT' | 'EMAIL_DELIVERY_FAILED';

export class EmailError extends Error {
  readonly code: EmailProviderErrorCode;

  constructor(code: EmailProviderErrorCode, message: string) {
    super(message);
    this.name = 'EmailError';
    this.code = code;
  }
}
