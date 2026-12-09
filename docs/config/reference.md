# Configuration reference

This file is generated from the core configuration field metadata. Do not edit it by hand.

Regenerate with `pnpm config:docs`.

## Precedence

1. Process environment variables
2. `.env.local`
3. `.env`
4. `skeleton.config.ts` values
5. Built-in defaults

Secret fields can only be supplied through environment variables using `env(...)` in the config file. Literal secrets in `skeleton.config.ts` fail validation.

## Fields

| Field | Environment variable | Required | Secret | Type | Default | Description |
| --- | --- | --- | --- | --- | --- | --- |
| `app.name` | — | no | no | `string` | `SkeletonStructure` | Display name used in logs and generated documentation |
| `app.env` | `NODE_ENV` | no | no | `development \| test \| production` | `development` | Runtime environment; production enables stricter validation |
| `app.url` | `APP_URL` | no | no | `string` | `http://localhost:3000` | Absolute http(s) application URL used for generated links |
| `server.host` | `HOST` | no | no | `string` | `0.0.0.0` | Address the HTTP server binds to |
| `server.port` | `PORT` | no | no | `integer` | `3000` | HTTP listen port between 1 and 65535 |
| `server.trustProxy` | `TRUST_PROXY` | no | no | `boolean` | `false` | Trust forwarded headers from a known reverse proxy |
| `database.url` | `DATABASE_URL` | yes | yes | `postgres connection string` | — | PostgreSQL connection string; must be supplied through env |
| `database.ssl` | `DATABASE_SSL` | no | no | `boolean` | `false` | Enable PostgreSQL TLS |
| `database.pool.max` | `DB_POOL_MAX` | no | no | `integer` | `10` | Maximum number of pooled database connections |
| `database.pool.idleTimeoutMs` | `DB_POOL_IDLE_TIMEOUT_MS` | no | no | `integer` | `300000` | Milliseconds an idle pooled connection may remain open |
| `database.pool.connectTimeoutMs` | `DB_POOL_CONNECT_TIMEOUT_MS` | no | no | `integer` | `10000` | Milliseconds to wait for a connection from the pool |
| `logging.level` | `LOG_LEVEL` | no | no | `trace \| debug \| info \| warn \| error` | `info` | Minimum log level |
| `logging.format` | `LOG_FORMAT` | no | no | `json \| pretty` | `json` | Log output format; production requires json |
| `logging.redact` | — | no | no | `string[]` | `password, token, cookie, authorization, databaseUrl` | Additional redaction keys; defaults cannot be removed |
| `security.sessionCookie.name` | — | no | no | `string` | `skel_session` | Name of the opaque session cookie |
| `security.sessionCookie.secure` | `COOKIE_SECURE` | no | no | `boolean` | `false` | Require HTTPS; must be true in production |
| `security.sessionCookie.sameSite` | — | no | no | `lax \| strict` | `lax` | Cookie SameSite policy |
| `security.sessionCookie.httpOnly` | — | no | no | `true` | `true` | Always true; JavaScript access to the session cookie is forbidden |
| `security.sessionCookie.maxAgeHours` | `SESSION_TTL_HOURS` | no | no | `integer` | `24` | Session lifetime in hours |
| `security.csrf.enabled` | — | no | no | `boolean` | `true` | CSRF protection for cookie-based mutations; cannot be disabled in production |
| `security.cors.origins` | `CORS_ORIGINS` | no | no | `string[]` | `[]` | Exact allowed origins; empty means same-origin only |
| `security.cors.credentials` | — | no | no | `boolean` | `true` | Allow credentials for explicitly listed origins |
| `security.rateLimit.enabled` | — | no | no | `boolean` | `true` | Enable the global request limiter; cannot be disabled in production |
| `security.rateLimit.store` | `RATE_LIMIT_STORE` | no | no | `memory \| redis` | `memory` | Shared limiter storage; redis requires an injected client |
| `security.rateLimit.failurePolicy` | — | no | no | `deny` | `deny` | Storage failures deny requests instead of silently skipping limits |
| `security.rateLimit.max` | `RATE_LIMIT_MAX` | no | no | `integer` | `100` | Maximum requests per window |
| `security.rateLimit.windowMs` | `RATE_LIMIT_WINDOW_MS` | no | no | `integer` | `60000` | Rate-limit window length in milliseconds |
| `security.rateLimit.redis.keyPrefix` | `RATE_LIMIT_REDIS_KEY_PREFIX` | no | no | `string` | `skel:ratelimit:` | Key prefix for the optional Redis limiter provider |
| `modules.auth.enabled` | — | no | no | `boolean` | `false` | Enable authentication and opaque database sessions |
| `modules.auth.passwordMinLength` | — | no | no | `integer` | `12` | Minimum accepted password length |
| `modules.users.enabled` | — | no | no | `boolean` | `false` | Enable user profiles |
| `modules.users.allowSelfUpdate` | — | no | no | `boolean` | `true` | Allow users to update their own profile |
| `modules.catalog.enabled` | — | no | no | `boolean` | `false` | Enable the generic catalog core |
| `modules.catalog.publicRead` | — | no | no | `boolean` | `false` | Allow anonymous catalog reads; explicit opt-in only |
| `modules.products.enabled` | — | no | no | `boolean` | `false` | Enable the e-commerce catalog extension |
| `modules.products.defaultCurrency` | — | no | no | `ISO 4217 code` | `USD` | Default currency for product prices |
| `modules.orders.enabled` | — | no | no | `boolean` | `false` | Enable authenticated orders |
| `modules.orders.requireIdempotencyKey` | — | no | no | `boolean` | `true` | Require an idempotency key when creating orders |
| `modules.inventory.enabled` | — | no | no | `boolean` | `false` | Enable stock tracking |
| `modules.inventory.allowNegativeStock` | — | no | no | `boolean` | `false` | Allow overselling when stock is exhausted |
| `modules.notifications.enabled` | — | no | no | `boolean` | `false` | Enable in-app notifications owned by the authenticated principal |
| `modules.payments.enabled` | — | no | no | `boolean` | `false` | Enable generic payment intents, cancellation, and verified webhooks |
| `modules.payments.defaultProvider` | — | no | no | `string` | `generic` | Provider label recorded on payment intents when none is supplied |
| `modules.payments.requireIdempotencyKey` | — | no | no | `boolean` | `true` | Require an idempotency key when creating payment intents |
| `jobs.queue` | — | no | no | `string` | `default` | Queue name claimed by an in-process background worker |
| `jobs.pollIntervalMs` | — | no | no | `integer` | `1000` | Milliseconds between background worker polls; minimum 100 |
| `jobs.batchSize` | — | no | no | `integer` | `10` | Maximum jobs claimed per worker poll between 1 and 100 |
| `jobs.concurrency` | — | no | no | `integer` | `4` | Maximum jobs processed concurrently between 1 and 32 |
| `jobs.leaseMs` | — | no | no | `integer` | `30000` | Processing lease duration before an unfinished job is recoverable |
| `jobs.maxAttempts` | — | no | no | `integer` | `5` | Default maximum attempts for enqueued jobs between 1 and 20 |
| `jobs.baseRetryDelayMs` | — | no | no | `integer` | `1000` | Base delay for exponential job retry backoff |
| `jobs.maxRetryDelayMs` | — | no | no | `integer` | `60000` | Upper bound for exponential job retry backoff |
| `providers.email.driver` | — | no | no | `console \| memory \| http` | `console` | Email adapter; memory is test-only and http requires an explicit relay URL |
| `providers.email.http.url` | — | no | no | `string` | — | Explicit http(s) email relay endpoint when the http driver is selected |
| `providers.email.http.timeoutMs` | — | no | no | `integer` | `10000` | Email relay request timeout between 100 and 60000 milliseconds |
| `providers.storage.driver` | — | no | no | `memory \| local` | `memory` | Object storage adapter; memory is test-only, local uses an application-owned path |
| `providers.storage.memory.maxObjectBytes` | — | no | no | `integer` | `10485760` | Maximum object size for the memory storage adapter |
| `providers.storage.local.root` | — | no | no | `string` | `./.skeleton-storage` | Application-owned local directory for object storage; no HTTP surface is added |
| `providers.storage.local.maxObjectBytes` | — | no | no | `integer` | `10485760` | Maximum object size for the local storage adapter |
