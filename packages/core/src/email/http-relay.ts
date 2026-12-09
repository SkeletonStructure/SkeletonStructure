import {
  type EmailDeliveryResult,
  EmailError,
  type EmailMessage,
  type EmailProvider,
} from './types.js';

export interface HttpRelayFetchResponse {
  readonly ok: boolean;
  readonly status: number;
}

export type HttpRelayFetch = (
  url: string | URL,
  init: {
    readonly method: 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
  },
) => Promise<HttpRelayFetchResponse>;

export interface HttpRelayEmailProviderOptions {
  /** Explicit relay endpoint supplied by the application; never a default remote host. */
  readonly url: string;
  /** Injectable for tests and controlled runtimes; defaults to the global fetch. */
  readonly fetch?: HttpRelayFetch;
  /** Static headers only. Secrets must be supplied by the application, never logged. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const HEADER_VALUE_PATTERN = /^[\x20-\x7e]+$/;

function validateOptions(options: HttpRelayEmailProviderOptions): void {
  let parsed: URL;
  try {
    parsed = new URL(options.url);
  } catch {
    throw new EmailError('EMAIL_INVALID_INPUT', 'Email relay URL is invalid.');
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    throw new EmailError('EMAIL_INVALID_INPUT', 'Email relay URL is invalid.');
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (!HEADER_NAME_PATTERN.test(name) || !HEADER_VALUE_PATTERN.test(value)) {
      throw new EmailError('EMAIL_INVALID_INPUT', 'Email relay headers are invalid.');
    }
  }
  const timeoutMs = options.timeoutMs ?? 10_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new EmailError('EMAIL_INVALID_INPUT', 'Email relay timeout is invalid.');
  }
}

/**
 * Generic relay adapter. It sends the canonical message shape as JSON and
 * ignores response bodies, so provider-specific error text cannot leak into logs.
 */
export function createHttpRelayEmailProvider(
  options: HttpRelayEmailProviderOptions,
): EmailProvider {
  validateOptions(options);
  const fetchImpl =
    options.fetch ??
    (globalThis.fetch as unknown as HttpRelayFetch | undefined) ??
    (() => Promise.reject(new Error('fetch is unavailable')));
  const timeoutMs = options.timeoutMs ?? 10_000;
  const headers = { 'content-type': 'application/json', ...(options.headers ?? {}) };

  return {
    id: 'http-relay',
    async send(message: EmailMessage): Promise<EmailDeliveryResult> {
      let response: HttpRelayFetchResponse;
      try {
        response = await fetchImpl(options.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: message.to,
            subject: message.subject,
            text: message.text,
            ...(message.html === undefined ? {} : { html: message.html }),
            ...(message.replyTo === undefined ? {} : { replyTo: message.replyTo }),
            ...(message.tags === undefined ? {} : { tags: message.tags }),
            ...(message.templateId === undefined ? {} : { templateId: message.templateId }),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new EmailError('EMAIL_DELIVERY_FAILED', 'Email relay is unavailable.');
      }
      if (!response.ok) {
        throw new EmailError('EMAIL_DELIVERY_FAILED', 'Email relay rejected the message.');
      }
      return { status: 'sent' };
    },
    async health() {
      return { status: 'ok' };
    },
  };
}
