import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../src/config/index.js';
import { defineConfig, env, loadConfig } from '../../src/config/index.js';
import {
  createConfiguredEmailProvider,
  createConsoleEmailProvider,
  createHttpRelayEmailProvider,
  createInMemoryEmailProvider,
  EmailError,
} from '../../src/email/index.js';

const DATABASE_URL = 'postgres://skeleton:skeleton@localhost:5432/skeleton';

async function configWithEmail(
  driver: 'console' | 'memory' | 'http',
  url?: string,
): Promise<AppConfig> {
  return loadConfig({
    envFiles: false,
    environment: { DATABASE_URL },
    config: () =>
      defineConfig({
        database: { url: env('DATABASE_URL') },
        providers: {
          email: {
            driver,
            ...(url === undefined ? {} : { http: { url } }),
          },
        },
      }),
  });
}

describe('core email adapters', () => {
  it('logs only recipient, template, and status in the console adapter', async () => {
    const lines: string[] = [];
    const provider = createConsoleEmailProvider((line) => lines.push(line));
    await provider.send({
      to: 'person@example.com',
      subject: 'Reset',
      templateId: 'password-reset',
      text: 'secret-token',
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('template=password-reset');
    expect(lines[0]).toContain('to=person@example.com');
    expect(lines[0]).not.toContain('secret-token');
  });

  it('captures messages in the memory adapter', async () => {
    const provider = createInMemoryEmailProvider();
    await provider.send({ to: 'a@example.com', subject: 'Hi', text: 'Body' });
    expect(provider.messages).toHaveLength(1);
    expect(provider.messages[0]).toMatchObject({ to: 'a@example.com', subject: 'Hi' });
  });

  it('posts the canonical message to an explicit relay', async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200 }));
    const provider = createHttpRelayEmailProvider({
      url: 'https://relay.example.com/send',
      headers: { authorization: 'Bearer test' },
      fetch,
    });
    const result = await provider.send({
      to: 'a@example.com',
      subject: 'Hi',
      text: 'Body',
      templateId: 'welcome',
      tags: { source: 'test' },
    });
    expect(result).toEqual({ status: 'sent' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe('https://relay.example.com/send');
    expect(JSON.parse(init.body)).toMatchObject({
      to: 'a@example.com',
      subject: 'Hi',
      text: 'Body',
      templateId: 'welcome',
      tags: { source: 'test' },
    });
  });

  it('rejects invalid relay URLs and non-success responses', async () => {
    expect(() =>
      createHttpRelayEmailProvider({ url: 'http://user:pass@relay.example.com' }),
    ).toThrow(EmailError);
    expect(() => createHttpRelayEmailProvider({ url: 'ftp://relay.example.com' })).toThrow(
      EmailError,
    );

    const failing = createHttpRelayEmailProvider({
      url: 'https://relay.example.com/send',
      fetch: vi.fn(async () => ({ ok: false, status: 500 })),
    });
    await expect(
      failing.send({ to: 'a@example.com', subject: 'Hi', text: 'Body' }),
    ).rejects.toMatchObject({ code: 'EMAIL_DELIVERY_FAILED' });
  });

  it('builds the configured adapter and requires a relay URL for http', async () => {
    expect((await configWithEmail('memory')).providers.email.driver).toBe('memory');
    expect(createConfiguredEmailProvider(await configWithEmail('console')).id).toBe('console');
    expect(createConfiguredEmailProvider(await configWithEmail('memory')).id).toBe('memory');
    expect(
      createConfiguredEmailProvider(await configWithEmail('http', 'https://relay.example.com/send'))
        .id,
    ).toBe('http-relay');

    await expect(configWithEmail('http')).rejects.toThrow(/relay URL/i);
  });
});
