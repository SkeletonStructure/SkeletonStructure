# ADR 0015 — Reusable engine capabilities

- Date: 2026-12-08
- Status: accepted
- Milestone: M14 — reusable engine capabilities

## Context

Applications built on the foundation repeatedly need the same infrastructure
below their domain modules: durable background work, outbound email, object
storage, and in-app notifications. Implementing these separately in each
application would duplicate security-sensitive behavior and make the foundation
less useful without changing any business contract.

Two existing constraints shape the decision. First, `@skeletonstructure/core`
must not import concrete modules, and business modules must not import each
other's internals. Second, the frozen `v0.1.0` public API, migration hashes, and
compatibility baseline must not be rewritten.

Audit logging already exists as a validated append-only core facility with a
closed built-in action list. New capabilities need to record their own actions
without weakening that validation or turning audit into a general query
surface.

## Decision

1. **Background jobs live in core** under `@skeletonstructure/core/jobs`. The
   subpath exports a PostgreSQL-backed `JobStore` and an optional in-process
   `BackgroundWorker`. Jobs are at-least-once, use bounded processing leases,
   support idempotency keys, exponential retry delays, terminal dead states,
   expired-lease recovery, and optional audit callbacks. Applications register
   handlers and own their lifecycle. `startApplication()` starts injected
   workers only after `listen()` and stops them before closing HTTP and the
   database. Handlers must be idempotent. No shared HTTP surface is added.
2. **Email is a core provider port** under `@skeletonstructure/core/email`.
   Core owns the canonical `EmailProvider` interface, a console adapter, a
   test-only in-memory adapter, and a generic HTTP relay adapter. The relay
   requires an explicit application-supplied URL, sends no provider-specific
   payload, and never logs bodies, links, or tokens. There is no SMTP
   dependency and no default remote provider. Auth keeps a compatibility
   re-export so existing imports continue to work. Password-reset email stays
   immediate and transactional; it must not enter a durable job queue.
3. **Object storage is an engine, not an HTTP feature**, under
   `@skeletonstructure/core/storage`. Core owns a small `ObjectStorage` port
   with memory and local-filesystem adapters, key and metadata validation,
   size limits, content type and ETag metadata, and health reporting. The local
   adapter derives hash-only file names, never maps a key directly to a path,
   writes through temporary files, and returns metadata separately from object
   bodies. Applications own upload/download routes and authorization; no shared
   `/v1/files` route is added.
4. **Notifications are a separate experimental module**, not core. The module
   owns its table and service, scopes every read/update to the authenticated
   principal, uses self permissions, supports dedupe keys and cursor
   pagination, and exposes only list/read/read-all HTTP routes. Creation stays
   an in-process service API for application workflows and other trusted
   services; there is no public create route. Responses wrap single
   notifications because a notification's own `data` field would otherwise be
   misread as paginated metadata.
5. **Audit action vocabulary is namespaced, not widened arbitrarily.** Core
   accepts the existing built-in actions plus module actions matching
   `^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){1,3}$` up to 120 characters. This lets
   jobs and future modules record their own actions through the existing
   validated sink. Audit remains append-only with no query/export HTTP or
   programmatic API, no hash chain, and no retention automation.
6. **Configuration is additive.** New `jobs.*`, `providers.email.*`,
   `providers.storage.*`, `modules.notifications.enabled`, and
   `modules.payments.*` fields have safe defaults. Email and storage default to
   non-network adapters. No existing default behavior changes.

## Alternatives considered

1. **Keep these capabilities app-local.** Rejected: every application would
   reimplement lease handling, retries, validation, and storage path safety,
   with predictable security mistakes and no shared tests.
2. **Put jobs, email, and storage in a new shared module package.** Rejected:
   they are infrastructure ports, not domain modules, and core subpaths keep
   the module graph free of concrete dependencies.
3. **Add SMTP or provider SDKs directly.** Rejected: it creates an unrequested
   dependency and a default network path. A generic relay keeps provider choice
   with the application.
4. **Provide shared file upload/download routes.** Rejected: authorization,
   content policy, quotas, and recipient semantics are application concerns.
5. **Allow arbitrary audit action strings.** Rejected: unbounded strings make
   audit consumers and retention policy unreliable. Namespaced actions preserve
   a stable, reviewable vocabulary.
6. **Queue password-reset email.** Rejected: reset delivery is part of the
   interactive auth transaction; a delayed or silently dropped reset is a
   correctness regression.

## Consequences

- Applications can adopt infrastructure without adding domain code to
  `packages/`, while remaining responsible for handlers, provider integration,
  upload routes, quotas, and operational monitoring.
- Jobs are at-least-once, not exactly-once. A handler may run again after a
  crash or lease expiry and must tolerate duplicate execution.
- The local storage adapter publishes data and metadata with two renames, so a
  crash can leave one file without the other or pair new body bytes with old
  metadata; reads fail closed as unreadable rather than returning partial or
  mismatched content. `get()` verifies body size and ETag before returning. It
  is a single-host adapter, not a distributed object store.
- The HTTP email relay accepts only an explicit endpoint and static headers;
  applications still own provider credentials, retries, bounce handling,
  deliverability, and compliance.
- Notifications are principal-scoped in-app records, not an email/SMS delivery
  system. Creation is trusted-service-only for now.
- Audit records become more numerous but not more queryable. Retention, export,
  and stronger tamper evidence remain future work.
- No SMTP dependency, provider SDK, shared upload route, or new public jobs
  route is introduced. Existing migrations and compatibility baselines are
  unchanged; new tables are additive.

## Verification

Unit tests cover job retry/terminal behavior, invalid enqueue inputs including
top-level non-JSON payloads, worker stop draining, email adapters and relay
validation, and storage key/metadata/size handling. A real PostgreSQL
integration test covers leases, retries, idempotency, expired-lease recovery,
and completion. Notifications have unit and PostgreSQL integration
tests for ownership, dedupe, pagination, and response shapes. Runtime startup
covers worker start/stop ordering. Audit tests cover accepted namespaced
actions and rejection of malformed or unknown actions. OpenAPI and SDK drift
checks cover the new notification routes.
