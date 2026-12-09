import { z } from 'zod';

import type { SecretValue } from './env.js';
import {
  EXACT_ORIGIN_ISSUE_MESSAGES,
  exactOriginIssue,
  HTTP_URL_ISSUE_MESSAGES,
  httpUrlIssue,
} from './url.js';

export const APP_ENVIRONMENTS = ['development', 'test', 'production'] as const;
export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error'] as const;
export const LOG_FORMATS = ['json', 'pretty'] as const;
export const COOKIE_SAME_SITE_MODES = ['lax', 'strict'] as const;
export const EMAIL_DRIVERS = ['console', 'memory', 'http'] as const;
export const STORAGE_DRIVERS = ['memory', 'local'] as const;
export const RATE_LIMIT_STORES = ['memory', 'redis'] as const;
export const RATE_LIMIT_FAILURE_POLICIES = ['deny'] as const;

export const DEFAULT_REDACT_KEYS: readonly string[] = [
  'password',
  'token',
  'cookie',
  'authorization',
  'databaseUrl',
];

const databaseUrlSchema = z
  .string()
  .min(1)
  .regex(/^postgres(?:ql)?:\/\//, 'Database URL must use postgres:// or postgresql://');

export const configSchema = z
  .object({
    app: z
      .object({
        name: z.string().min(1).default('SkeletonStructure'),
        env: z.enum(APP_ENVIRONMENTS).default('development'),
        url: z
          .string()
          .min(1)
          .superRefine((value, ctx) => {
            const issue = httpUrlIssue(value);
            if (issue !== undefined) {
              ctx.addIssue({ code: 'custom', message: HTTP_URL_ISSUE_MESSAGES[issue] });
            }
          })
          .default('http://localhost:3000'),
      })
      .prefault({}),
    server: z
      .object({
        host: z.string().min(1).default('0.0.0.0'),
        port: z.number().int().min(1).max(65_535).default(3000),
        trustProxy: z.boolean().default(false),
      })
      .prefault({}),
    database: z.object({
      url: databaseUrlSchema,
      ssl: z.boolean().default(false),
      pool: z
        .object({
          max: z.number().int().min(1).default(10),
          idleTimeoutMs: z.number().int().min(1000).max(2_147_483_647).default(300_000),
          connectTimeoutMs: z.number().int().min(1000).max(2_147_483_647).default(10_000),
        })
        .prefault({}),
    }),
    logging: z
      .object({
        level: z.enum(LOG_LEVELS).default('info'),
        format: z.enum(LOG_FORMATS).default('json'),
        redact: z.array(z.string().min(1)).default([...DEFAULT_REDACT_KEYS]),
      })
      .prefault({}),
    security: z
      .object({
        sessionCookie: z
          .object({
            name: z.string().min(1).default('skel_session'),
            secure: z.boolean().default(false),
            sameSite: z.enum(COOKIE_SAME_SITE_MODES).default('lax'),
            httpOnly: z.literal(true).default(true),
            maxAgeHours: z.number().int().min(1).default(24),
          })
          .prefault({}),
        csrf: z
          .object({
            enabled: z.boolean().default(true),
          })
          .prefault({}),
        cors: z
          .object({
            origins: z
              .array(
                z
                  .string()
                  .min(1)
                  .superRefine((value, ctx) => {
                    const issue = exactOriginIssue(value);
                    if (issue !== undefined) {
                      ctx.addIssue({
                        code: 'custom',
                        message: EXACT_ORIGIN_ISSUE_MESSAGES[issue],
                      });
                    }
                  }),
              )
              .default([]),
            credentials: z.boolean().default(true),
          })
          .prefault({}),
        rateLimit: z
          .object({
            enabled: z.boolean().default(true),
            max: z.number().int().min(1).default(100),
            windowMs: z.number().int().min(1).default(60_000),
            store: z.enum(RATE_LIMIT_STORES).default('memory'),
            failurePolicy: z.enum(RATE_LIMIT_FAILURE_POLICIES).default('deny'),
            redis: z
              .object({
                keyPrefix: z.string().min(1).default('skel:ratelimit:'),
              })
              .prefault({}),
          })
          .prefault({}),
      })
      .prefault({}),
    modules: z
      .object({
        auth: z
          .object({
            enabled: z.boolean().default(false),
            passwordMinLength: z.number().int().min(12).default(12),
          })
          .prefault({}),
        users: z
          .object({
            enabled: z.boolean().default(false),
            allowSelfUpdate: z.boolean().default(true),
          })
          .prefault({}),
        catalog: z
          .object({
            enabled: z.boolean().default(false),
            publicRead: z.boolean().default(false),
          })
          .prefault({}),
        products: z
          .object({
            enabled: z.boolean().default(false),
            defaultCurrency: z
              .string()
              .regex(/^[A-Z]{3}$/, 'Currency must be a three-letter uppercase ISO 4217 code')
              .default('USD'),
          })
          .prefault({}),
        orders: z
          .object({
            enabled: z.boolean().default(false),
            requireIdempotencyKey: z.boolean().default(true),
          })
          .prefault({}),
        inventory: z
          .object({
            enabled: z.boolean().default(false),
            allowNegativeStock: z.boolean().default(false),
          })
          .prefault({}),
        notifications: z
          .object({
            enabled: z.boolean().default(false),
          })
          .prefault({}),
        payments: z
          .object({
            enabled: z.boolean().default(false),
            defaultProvider: z
              .string()
              .regex(/^[a-z][a-z0-9_.-]{0,63}$/, 'Payment provider id is invalid')
              .default('generic'),
            requireIdempotencyKey: z.boolean().default(true),
          })
          .prefault({}),
      })
      .prefault({}),
    jobs: z
      .object({
        queue: z.string().min(1).default('default'),
        pollIntervalMs: z.number().int().min(100).default(1000),
        batchSize: z.number().int().min(1).max(100).default(10),
        concurrency: z.number().int().min(1).max(32).default(4),
        leaseMs: z.number().int().min(1000).default(30_000),
        maxAttempts: z.number().int().min(1).max(20).default(5),
        baseRetryDelayMs: z.number().int().min(0).default(1000),
        maxRetryDelayMs: z.number().int().min(0).default(60_000),
      })
      .prefault({}),
    providers: z
      .object({
        email: z
          .object({
            driver: z.enum(EMAIL_DRIVERS).default('console'),
            http: z
              .object({
                url: z
                  .string()
                  .min(1)
                  .superRefine((value, ctx) => {
                    const issue = httpUrlIssue(value);
                    if (issue === 'not-absolute-http-url') {
                      ctx.addIssue({
                        code: 'custom',
                        message: 'Email relay URL must be an absolute http(s) URL.',
                      });
                    }
                    if (issue === 'credentials-not-allowed') {
                      ctx.addIssue({
                        code: 'custom',
                        message: 'Email relay URL must not include embedded credentials.',
                      });
                    }
                  })
                  .optional(),
                timeoutMs: z.number().int().min(100).max(60_000).default(10_000),
              })
              .prefault({}),
          })
          .prefault({}),
        storage: z
          .object({
            driver: z.enum(STORAGE_DRIVERS).default('memory'),
            memory: z
              .object({
                maxObjectBytes: z.number().int().min(1).max(52_428_800).default(10_485_760),
              })
              .prefault({}),
            local: z
              .object({
                root: z.string().min(1).default('./.skeleton-storage'),
                maxObjectBytes: z.number().int().min(1).max(52_428_800).default(10_485_760),
              })
              .prefault({}),
          })
          .prefault({}),
      })
      .prefault({}),
  })
  .superRefine((config, ctx) => {
    const production = config.app.env === 'production';

    if (production && !config.security.sessionCookie.secure) {
      ctx.addIssue({
        code: 'custom',
        path: ['security', 'sessionCookie', 'secure'],
        message: 'Session cookies must be secure in production',
      });
    }

    if (production && config.logging.format !== 'json') {
      ctx.addIssue({
        code: 'custom',
        path: ['logging', 'format'],
        message: 'Logging format must be json in production',
      });
    }

    if (production && !config.security.csrf.enabled) {
      ctx.addIssue({
        code: 'custom',
        path: ['security', 'csrf', 'enabled'],
        message: 'CSRF protection cannot be disabled in production',
      });
    }

    if (production && !config.security.rateLimit.enabled) {
      ctx.addIssue({
        code: 'custom',
        path: ['security', 'rateLimit', 'enabled'],
        message: 'Rate limiting cannot be disabled in production',
      });
    }

    if (config.providers.email.driver === 'http' && config.providers.email.http.url === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['providers', 'email', 'http', 'url'],
        message: 'The http email driver requires an explicit relay URL',
      });
    }

    if (config.jobs.maxRetryDelayMs < config.jobs.baseRetryDelayMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['jobs', 'maxRetryDelayMs'],
        message: 'jobs.maxRetryDelayMs must be greater than or equal to jobs.baseRetryDelayMs',
      });
    }

    const redactKeys = new Set(config.logging.redact.map((key) => key.toLowerCase()));
    for (const key of DEFAULT_REDACT_KEYS) {
      if (!redactKeys.has(key.toLowerCase())) {
        ctx.addIssue({
          code: 'custom',
          path: ['logging', 'redact'],
          message: `Default redaction key ${key} cannot be removed`,
        });
      }
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

type SchemaInput = z.input<typeof configSchema>;

export type ConfigInput = Omit<SchemaInput, 'database'> & {
  readonly database: Omit<NonNullable<SchemaInput['database']>, 'url'> & {
    readonly url: SecretValue;
  };
};
