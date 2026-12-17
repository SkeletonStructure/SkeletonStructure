# Changelog

All notable changes are recorded here. The format is based on Keep a Changelog and this project follows Semantic Versioning.

## [Unreleased]

### Fixed

- Notification cursor pagination now advances in the same direction as ascending list ordering, so subsequent pages no longer repeat earlier notifications or omit later ones.
- Order creation rejects quantities, resolved unit amounts, line totals, and computed order totals outside PostgreSQL's signed 32-bit integer range with `400 VALIDATION_ERROR` before persistence, instead of exposing a database overflow as `500 INTERNAL`.
- M8 composition now binds `orders` to the public API of the `price-resolver@1` provider selected in the activation report, so an application-owned provider passed through `additionalModules` is used instead of the built-in products resolver.
- Local object storage `get()` now verifies body size and SHA-256 ETag against published metadata and fails closed with `STORAGE_UNAVAILABLE` if an interrupted overwrite leaves mismatched bytes and metadata.
- Inventory `set()` now returns the persisted row after its upsert, so updating stock preserves the existing reservation count in the response instead of reporting zero.
- Demo cart checkout cleanup failures now emit a redacted `cart.cleanup_failed` event through the request-scoped logger with the order ID and request ID, instead of forwarding raw exception text and SQL to `console.error`.
- Job enqueue now rejects top-level functions and symbols with `JobError('JOB_INVALID_INPUT')` instead of leaking a native `TypeError` from `Buffer.byteLength`.

### Security

- Cleared the repository's remaining dev/transitive dependency advisories with two targeted root `pnpm.overrides`: `@esbuild-kit/core-utils>esbuild` `0.25.12` (removes the pinned esbuild `~0.18.20` used by the drizzle-kit config loader) and `archiver-utils>glob` `15.0.3` (removes the vulnerable glob/minimatch/`foreground-child`/`cross-spawn` chain under Testcontainers' archiver). `pnpm audit --audit-level=high` and `pnpm audit --prod --audit-level=high` now both report no known vulnerabilities. Runtime dependencies are unchanged.

## [0.3.0] - 2026-12-10

M13 production-operations work and M14 reusable engine capabilities were merged through PRs #17, #18, #19, #24, and #26 and are included in this release. The `v0.1.0` compatibility baseline remains frozen; `v0.2.0` is the previous release.

### Added

- M13 operator-only `@skeletonstructure/backup` package with one CLI (`backup`, `verify`, `restore`), root `db:backup`, `db:backup:verify`, and `db:restore` scripts, custom-format `pg_dump` archives, SHA-256 manifests, `pg_restore --list` verification, temporary-file publication, and explicit empty-target restore safeguards.
- Real PostgreSQL 16 backup/restore integration test covering archive and checksum verification, restore into a separate empty database, representative data and foreign-key integrity, corrupt/missing/mismatched artifacts, failed-backup cleanup, non-empty-target refusal, source==target refusal, and client/server major-version mismatch rejection.
- Production operations documentation: deployment readiness, backup/recovery, observability, and a factual production-readiness assessment. The backup utility is tested only with matching PostgreSQL 16 client and server tools.
- ADR 0014 records the operator-only backup/restore boundary, fail-closed safety rules, tested PostgreSQL scope, alternatives, and documented limitations.
- M14 reusable engine capabilities: `@skeletonstructure/core/jobs` with a PostgreSQL-backed queue, bounded leases, idempotency keys, retries, dead states, expired-lease recovery, and an optional in-process worker wired into `startApplication()` for post-listen start and pre-shutdown drain; `@skeletonstructure/core/email` with a canonical provider port and console, test-only memory, and explicit HTTP relay adapters; `@skeletonstructure/core/storage` with memory and local object-storage adapters; an experimental principal-scoped notifications module; namespaced audit actions; and ADR 0015.
- M14 generic payments: an experimental `@skeletonstructure/module-payments` with owner-scoped idempotent payment intents, read/list/cancel, an application-supplied provider port, and HMAC-SHA256 signature-verified `handleWebhook()` for application-owned webhook routes; ADR 0016 amends ADR 0007's payment deferral while preserving the demo-local cart decision.
- Additive config fields for `jobs.*`, `providers.email.*`, `providers.storage.*`, `modules.notifications.enabled`, and `modules.payments.*`, plus generated config-reference coverage.
- A real `v0.1.0 → v0.2.0` upgrade regression test that rebuilds the tagged baseline from the pinned files, seeds data, upgrades, and asserts schema, data/foreign-key integrity, readiness, application behavior, and the append-only audit triggers.

### Changed

- Production documentation now distinguishes foundation-provided capabilities from operator responsibilities, documents explicit migration and graceful-shutdown expectations, and preserves the per-folder migration atomicity limitation.
- M14 keeps the closed audit-action vocabulary for built-ins while accepting bounded namespaced module actions, and keeps password-reset email immediate rather than moving it into the job queue.
- Removed the unused `SESSION_SECRET` entry from the exported `SecretEnvKey` union and `SECRET_ENV_KEYS` list. This is a source-level TypeScript narrowing only: runtime configuration and authentication are unchanged, sessions remain opaque and database-backed, and environment files that still define `SESSION_SECRET` continue to load because unknown variables are ignored.

### Security

- M14 adds no SMTP dependency, provider SDK, shared upload/download route, public payment webhook route, card-data storage, refund flow, order-status mutation, audit query/export, or release claim. Jobs are at-least-once; applications remain responsible for idempotent handlers, email deliverability, storage authorization and quotas, webhook raw-body capture, provider reconciliation, and compliance.
- The backup utility uses env-only credentials, bounded/redacted child-process errors, fail-closed PostgreSQL 16 client/server version checks, and refuses unsafe restore targets.

### Fixed

- Gap-aware migration application in `@skeletonstructure/core`: after Drizzle runs, `database.migrate()` reconciles the expected journal hashes and applies migrations that Drizzle's latest-timestamp check skipped, recording them with a monotonic timestamp. A fresh-install no-op remains unchanged. Upgrading a `v0.1.0` database no longer reports "Database is up to date." while leaving `core_audit_events` uncreated; if expected migrations remain unapplied, the command fails with `DATABASE_MIGRATION_FAILED` instead of reporting success.

## [0.2.0] - 2026-11-27

M11 security/operational hardening and M12 application runtime work were merged through PR #7 and PR #9 and are included in this release. The `v0.1.0` compatibility baseline is unchanged.

### Added

- M12 reusable application startup and migration helpers: `startApplication()` and `runApplicationMigrations()` in `@skeletonstructure/app-composition`, an opt-in migration readiness check in core, the `templates/basic-app` starter, and ADR 0013.
- M11.1 governance evidence for rulesets, CodeQL alerts, secret scanning, and the latest `main` CI failure; the eight pre-existing Biome formatting errors on `main` were fixed in PR #7.
- M11.2 provider-independent shared rate limiting: core `RateLimitStoreProvider` port, default in-memory store, optional injected ioredis-compatible adapter, explicit `security.rateLimit.store`, and fail-closed `skipOnError: false` enforcement before authorization/CSRF hooks.
- M11.3 persistent append-only audit events: `core_audit_events` table, database triggers, validated core sink, transaction-aware auth/users events, readiness check, and ADRs for audit logging and integrity.
- M11.4 dependency-free structured logging with JSON/pretty formats, configured redaction, request correlation, explicit lifecycle states, a bounded graceful-shutdown coordinator, and ADRs 0011–0012.
- M11.5 regression coverage for redaction, level filtering, request correlation, failed rate-limit storage, failed audit writes, named readiness failures, lifecycle transitions, and shutdown timeout behavior.

### Changed

- Root and e-commerce demo scripts now delegate to the shared runtime and migration helpers; their CLI commands and startup order remain unchanged.
- The `templates/*` workspace glob now has a `basic-app` starter with its own config, scripts, and integration test.
- Rate limits can now be shared across instances when an application injects the Redis provider; the zero-configuration in-memory behavior and all existing configuration defaults remain unchanged.
- Startup scripts now create the configured logger, mark readiness only after `listen()`, drain readiness before closing resources, and re-raise the original termination signal.
- Skill, architecture, security, API, database, QA, and current-state documentation reflects the M11/M12 implementation, with the PR #10 reconciliation, without rewriting the historical `v0.1.0` release record.

### Fixed

- Logout session revocation and its audit row now share one transaction, so an audit failure cannot leave an unrecorded revocation.
- Log messages are restricted to stable event names; arbitrary text, including embedded credentials, is replaced with `log.invalid_message`.
- Rate-limit and audit close hooks are attempted independently, so one failure cannot skip the other.
- Audit timestamps are always server-generated; callers can no longer supply `occurredAt`.
- An audit failure while recording a `429` now returns a safe `500 INTERNAL` envelope instead of letting Fastify expose raw exception text.
- The default memory limiter is capped at 5,000 keys with least-recently-used eviction, matching the bounded behavior of the previous Fastify store.

### Security

- Applications may opt into a fail-closed migration preflight that reports only `MIGRATIONS_PENDING`; SQL, migration paths, and database errors are not exposed through readiness.
- Shared limiter storage errors no longer permit unmetered requests, audit writes no longer fail silently, and readiness reports `RATE_LIMIT_STORE_UNAVAILABLE`, `AUDIT_STORE_UNAVAILABLE`, or lifecycle reasons instead of generic success.
- No CodeQL alert was dismissed and no repository setting was changed. PR #7, PR #9, and PR #10 each reported five successful checks; PR #7 and PR #9 also had two successful post-merge runs on `main`. No PR had an approving review.

## [0.1.0] - 2026-11-24

### Added

- M1 monorepo foundation: pnpm workspaces, strict TypeScript configuration, Biome, Vitest, and CI.
- MIT license, README, security policy, contribution guide, code of conduct, and ADR template.
- M2 core configuration: typed `defineConfig`, environment loading with precedence, Zod validation, aggregated errors, secret handling, redacted startup summary, sample config, `.env.example`, and generated config reference.
- M3 database infrastructure: shared PostgreSQL pool and Drizzle instance, verified initialization, duplicate-init prevention, graceful shutdown, transactions, safe health checks, advisory-locked migrations, Drizzle Kit workflow, and Testcontainers integration coverage.
- M4 module registry: explicit `ModuleDefinition`, static composition, config-driven enable/disable, dependency and port validation, deterministic topological activation, circular/missing dependency detection, scoped permission and in-memory route registration, controlled module context, redacted activation report, unit tests, and architecture/module documentation.
- M5 API infrastructure: Fastify adapter with `/v1` prefix, request IDs, JSON success/error envelopes, validation mapping, global permission guard, exact-origin CORS, per-process rate limiting, liveness/readiness, frontend-safe public config, committed OpenAPI artifact and CI freshness check, unit/integration tests, and API documentation.
- M6 authentication and authorization: `users` and `auth` modules with module-owned migrations, Argon2id password hashing, opaque SHA-256-hashed database sessions, rotating httpOnly cookies, CSRF guard, roles/permissions with explicit ownership checks, generic rate-limited auth errors, single-use expiring password reset with a redacting console email adapter, session cleanup job, security/authz integration tests, and updated OpenAPI/documentation.
- M7 frontend SDK: OpenAPI-derived TypeScript types committed under `packages/sdk/generated`, deterministic `sdk:generate`/`sdk:check` scripts, thin `fetch` client with cookie/bearer auth and in-memory CSRF rotation, typed errors for all public error codes, vanilla and React compile-checked examples, contract/security tests, documentation, ADR, and CI coverage. Catalog/orders SDK methods are deferred until real M8 API contracts exist.
- M8 first business modules: generic `catalog` CRUD with validated expansion and cursor pagination; separate `products`, `inventory`, and `orders` packages with module-owned PostgreSQL schemas and migrations; generic `PriceResolverPort`, `InventoryPort`, and `BuyerContextPort` wiring; server-side price authority; immutable order-line snapshots; transactional idempotency with duplicate-result and concurrency handling; user-only buyers and ownership checks; optional inventory reservation with oversell rejection; a non-domain `app-composition` package that fails startup with `AMBIGUOUS_PRICE_RESOLVER` before listen; refreshed OpenAPI and SDK namespaces; unit/integration/contract tests for all four modules; module READMEs, `docs/m8.md`, and ADRs 0005/0006.
- M9a complete e-commerce demo: Vite/vanilla TypeScript storefront, separate API, app-local cart module and migration, seeded user/products, server-authoritative cart pricing, authenticated and isolated cart routes, explicit checkout success/cleanup-failure semantics with idempotent retry, order-history view, demo-specific OpenAPI and generated client with drift checks, PostgreSQL migration/authz/checkout integration tests, Playwright browser happy path, `docs/m9.md`, app README, and ADR 0007. No shared core/module contract was changed and no payment was implemented.
- M10 initial release preparation: Docker PostgreSQL quick start, complete module READMEs, source-only SDK distribution guidance, threat model and security checklist, release checklist, `SECURITY.md` fallback contact and limitations, v0.1.0 release notes, version alignment, and final verification evidence.

### Changed

- Core gained only generic cursor support (`CursorPage`, `pageResult`, `isCursorPage`) and optional `meta.nextCursor`; no domain types were added to core.
- Server startup and migration scripts now use the M8 composition boundary instead of M6-only wiring.
- Root scripts, Vitest project config, Biome ignores, and CI now include M9a demo artifact checks and the real-browser e-commerce job; the public OpenAPI and SDK contracts remain unchanged.

### Known limitations

- M9b restaurant demonstration is deferred; the e-commerce demo is the only v0.1.0 demonstration application.
- No payments, guest checkout, MFA, real email adapter, persistent audit logging, shared rate limiter, multi-tenancy, or additional database engines are included.
- v0.1.0 is not claimed to be completely secure or production-ready beyond the tested scope. See [`docs/releases/v0.1.0.md`](./docs/releases/v0.1.0.md).
