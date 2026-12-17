# Known limitations and gotchas

Use this as a checklist before claiming a capability or starting work.

## Product and release scope

- `v0.3.0` is the current usable release, **not** production-ready beyond tested scope; `v0.2.0` is the previous release and `v0.1.0` remains the frozen compatibility baseline.
- M9b restaurant demo is deferred, not implemented or started.
- M14 engine capabilities (jobs, email, storage, notifications, generic payment intents) are merged through PR #26 and included in `v0.3.0`; `v0.3.0` still has no independent security review.
- Guest checkout, refunds, fulfillment, inventory release, MFA, OAuth, CAPTCHA, per-account limits, provider-specific email integration, shared file upload/download routes, multi-tenancy, and extra database engines remain absent.
- M11, included in `v0.2.0`, adds persistent audit events and shared rate-limit storage; the historical `v0.1.0` tag does not. Shared Redis requires an application-injected client; no Redis dependency or default service is bundled. The memory limiter caps keys at 5,000 with LRU eviction and reclaims keys on reuse or close, not by periodic sweep; it remains a single-process default.
- CSRF and rate-limit audit failures precede authentication and normally have no `actorId`; the request ID is the reliable correlation key.
- No npm publication; all packages/apps are private.
- M13 PR1–PR4 are merged on `main` (including PR #24 backup/recovery and production-operations documentation) and included in `v0.3.0`.
- No production deployment manifests or documented fork-upgrade procedure. Deployment guidance exists; manifests, hosting, Kubernetes, and provider integration do not.
- No metrics endpoint, distributed tracing, bundled dashboards, log shipper, or alert rules.
- Backups are logical dumps only. No scheduling, cloud storage, retention automation, encryption-at-rest management, WAL archiving, continuous replication, or point-in-time recovery (PITR).
- Only PostgreSQL 16 server with PostgreSQL 16 client tools is tested for backup/restore. Matching majors are required and enforced; other combinations are not claimed.
- Backup and manifest publication uses two renames. It is not atomic across both files; an interruption can leave one file without the other, and verification rejects that state.
- Restore requires an explicit empty database, refuses source==target, and does not drop, recreate, or overwrite objects. Ownership/privileges are omitted from dumps and must be granted after restore.
- Reserved inventory remains reserved after order confirmation because cancellation/release is not implemented.
- Jobs are at-least-once. A handler can run again after a crash or lease expiry; handlers must be idempotent. The worker is in-process and optional; there is no scheduling UI, admin API, or distributed worker coordinator.
- Local object storage is single-host and publishes data and metadata with two separate renames. A crash can leave one file without the other or pair new body bytes with old metadata; reads fail closed, and `get()` rejects a body whose size or ETag disagrees with metadata. Applications own upload/download routes, authorization, quotas, and content policy.
- Notification creation is a trusted in-process service API, not a public HTTP route. The single-notification read response is wrapped as `{ notification }` because the notification's own `data` field collides with cursor-page detection.
- The email HTTP relay is generic: applications supply the endpoint, headers/credentials, retries, bounce handling, and deliverability. Password-reset email remains immediate and must not be queued.
- Payment intents are owner-scoped and provider-agnostic. There is no refund, order-status mutation, fulfillment, inventory release, provider SDK, or shared webhook route. Applications must capture the exact raw body, own the public webhook endpoint, supply the HMAC secret, and reconcile provider/database failures; cancellation and provider calls are not one distributed transaction.
- Late payment webhooks cannot regress terminal states (`succeeded`, `canceled`, `failed`), but a webhook with an unknown provider reference is recorded and returned as `ignored`; it is not retried as a queue item.
- Audit actions may now be namespaced module actions, but audit still has no query/export API, retention automation, or hash-chain tamper evidence.

## Historical/documentation drift

- The blueprint says no backend code has been written; that was true before `16bf2c8` and is stale now.
- ADR 0002 says OpenAPI only contains `/v1/config/public`; the current artifact has 28 operations across 20 paths.
- ADR 0004 says the SDK has three namespaces; current SDK has seven.
- QA and governance docs now distinguish local verification, PR #7 CI results, post-merge runs, and GitHub alert state; re-query GitHub before relying on external facts.
- `CONTRIBUTING.md` and some milestone docs still mention `pnpm test` as the main gate; use `docs/quality-assurance.md` and the PR template.
- README's `test:migration-smoke` table entry is self-referential; `package.json` has the real command.
- `templates/basic-app` is a minimal starter, not a deployment manifest; it composes shared M8 modules and adds no application-local domain module.
- Public OpenAPI operations have blank/missing `operationId` and `tags`; SDK names come from path/method generation.
- The shared SDK sanitizes error messages; the demo-local client passes messages through. Do not generalize demo behavior.

## Repository/remote state

- GitHub `main` was re-verified on 2026-12-10 as `0c316061e469e66f8c49631690df4e504a44971c` (the PR #26 merge, including M13 PR1–PR4). Local tracking refs can still lag. Always verify; do not reset based on an unverified ref.
- `v0.1.0` points to `9d665ff`; `v0.2.0` and `v0.3.0` are annotated tags on their merged release commits and include post-`v0.1.0` hardening.
- GitHub canonical repo is `SkeletonStructure/SkeletonStructure`; old remote URL redirects.
- `Skeleton-0.1.0.zip` provenance/checksum is not documented in repository docs.
- Commit author display names vary; git metadata uses the same owner email. No distinct second maintainer is evidenced.

## GitHub process gaps

- Current `protect-main` ruleset enforces deletion/non-fast-forward and PR-only changes, but has zero required status checks and zero required approvals; CODEOWNERS review is disabled in that ruleset.
- CODEOWNERS is `* @MrUranium1`; a second write maintainer is not verified. Security sign-off is owner self-review.
- All five CodeQL alerts are now `fixed`; #4/#5 were closed by GitHub after PR #7 with no dismissal. Re-query before any future annotation.
- No dedicated CI secret scanner. Native secret scanning/push protection were recorded as enabled during v0.1.0, but current toggle values are not verifiable with the available API.
- The previously observed dev/transitive advisories (`esbuild` via `drizzle-kit`; `testcontainers`/`cross-spawn` descendants) were cleared on 2026-12-10 by root `pnpm.overrides` (`@esbuild-kit/core-utils>esbuild`, `archiver-utils>glob`). Both full and production audits report clean; re-run after dependency changes and report actual output. Overrides are load-bearing: removing them reintroduces the advisories unless the upstream packages update.
- Alert evidence is recorded in `docs/quality-assurance.md` and `docs/security/github-governance.md`; re-query GitHub before relying on it.

## Architecture/implementation gotchas

- All modules are disabled by default; enabling a feature requires config and composition awareness. Do not assume an optional module is active.
- There is no plugin/disk discovery. Adding a module means explicit composition, migrations, permissions, tests, and docs.
- Core must not import concrete modules; modules must not import each other's internals.
- Ports are declared strings with versions; ambiguity fails before listen. Do not silently pick a provider.
- Demo cart is app-local and uses public APIs only; do not move it into shared packages without approval.
- Buyer context is user-only in v0.1.0; guest refs are typed but rejected.
- Client-supplied amounts are rejected when a price resolver exists; prices are server-authoritative.
- Migrations are explicit operator actions; no auto-migration on startup. Old migrations are hash-pinned and must not be rewritten.
- `database.migrate()` reconciles the expected journal hashes after Drizzle runs, applying migrations that its latest-timestamp check skipped, and fails closed with `DATABASE_MIGRATION_FAILED` if expected hashes remain unapplied. Each folder is still a separate transaction under a separate advisory-lock acquisition, so cross-folder all-or-nothing behavior and interleaving concurrent operators are not guaranteed.
- Migration readiness is opt-in: applications must list every applied folder. It verifies Drizzle hash presence, not schema semantics, and cannot recognize custom runners that do not write `drizzle.__drizzle_migrations`.
- `/health/live` and `/health/ready` are internal and excluded from public OpenAPI. In M11, readiness can also fail on lifecycle, rate-limit store, and audit checks.
- Audit rows are append-only only against ordinary database roles; a superuser/schema owner can disable triggers, and the foundation does not provide hash-chain tamper evidence or retention automation.
- Graceful shutdown drains readiness before closing resources and ends hung cleanup with `SIGKILL` after a bounded timeout; tune the timeout for slow dependencies.
- SDK has no runtime dependencies and no browser storage; contract tests enforce this.
- Playwright uses ports `3000`/`5173` and `reuseExistingServer: false`; E2E can fail if those are occupied. Do not kill unrelated processes.

## Ecosystem assumptions

- No Orgo implementation or reference was found. Ask for its location if the user expects one.
- Bookstore is a local integration example, not an upstream-documented application; its app code is uncommitted and version-skewed from remote `main`.
- Independent frontend/backend deployment is demonstrated locally, but production deployment configuration is absent.
- The documentation site is separate; backend work should not rewrite it.

## Unresolved historical questions

- Why the independent-maintainer M10 criterion was waived beyond owner self-review.
- Why M9b was deferred despite the blueprint's MVP definition of done.
- Who the intended second maintainer is.
- Concrete upgrade procedure for dependent forks.
- Future design decisions for payments, real email, cancellation/refunds, and inventory release.
