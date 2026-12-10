# Security

Security guarantees are part of the foundation's identity. Never weaken authentication, authorization, validation, isolation, CSRF, session handling, or error hygiene to simplify an implementation.

## Reporting and release posture

- Vulnerabilities follow `SECURITY.md` private reporting; do not open public issues/PRs with exploit details.
- `v0.1.0` is the first usable release, not a claim of complete security or production readiness beyond tested scope.
- Owner security sign-off is self-review; independent second-maintainer review remains open.

## Authentication

- Passwords use Argon2id (`m=19456`, `t=2`, `p=1`, 32-byte output) via core security primitives; malformed hashes fail closed and rehash when policy changes.
- Login returns a generic `401 Invalid email or password.` and performs one Argon2id verification for known/unknown emails with a fixed dummy hash.
- Sessions are 32-byte opaque tokens; only SHA-256 hashes are stored in `auth_sessions`; comparisons use constant-time hashed `timingSafeEqual`.
- Login rotates the presented session token in a transaction; reset confirmation revokes all sessions; logout revokes the current session.
- Cookie `skel_session` is httpOnly with configured `sameSite`/`secure`; cookies are never returned in bodies. Production requires secure cookies.
- Presentation order is bearer token first, then cookie.
- `pnpm auth:cleanup` removes expired sessions and used/expired reset tokens.

## Authorization

- Core installs a root deny-by-default permission guard: no principal → `401`, missing permission → `403`.
- Startup validation rejects unknown route permissions, duplicate routes/handlers, missing/undeclared handlers, `/v1` prefixes in declarations, wildcard CORS with credentials, invalid rate limits, and reserved readiness IDs.
- Ownership is checked in use cases (`users`, `orders`, demo cart) and is distinct from role permissions.
- Orders resolve buyers only through `buyer-context@1`; guest buyer refs are rejected in v0.1.0; non-owner reads require `orders:read:any`.
- Demo cart buyer comes from authenticated context, never from route/body input.

## CSRF

- CSRF verification runs on `POST`, `PUT`, `PATCH`, `DELETE` when a guard is supplied.
- CSRF is required for session-cookie requests; bearer clients are intentionally exempt.
- Tokens are SHA-256 hashed at rest and compared in constant time.
- `GET /auth/me` rotates the CSRF token and invalidates prior tokens; the SDK updates its in-memory token after `getCurrentUser()`.
- Regression tests pin replay rejection after rotation.

## Password reset

- Reset tokens are hashed, single-use, and expire after 30 minutes.
- Requesting a reset deletes previous unused tokens in a transaction and returns a generic response regardless of account existence.
- Confirmation conditionally marks the token used, updates the password, revokes sessions, and creates a new session in one transaction.
- Console email adapter logs only recipient, template ID, and status — never bodies, links, or tokens. A real adapter is future work.

## Rate limiting

- Global `fastify/rate-limit`: enabled by default, 100 requests / 60s, `429 RATE_LIMITED`.
- The M11 core `RateLimitStoreProvider` defaults to an in-process map. `security.rateLimit.store = 'redis'` requires an application-injected ioredis-compatible client via `createRedisRateLimitStore()`; the foundation adds no Redis dependency and never creates a client.
- The limiter is registered after request correlation but before CSRF and permission hooks. `skipOnError: false` makes storage errors fail closed as `500 INTERNAL`; breaches return `429 RATE_LIMITED` and may create `security.rate_limit` audit failures.
- Auth routes (register, login, reset request/confirm) use stricter 10 / 60s limits; health probes are exempt.
- Per-account limits, CAPTCHA, and MFA remain absent. CodeQL `js/missing-rate-limiting` findings #4/#5 were marked `fixed` after PR #7 with no dismissal; re-query GitHub before any future annotation.

## Reusable engine capabilities and payments

- **Jobs:** `core_jobs` accepts bounded JSON payloads, validated queue/type names, attempt limits, and safe idempotency keys. Claims use bounded leases and `SKIP LOCKED`; completion and failure require the current lease token. Handler payloads are re-validated with Zod, missing handlers and invalid payloads fail terminally, and handler error text is sanitized before storage. There is no jobs HTTP surface. Jobs are at-least-once, so handlers must not assume exactly-once execution.
- **Email:** the canonical provider port has console, test-only memory, and explicit HTTP relay adapters. The relay accepts only an absolute `http(s)` URL without embedded credentials, validates static header names/values, applies a bounded timeout, and never logs bodies, links, tokens, or response text. There is no SMTP dependency or default remote endpoint. Auth compatibility re-exports preserve existing behavior.
- **Storage:** object keys, content types, metadata keys/values, and maximum sizes are validated. Local adapter file names are SHA-256 hashes of keys, so keys never become filesystem paths; files are written with mode `0600` and published through temporary files. No shared upload/download route is added; applications must enforce authorization, content policy, and quotas on their own surfaces.
- **Notifications:** every read/update is scoped to the authenticated principal with `notifications:read:self` or `notifications:update:self`; single reads return `404` for non-owned ids. Creation is a trusted-service API, not a public route. Dedupe keys and title/body/data bounds are validated.
- **Payments:** intents are owner-scoped; non-owners receive `404`. Creation validates provider, reference, positive integer minor-unit amount, ISO 4217 currency, metadata, and idempotency key, and rejects idempotency-key reuse with a different request hash. No card data, provider SDK, or order status is stored. `handleWebhook()` requires an application-supplied HMAC-SHA256 secret, verifies `${timestamp}.${rawBody}` in constant time, enforces a default 300-second timestamp window, deduplicates provider event ids, sanitizes failure text, and refuses to overwrite terminal states. Applications own the public webhook route and raw-body capture; the foundation adds no raw-body parser.
- **Audit actions:** built-in actions still validate; namespaced module actions must match a bounded lowercase dotted pattern and length limit. This is vocabulary extensibility only, not a new query/export or tamper-evidence mechanism.

## Audit and operational failure behavior

- M11, included in `v0.2.0`, adds `core_audit_events`, a core-owned append-only table with outcome constraints and database triggers against `UPDATE`/`DELETE`. M14, included in `v0.3.0`, extends the accepted vocabulary with bounded namespaced module actions without adding query/export or retention automation.
- `createDatabaseAuditSink()` validates action/outcome, request ID format, identifiers, and bounded primitive metadata. Identity-changing auth/users events use the domain transaction executor, so the event and state change commit or roll back together.
- Failed audit writes propagate before protected responses are returned. Readiness probes the audit table and reports `AUDIT_STORE_UNAVAILABLE` rather than relying only on `SELECT 1`.
- Rate-limit store and audit exceptions are normalized to safe reason codes; no exception text, credential, URL, or host detail is exposed.
- Structured logs use configured levels/formats/redaction, event-name-only messages, and bind `requestId` to request logs. Log transport failures are isolated from request handling.
- Lifecycle transitions are monotonic; readiness is drained before close. Shutdown is one-shot, bounded by a default 10-second timeout, and re-raises the original signal.

## Validation and parsing

- Config uses Zod with aggregated startup errors and secret redaction.
- Fastify JSON schemas set `additionalProperties: false`; users PATCH allows one property; auth schemas bound email/password/token lengths.
- Orders validate 1–100 items, integer quantities, idempotency-key format, and reject client amounts when a resolver exists.
- Linear parsing fixes cover email validation (preserving v0.1.0 acceptance), bearer headers, and SDK base URL normalization. Keep these regressions passing.
- API errors use fixed safe messages, request IDs, and no stack/SQL/config leakage. SDK errors sanitize unknown text.

## Database safety

- One shared pool; modules must not create pools.
- Drizzle parameterized queries; no destructive DDL in committed migrations.
- Migrations use advisory locks and explicit operator invocation; never auto-migrate in production startup.
- v0.1.0 migration hashes are pinned; append new migrations only.
- Keep ownership, uniqueness, non-negative stock/price, buyer-kind, status, and idempotency constraints intact.

## Backup and restore safety

- The operator-only backup utility never accepts connection URLs as command-line arguments; it reads `DATABASE_URL` and `TARGET_DATABASE_URL` from the environment and passes `PG*` variables to child processes without a shell.
- Child environments are minimal, output capture is bounded, and raw command output is not thrown or logged. Connection URLs, passwords, hosts, and database names are redacted from captured text.
- Backup archives are written to temporary files, verified with `pg_restore --list` and SHA-256, and only then published with atomic renames. Existing artifacts are never overwritten. Failed or interrupted runs remove temporary files and remove a partially published pair.
- TLS is not silently downgraded: an explicit URL `sslmode` is preserved, `DATABASE_SSL=true` maps to `verify-full`, and `DATABASE_SSL=false` maps to `disable`.
- Restore requires an explicit empty target, refuses source==target, refuses non-empty targets, and does not drop, recreate, or overwrite objects. Ownership and privileges are omitted from dumps by design.
- Client and server PostgreSQL majors must match; mismatches fail closed. Only PostgreSQL 16 with PostgreSQL 16 client tools is tested.
- A checksum or archive listing is not proof of recoverability. Only a real restore drill is.

## Secrets and configuration

- Secrets come from env via `env(...)`; never commit `.env` or literal `database.url`.
- Production requires secure cookies, JSON logs, CSRF enabled, exact CORS origins, and protected redaction defaults.
- Least-privilege DB role, TLS/secret management, backup scheduling/retention/storage, restore drills, and updates are operator responsibilities.
- Native secret scanning and push protection were recorded as enabled during the v0.1.0 review; current toggle values are not verifiable with the available API. There is no dedicated CI secret scanner.

## Known gaps to preserve honestly

No MFA/OAuth/CAPTCHA, no per-account limiter, no provider-specific email integration or deliverability handling, no shared file upload/download routes, no refunds/fulfillment/inventory release, no multi-tenancy, and no production deployment manifests. M13, included in `v0.3.0`, adds an operator-only backup/restore CLI with env-only credentials and fail-closed target/version checks; backup is logical-only with no scheduling, cloud storage, retention automation, encryption-at-rest management, WAL archiving, or PITR. M14, also included in `v0.3.0`, adds jobs, generic email/storage adapters, in-app notifications, and generic payment intents/cancellation/webhook verification; it does not add a provider SDK, card handling, a public webhook route, or an order-status mutation. M11, included in `v0.2.0`, adds persistent audit logging and a shared-limiter seam; Redis still requires an injected client. Do not describe the historical `v0.1.0` tag as having these controls.
