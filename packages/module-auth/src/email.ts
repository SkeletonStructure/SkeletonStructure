/**
 * Auth-local compatibility surface. The canonical email port and adapters live
 * in core so other modules can reuse them without depending on auth internals.
 */
export {
  type CapturedEmailMessage,
  createConsoleEmailProvider,
  createInMemoryEmailProvider,
  type EmailDeliveryResult,
  EmailError,
  type EmailMessage,
  type EmailProvider,
  type EmailProviderErrorCode,
} from '@skeletonstructure/core/email';
