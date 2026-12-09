export { createConsoleEmailProvider } from './console.js';
export {
  type ConfiguredEmailProviderOptions,
  createConfiguredEmailProvider,
} from './factory.js';
export {
  createHttpRelayEmailProvider,
  type HttpRelayEmailProviderOptions,
  type HttpRelayFetch,
  type HttpRelayFetchResponse,
} from './http-relay.js';
export { type CapturedEmailMessage, createInMemoryEmailProvider } from './memory.js';
export {
  type EmailDeliveryResult,
  EmailError,
  type EmailMessage,
  type EmailProvider,
  type EmailProviderErrorCode,
} from './types.js';
