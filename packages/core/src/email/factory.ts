import type { AppConfig } from '../config/index.js';
import { createConsoleEmailProvider } from './console.js';
import {
  createHttpRelayEmailProvider,
  type HttpRelayEmailProviderOptions,
  type HttpRelayFetch,
} from './http-relay.js';
import { createInMemoryEmailProvider } from './memory.js';
import { EmailError, type EmailProvider } from './types.js';

export interface ConfiguredEmailProviderOptions {
  readonly fetch?: HttpRelayFetch;
  readonly headers?: Readonly<Record<string, string>>;
  readonly log?: (line: string) => void;
}

/** Builds the configured adapter without adding provider SDKs or network defaults. */
export function createConfiguredEmailProvider(
  config: AppConfig,
  options: ConfiguredEmailProviderOptions = {},
): EmailProvider {
  const provider = config.providers.email;
  if (provider.driver === 'console') {
    return createConsoleEmailProvider(options.log);
  }
  if (provider.driver === 'memory') {
    return createInMemoryEmailProvider();
  }
  if (provider.http.url === undefined) {
    throw new EmailError('EMAIL_INVALID_INPUT', 'The http email driver requires a relay URL.');
  }
  const relayOptions: HttpRelayEmailProviderOptions = {
    url: provider.http.url,
    timeoutMs: provider.http.timeoutMs,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  };
  return createHttpRelayEmailProvider(relayOptions);
}
