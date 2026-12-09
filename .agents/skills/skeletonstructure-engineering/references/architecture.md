# Architecture

This describes the verified implementation as of the 2026-11-27 research snapshot. Re-check source before relying on volatile details such as commit hashes or dependency versions.

## Workspace layout

```text
packages/core                 config, database, modules, api, security
packages/module-users         identity, profiles, roles, permissions
packages/module-auth          sessions, login, CSRF, password reset
packages/module-catalog       generic items, cursor API, extension ports
packages/module-products      product details and price resolver
packages/module-inventory     stock reservation port
packages/module-orders        idempotent orders, immutable snapshots
packages/module-notifications principal-scoped in-app notifications (experimental)
packages/module-payments      provider-agnostic payment intents and webhook verification (experimental)
packages/app-composition      checked-in static wiring and migrations
packages/sdk                  generated types + thin fetch client
packages/backup               operator-only PostgreSQL backup/verify/restore CLI
apps/demo-ecommerce           separate Fastify API + Vite storefront
templates/basic-app           minimal starter app with opt-in migration readiness
examples/frontend-*           vanilla and React SDK examples
openapi/                      committed public OpenAPI artifact
tests/regression/             cross-cutting invariant tests
docs/                         architecture, API, security, release, QA, operations docs
scripts/                      start, migrate, cleanup, artifact generation
```

`templates/basic-app` is the workspace starter merged through PR #9; it composes shared modules without adding domain code to `packages/`.

Core public subpaths: `.`, `./api`, `./config`, `./database`, `./email`, `./jobs`, `./lifecycle`, `./logging`, `./modules`, `./security`, `./storage`. The SDK exposes one root entrypoint and has zero runtime dependencies. All packages/apps are private and version `0.2.0`.

## Module contract and registry

`ModuleDefinition` declares `id`, `version`, `stability`, `requires`, `enhances`, `provides`, `consumes`, config schema, permissions, `register()`, and optional `publicApi`. `composeModuleRegistry()` accepts an explicit checked-in list; there is no disk discovery.

The frozen `ModuleContext` exposes config, app config, database, scoped permission/route registrars, `use()` for declared hard dependencies, and `port()` for declared consumed ports. Undeclared dependencies, missing/ambiguous ports, version mismatches, missing port APIs, and cycles fail during graph validation.

Verified module graph:

| Module          | Hard `requires`                 | Provides           | Consumes                                                               |
| --------------- | ------------------------------- | ------------------ | ---------------------------------------------------------------------- |
| `users`         | —                               | public API         | —                                                                      |
| `auth`          | `users`                         | `buyer-context@1`  | —                                                                      |
| `catalog`       | —                               | public API         | —                                                                      |
| `products`      | `catalog`                       | `price-resolver@1` | —                                                                      |
| `inventory`     | `catalog`                       | `inventory@1`      | —                                                                      |
| `orders`        | `auth`, `users`, `catalog`      | public API         | required `buyer-context@1`; optional `price-resolver@1`, `inventory@1` |
| `notifications` | —                               | public API         | —                                                                      |
| `payments`      | —                               | public API         | —                                                                      |
| demo `cart`     | `catalog`, `products`, `orders` | public API         | `buyer-context@1`                                                      |

Port IDs are mirrored as strings across modules to avoid implementation coupling. Catalog owns generic port contracts (`PriceResolverPort`, `InventoryPort`, money/context/snapshot types). Orders depends on auth/users in the module graph but imports only public APIs injected by composition.

## Static composition and startup

`createM8Composition()` builds users, auth, catalog, products, inventory, orders, notifications, and payments, plus optional `additionalModules`; notifications and payments are disabled by default and opt-in through `modules.notifications.enabled` / `modules.payments.enabled`. It:

1. Rejects multiple enabled price resolvers before listen with `AMBIGUOUS_PRICE_RESOLVER`.
2. Requires buyer binding when orders are enabled.
3. Activates the registry from explicit definitions.
4. Rebuilds orders with resolved optional price/inventory APIs.
5. Filters route handlers to the activation report.
6. Returns registry, activation report, route handlers, authenticator, CSRF guard, and public APIs.

`additionalModules` is for applications declaring their own static providers; it is not plugin discovery. `startApplication()` now owns the established startup sequence: load config, create the configured logger and lifecycle, initialize the database, create the audit sink, call the injected composer, create one Fastify server, install the bounded shutdown coordinator, listen, start optional injected workers, then mark readiness. `close()` stops workers before HTTP and database shutdown, and startup failure also stops any workers already started. It returns the app plus config, composition, logger, lifecycle, and `close()`. `runApplicationMigrations()` owns the matching CLI sequence. Composition failures happen before listen.

## Request/data flow

```mermaid
flowchart LR
  Browser -->|HTTP/SDK| API[Fastify /v1]
  API --> Guard[request id, authz, CSRF, CORS, rate limit]
  Guard --> Routes[declared route handlers]
  Routes --> Services[module services]
  Services --> DB[(One PostgreSQL pool)]
  Services --> Ports[declared ports / public APIs]
  Ports --> Services
  Services --> Resp[envelope + requestId]
  Resp --> Browser
```

The demo cart is app-local: its routes use `buyer-context@1`, never accept a buyer ID from the client, resolve prices server-side, and checkout snapshots cart lines into shared orders with an idempotency key.

## Engine capabilities and optional modules

- **Jobs (core):** `@skeletonstructure/core/jobs` owns the `core_jobs` table and a PostgreSQL queue. `createJobStore()` claims with `FOR UPDATE SKIP LOCKED`, bounded leases, attempt limits, idempotency keys, and expired-lease recovery. `createBackgroundWorker()` validates registered handlers with Zod, processes a batch with bounded concurrency, schedules exponential retries, marks missing-handler/invalid-payload jobs dead, optionally records namespaced audit actions, and drains in-flight work on stop. `startApplication({ workers })` starts workers after listen and stops them before HTTP/database close. Jobs are at-least-once; handlers must be idempotent.
- **Email (core):** the canonical `EmailProvider` port lives in `@skeletonstructure/core/email` with console, test-only memory, and generic HTTP relay adapters. `createConfiguredEmailProvider()` selects the configured adapter but never creates a default remote provider. There is no SMTP dependency. Auth password-reset email remains immediate and outside the job queue; `module-auth/src/email.ts` is a compatibility re-export.
- **Storage (core):** `@skeletonstructure/core/storage` exports an `ObjectStorage` port with memory and local adapters. Validation covers key shape, content type, metadata, and size; local paths are SHA-256-derived, never raw keys, and data/metadata are written to temporary files before publication. No shared upload/download route exists; applications own HTTP surfaces and authorization.
- **Notifications (module):** `module-notifications` owns `notifications_notifications`, dedupe per `(recipientRef, dedupeKey)`, principal-scoped list/read/read-all routes, and cursor pagination. Creation is an in-process service API. Single reads return `{ notification }` to avoid collision with the shared cursor-page detector.
- **Payments (module):** `module-payments` owns `payments_payment_intents` and `payments_webhook_events`. It provides owner-scoped idempotent creation, read/list/cancel, an application-supplied `PaymentProviderPort`, and `handleWebhook()` with HMAC-SHA256 verification over `${timestamp}.${rawBody}`, timestamp tolerance, event dedupe, and terminal-state protection. Applications own the public webhook route and raw-body capture. No provider SDK, card data, refunds, order-status mutation, or fulfillment is included.
- **Audit (core):** built-in actions still validate normally; modules may record namespaced actions matching the documented pattern. Audit remains append-only with no query/export, retention automation, or hash chain.

## API contract

- One Fastify instance; `/v1` for all business routes.
- Request IDs: `req_<uuid>`, returned as `x-request-id`.
- Success: `{ data, meta: { requestId, nextCursor? } }`.
- Error: `{ error: { code, message, details?, requestId } }`.
- Global deny-by-default permission guard: missing principal → `401`, missing permission → `403`.
- CSRF preHandler runs on `POST`, `PUT`, `PATCH`, `DELETE` when a guard is supplied; cookie sessions are challenged, bearer clients are intentionally exempt.
- Exact-origin CORS only; wildcard with credentials is rejected; no configured origins means no cross-origin headers.
- Global rate limit with a memory default or an explicitly injected Redis-compatible store, plus stricter auth route limits; storage errors fail closed.
- Request-scoped structured logs bind the response `requestId`; bodies, headers, and raw URLs are not logged.
- `/health/live` and `/health/ready` are unprefixed, excluded from public OpenAPI, and exempt from rate limiting. Readiness includes optional lifecycle/store/audit checks.
- `/v1/config/public` is an allowlist: `appName`, `apiBaseUrl: '/v1'`, `authMode: 'session'`, enabled module IDs.
- Committed public OpenAPI contains 28 operations across 20 paths, including the opt-in notification and payment routes. Generated artifact checks compare exact bytes.

Consumers must not add health/private config to public OpenAPI or hand-edit generated files.

## Database architecture

- Core owns one `Database` singleton: `initializeDatabase()`, `getDatabase()`, `closeDatabase()`, `db`, `transaction()`, `health()`, `migrate()`. Modules do not create pools.
- Initialization runs `SELECT 1`; health maps failures to `DATABASE_UNAVAILABLE` or `DATABASE_NOT_INITIALIZED`.
- Migrations run under advisory lock `(1934793174, 1)` and report applied/up-to-date by comparing migration counts.
- The pinned v0.1.0 core baseline migration intentionally contains no application tables; M11 appends a core migration for the append-only `core_audit_events` table and M14 appends `core_jobs` before the users/auth migrations.
- Shared migration order: core → users → auth → catalog → products → inventory → orders → notifications → payments. Demo adds its cart migration after shared migrations. New migrations are additive; existing hashes are not rewritten.
- Each module owns a Drizzle config and migration folder. Future migrations are appended and reviewed; production must not auto-migrate on startup.
- An opt-in readiness check compares expected Drizzle SQL hashes from explicit folders with `drizzle.__drizzle_migrations`; its only failure reason is `MIGRATIONS_PENDING`.
- Important constraints: unique user email, unique catalog slug, unique SKU, non-negative prices/stock, unique `(buyer_ref, idempotency_key)`, buyer kind `user`, confirmed order status, and immutable order-line snapshots.

Orders idempotency is transaction-scoped: insert pending record; same hash returns the original order; different hash returns `IDEMPOTENCY_CONFLICT`; pending conflict returns `CONFLICT`. Prices are server-authoritative and line details are snapshotted at creation.

## Configuration

Precedence: process environment → `.env.local` → `.env` → `skeleton.config.ts` → defaults. Config file names searched include `skeleton.config.ts`, `.mts`, `.cts`, `.js`, and `.mjs`.

`loadConfig()` aggregates env/config/Zod issues into one `ConfigError` before startup. Secrets come from `env(...)`; literal `database.url` values are rejected. Startup summaries are redacted.

Notable defaults: app `SkeletonStructure`, development env, server `0.0.0.0:3000`, DB pool max 10, JSON logs with redaction, `skel_session` httpOnly cookie, CSRF enabled, exact-origin CORS with credentials, global rate limit 100/60s, all modules disabled, password minimum 12, idempotency key required, console email provider, in-memory object storage, and in-process job settings (`default` queue, 1s poll, batch 10, concurrency 4, 30s lease, 5 attempts).

Production validation requires secure cookies, JSON logs, CSRF enabled, no wildcard CORS with credentials, and protected redaction defaults.

## Extensibility and integration patterns

- **Module APIs**: use `publicApi` and declared ports; never import another module's internals.
- **App-local additions**: pass static providers in `additionalModules`; declare their own migrations, routes, permissions, and public APIs.
- **Catalog extensions**: expansion providers keyed by `kind`; domain extensions own their tables and snapshots.
- **Optional capabilities**: `price-resolver@1` and `inventory@1` are consumed only when declared and unambiguously provided. Notifications, payments, and the in-process job worker are opt-in; email and storage adapter selection is configuration, not module activation.
- **Readiness**: injected `ReadinessCheck` seam exists; core reserves `config`, `database`, `rateLimitStore`, `audit`, and `lifecycle` IDs. Migration readiness uses the separate `migrationCheck` server option and remains opt-in; `templates/basic-app` enables it.
- **Clients**: shared SDK for public routes; app-local generated client for app-only routes.
- **Artifacts**: deterministic generators/checks for OpenAPI, SDK types, demo client, and config reference.

## Backup and recovery utility

`packages/backup` is an independent operator utility, not part of the core runtime. It exposes one CLI with `backup`, `verify`, and `restore` subcommands and is also available as small library functions for tests.

- Backup: `pg_dump --format=custom` to a temporary file in the output directory, `pg_restore --list` readability check, SHA-256 manifest, verification, then atomic renames to publish the archive and manifest. Existing artifacts are never overwritten.
- Verification: manifest shape/size/SHA-256 checks plus `pg_restore --list`; this proves integrity and readability, not restorability.
- Restore: verifies the artifact first, requires an explicit empty target, refuses source==target, and runs `pg_restore --single-transaction --no-owner --no-privileges`. It never drops, recreates, or overwrites objects and never runs at startup.
- Credentials are passed only through `PG*` environment variables to child processes; argv never contains connection URLs. Child environments are minimal, output capture is bounded, and captured text is redacted.
- Client/server majors must match. The integration test uses a real PostgreSQL 16 server and its PostgreSQL 16 client tools; no other combination is claimed.

Backup scheduling, retention, storage, encryption-at-rest, PITR, and restore drills remain operator responsibilities. See `docs/operations/backup-recovery.md`.

## Deployment considerations

- Demo API runs on `127.0.0.1:3000`; Vite dev server on `http://127.0.0.1:5173`; CORS must name the exact frontend origin.
- Health endpoints support liveness/readiness probes.
- Production guidance: least-privilege DB role, `NODE_ENV=production`, `COOKIE_SECURE=true`, `DATABASE_SSL=true`, exact `CORS_ORIGINS`, managed secrets and TLS, explicit migrations.
- `docs/operations/deployment.md` covers prerequisites, configuration, build/start, explicit migrations, health verification, graceful shutdown, troubleshooting, and an operator checklist; `docs/operations/observability.md` documents existing signals and gaps.
- Backup/restore guidance and the operator-only utility are documented in `docs/operations/backup-recovery.md`; the tooling is not imported by the runtime.
- No production deployment manifests or fork-upgrade procedure are provided. Hosting, Kubernetes, metrics/tracing platforms, scheduling, and PITR remain operator responsibilities.
- Applications should own their database and deployment rather than share one with the foundation or another application.
