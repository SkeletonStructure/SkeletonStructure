# v0.1.0 security checklist

This checklist reviews the SkeletonStructure foundation against section 10 of the architecture blueprint. It is a review record, not a certification. SkeletonStructure must never be described as completely secure.

Release candidate reviewed: `a5fb7c3575cfafdfb454b6fc5df0db81efd5ce91` and later release-preparation commits up to the final docs-freeze commit.

## Review status

| Role               | Name         | Date       | Decision                          |
| ------------------ | ------------ | ---------- | --------------------------------- |
| Checklist preparer | Release work | 2026-11-24 | Prepared from repository evidence |
| Security reviewer  | @MrUranium1  | 2026-11-24 | Approved — first release          |

The repository owner supplied this sign-off directly. It is recorded as the v0.1.0 release decision. Because the reviewer is the owner rather than a separately identified second maintainer, the blueprint's independent-maintainer criterion is documented as an owner self-review limitation in the release notes rather than claimed as independently verified.

> The tables and sign-off below are the historical v0.1.0 review record. M11 and M12 are included in `v0.2.0` and summarized at the end; they do not retroactively change the `v0.1.0` release decision or claim an independent review.

## Threat model review

| Threat area                                  | Implemented control                                                                                                                                | Evidence                                                                                                                                          | Residual risk or limitation                                                                                                                                                                                                                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credential stuffing and brute force          | Argon2id hashing, 12-character minimum, constant-cost work for unknown emails, generic auth errors, stricter auth route limits                     | `packages/core/src/security/password.ts`, `packages/module-auth/src/service.ts`, `packages/module-auth/src/index.ts`, `docs/auth.md`              | No CAPTCHA, MFA, per-account limiter, or shared limiter; operators must monitor. Rate limits are per process.                                                                                                                                                                                                         |
| Session hijacking and fixation               | 32-byte opaque tokens, SHA-256 hashes at rest, httpOnly cookies, production `secure` validation, login rotation, server-side revocation            | `packages/core/src/security/tokens.ts`, `packages/module-auth/src/service.ts`, `docs/auth.md`                                                     | XSS in an application frontend can still act as the user.                                                                                                                                                                                                                                                             |
| CSRF on cookie mutations                     | CSRF token required for unsafe methods when a session cookie is present; token stored as a hash and rotated by `/auth/me`                          | `packages/core/src/api/server.ts`, `packages/module-auth/src/service.ts`, `docs/auth.md`                                                          | Bearer clients intentionally skip cookie CSRF; SDK tokens remain in memory only.                                                                                                                                                                                                                                      |
| Vertical and horizontal privilege escalation | Deny-by-default permission guard, startup route/permission validation, ownership checks in use cases                                               | `packages/core/src/api/auth.ts`, `packages/core/src/api/config.ts`, `packages/module-users/src/index.ts`, `packages/module-orders/src/service.ts` | Roles are only as correct as assignment data; every new owned resource needs explicit rules.                                                                                                                                                                                                                          |
| SQL injection and mass assignment            | Drizzle parameterized queries, JSON Schema rejection of unknown write fields, allowlisted DTOs, DB constraints                                     | Module services and schemas under `packages/module-*/src/`, `docs/api.md`, `docs/database.md`                                                     | Reviewed raw SQL escapes remain possible; contributors must keep using tagged parameters.                                                                                                                                                                                                                             |
| Client price tampering                       | Server-side `PriceResolverPort` is authoritative; order lines store immutable snapshots                                                            | `packages/module-orders/src/service.ts`, `docs/m8.md`                                                                                             | A deployment without a resolver is not storefront-grade checkout.                                                                                                                                                                                                                                                     |
| XSS                                          | API returns JSON; official examples use safe DOM APIs and never place tokens in browser storage                                                    | `docs/sdk.md`, `examples/`, `apps/demo-ecommerce/src/web/`                                                                                        | The foundation does not sanitize arbitrary HTML; there is no CMS.                                                                                                                                                                                                                                                     |
| CORS abuse                                   | Exact-origin allowlist, no wildcard with credentials, explicit `trustProxy`                                                                        | `packages/core/src/api/config.ts`, `packages/core/src/api/server.ts`, `docs/api.md`                                                               | A misconfigured allowlist can still trust a malicious origin.                                                                                                                                                                                                                                                         |
| Secret leakage                               | Env-only secrets, redacted config/health/startup output, gitignored `.env`, native GitHub secret scanning and push protection enabled              | `packages/core/src/config/`, `docs/config/reference.md`, `SECURITY.md`, repository security settings                                              | Non-provider pattern scanning is disabled; custom log calls and frontend code remain operator/developer responsibilities.                                                                                                                                                                                             |
| Password reset abuse                         | Hashed single-use tokens, 30-minute expiry, conditional update inside a transaction, revokes sessions, generic response, redacting console adapter | `packages/module-auth/src/service.ts`, `packages/module-auth/src/email.ts`, `docs/auth.md`                                                        | Console email is development-only; production needs a real adapter and delivery monitoring.                                                                                                                                                                                                                           |
| Dependency vulnerabilities                   | Lockfile, CI audit gate, Dependabot version and security updates, weekly update configuration                                                      | `.github/workflows/ci.yml`, `.github/dependabot.yml`, fresh `pnpm audit --audit-level=high`                                                       | The full dev/transitive audit currently reports 8 advisories (5 moderate, 2 high, 1 critical) through `testcontainers > archiver > archiver-utils > glob > foreground-child > cross-spawn`; `pnpm audit --prod` is clean. The CI `verify` audit gate is therefore red on `main` until that dev dependency is updated. |
| Error and log leakage                        | Fixed safe error messages, request IDs, no stack/SQL/config in responses, redaction defaults                                                       | `packages/core/src/api/errors.ts`, `packages/core/src/config/schema.ts`, `docs/api.md`                                                            | Fastify request logging is disabled; custom logging must follow the redaction rules.                                                                                                                                                                                                                                  |
| Migration accidents                          | Reviewed append-only SQL, advisory lock, explicit migration command, no auto-migrate on startup                                                    | `packages/core/src/database/`, `scripts/migrate-modules.mjs`, `docs/database.md`                                                                  | No destructive-migration tool or pending-migration readiness gate exists; human review remains required.                                                                                                                                                                                                              |
| Payments and webhooks                        | No payment module, no card data, no webhook surface                                                                                                | `docs/m9.md`, ADR 0007                                                                                                                            | Payment work is out of scope for v0.1.0; a future design must use provider-hosted checkout, signatures, and dedupe.                                                                                                                                                                                                   |
| File uploads                                 | No upload surface                                                                                                                                  | Repository layout and route tables                                                                                                                | Future uploads need strict limits, random names, private access, and review.                                                                                                                                                                                                                                          |

## Dependency audit (v0.1.0 record)

Fresh `pnpm audit --audit-level=high` result on 2026-11-24:

```text
3 vulnerabilities found
Severity: 3 moderate
```

`pnpm audit --json`: 0 info, 0 low, 3 moderate, 0 high, 0 critical.

Moderate findings, all transitive development/test dependencies:

1. `esbuild` `GHSA-67mh-4wv8-2f99` via `drizzle-kit > @esbuild-kit/esm-loader > @esbuild-kit/core-utils`. Development-server CORS/source exposure.
2. `glob` `GHSA-3g3m-2fjr-6pw4` via `testcontainers > archiver > archiver-utils`. Abort-signal cancellation bypass.
3. `minimatch` `GHSA-g3hv-75wg-m249` via the same Testcontainers chain. Glob-pattern amplification denial of service.

Release decision: these do not block v0.1.0 because no high or critical advisory exists and the affected packages are not runtime server dependencies. Track cleanup in a subsequent release.

## Dependency audit (2026-12-07)

Fresh `pnpm audit --audit-level=high` result on 2026-12-07:

```text
8 vulnerabilities found
Severity: 5 moderate | 2 high | 1 critical
```

All findings are in the existing transitive development/test chain `testcontainers > archiver > archiver-utils > glob > foreground-child > cross-spawn` (advisories `GHSA-m6qr-m48x-3xhh` and `GHSA-w3gc-668g-rf8f`). The same `cross-spawn@7.0.6` is present on the previous `main`; this work did not introduce it. `pnpm audit --prod --audit-level=high` reports no known vulnerabilities.

The M13 PR4 `verify` check failed at the `pnpm audit --audit-level=high` step for this reason; its other steps passed. Post-merge `CI` at `6d8e60e` also fails at that step. Updating the dev/transitive dependency or deliberately changing the audit policy is a separate task; do not describe the full audit gate as passing.

## Secret scanning

Repository settings verified on 2026-11-24:

- GitHub secret scanning: enabled.
- Secret scanning push protection: enabled.
- Dependabot security updates: enabled.
- GitHub non-provider pattern scanning: disabled.
- Secret scanning validity checks: disabled.

Native secret scanning satisfies the v0.1.0 secret-scan check. Enabling non-provider patterns and adding a dedicated CI secret scanner are post-release improvements, not v0.1.0 blockers.

## Authentication and authorization correctness

Reviewed against tests and implementation:

- Password hashing uses Argon2id with explicit parameters and rehash-on-login support.
- Session tokens are opaque, 32 random bytes, and stored only as SHA-256 hashes.
- Login rotates the presented session token; logout deletes it; reset confirmation revokes all sessions.
- CSRF is enforced for cookie-authenticated unsafe methods; bearer clients are intentionally exempt.
- Reset tokens are hashed, short-lived, single-use, and updated conditionally in a transaction.
- Permissions are registered before routes and validated at startup; the global guard denies by default.
- User ownership checks are in use cases, and orders use the `BuyerContextPort` with user-only buyer refs.
- Integration tests cover anonymous, owner, non-owner, role, disabled-module, CSRF replay, reset replay, and session rotation cases.

No serious code-level authentication or authorization defect was found in this review.

## Database and transaction safety

- One shared PostgreSQL pool; modules cannot create their own pools.
- `initializeDatabase()` verifies connectivity and fails closed.
- Migrations use reviewed SQL, an advisory lock, and explicit commands.
- Order creation runs in a transaction with idempotency constraints and immutable snapshots.
- Checkout clears the cart after order persistence and preserves a retry-safe result.

Fresh clone verification applied migrations twice: seven migrations on the first run, then a clean no-op. No destructive database change was made.

## Production configuration defaults

- `NODE_ENV=production` requires a secure session cookie.
- CORS allows only exact configured origins; wildcard-with-credentials is rejected.
- Secrets are env-only and absent from public config, health output, and generated artifacts.
- The sample config is development-oriented and must be replaced for deployment.
- Operators are responsible for TLS, least-privilege database roles, backups, dependency updates, and monitoring. Use the tested operator backup/verify/restore path in [`operations/backup-recovery.md`](../operations/backup-recovery.md) where it applies; it is not a substitute for independent recovery drills, retention, or PITR.

## M11 additions included in v0.2.0

These controls were merged through PR #7 and are included in `v0.2.0`, but they are not part of the historical `v0.1.0` review and have no new independent sign-off.

| Control                         | Implementation                                                                                                                                                  | Residual risk or owner action                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared rate-limit storage       | Core `RateLimitStoreProvider`; in-memory default; optional injected ioredis-compatible client; `skipOnError: false`; limiter registered before CSRF/auth hooks. | No Redis dependency or client is bundled. Applications must inject a provider and set `RATE_LIMIT_STORE=redis`; per-account limits, CAPTCHA, and MFA remain absent. |
| Persistent audit events         | `core_audit_events`, append-only triggers, validated core sink, transaction-bound auth/users events, and a named readiness check.                               | A schema owner can disable triggers. Retention and controlled deletion remain operator procedures; no hash chain or external WORM store is claimed.                 |
| Structured logging              | Core `logger` with level filtering, JSON/pretty formats, recursive redaction, event-name-only messages, child request bindings, and safe bounded fields.        | Applications that replace the logger must preserve redaction and event-name enforcement. Operators own shipping, retention, and access control for log output.      |
| Lifecycle and shutdown          | `starting → ready → draining → closed`, readiness during drain, one-shot close with a 10-second default timeout, original signal re-raise.                      | Slow dependencies can force `SIGKILL` at the timeout; tune the timeout and monitor shutdown logs.                                                                   |
| Security infrastructure failure | Rate-limit and audit failures fail closed; exceptions are mapped to safe `500`/`503` reason codes with no exception text.                                       | Availability of optional infrastructure now directly affects request availability; monitor readiness reasons and runbooks.                                          |

CodeQL findings #4 and #5 were marked `fixed` by GitHub at 2026-11-27T11:05:45Z after PR #7 merged. M11 registers the limiter before the relevant hooks, and the merged source was inspected directly; no alert was dismissed. Re-query GitHub before any future annotation; see [`github-governance.md`](./github-governance.md).

## M12 additions included in v0.2.0

M12 merged through PR #9 and is included in `v0.2.0`, but it is not part of the historical `v0.1.0` review. It does not add a new default security control or an independent sign-off. Its one security-relevant seam is an **opt-in** migration readiness check: applications that pass explicit Drizzle folders to `startApplication()` fail readiness with only `MIGRATIONS_PENDING` when a recorded hash is missing or the state cannot be read. It never auto-migrates, changes config, or exposes SQL, paths, or database errors.

The application remains responsible for listing every applied migration folder. The check proves recorded hash presence, not schema correctness, and custom migration runners must write `drizzle.__drizzle_migrations` to be recognized. See [ADR 0013](../architecture/adr/0013-application-runtime-and-migration-readiness.md).

## Reviewer sign-off

```text
Reviewed by: @MrUranium1
Date: 2026-11-24
Decision: Approved — first release
Exceptions or follow-ups: Owner self-review; a separate second-maintainer review is deferred to a later release.
```

The `v0.1.0` tag may be created now that this sign-off and the release checklist are complete, with the owner self-review limitation recorded in the release notes.
