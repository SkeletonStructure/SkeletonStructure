import type { EmailDeliveryResult, EmailMessage, EmailProvider } from './types.js';

type LogLine = (line: string) => void;

/**
 * Development-only adapter. It logs recipient, template id, and status only;
 * bodies, links, and tokens are never written to logs.
 */
export function createConsoleEmailProvider(log: LogLine = console.info): EmailProvider {
  return {
    id: 'console',
    async send(message: EmailMessage): Promise<EmailDeliveryResult> {
      log(
        `email provider=console template=${message.templateId ?? 'none'} to=${message.to} status=sent`,
      );
      return { status: 'sent' };
    },
    async health() {
      return { status: 'ok' };
    },
  };
}
