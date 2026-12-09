import type { EmailDeliveryResult, EmailMessage, EmailProvider } from './types.js';

export interface CapturedEmailMessage extends EmailMessage {
  readonly sentAt: Date;
}

/** Test-only provider that captures messages in memory instead of printing them. */
export function createInMemoryEmailProvider(): EmailProvider & {
  readonly messages: readonly CapturedEmailMessage[];
} {
  const messages: CapturedEmailMessage[] = [];
  return {
    id: 'memory',
    messages,
    async send(message): Promise<EmailDeliveryResult> {
      messages.push({ ...message, sentAt: new Date() });
      return { status: 'sent' };
    },
    async health() {
      return { status: 'ok' };
    },
  };
}
