# Production readiness assessment

This is a factual assessment of the backend foundation, not a production-readiness claim. It classifies what exists, what is partial, what the operator owns, and what is not supported. It should be updated when the implementation changes.

Snapshot: **2026-12-10**. Released baseline: `v0.3.0`; compatibility baseline: `v0.1.0`. The M13 production-operations work and M14 engine-capability/payment additions described below are merged through PRs #17–#19, #24, and #26 and included in `v0.3.0`.

## Classification

| Area                                         | Status                             | Evidence and boundary                                                                                                                                                                                               |
| -------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration validation and secret handling | Implemented                        | Typed config, environment precedence, Zod validation, aggregated startup errors, redacted summaries, env-only secrets.                                                                                              |
| Shared PostgreSQL pool                       | Implemented                        | One core-owned pool and Drizzle instance; verified initialization; no module-owned pools.                                                                                                                           |
| Database health and readiness                | Implemented                        | `database.health()`, `/health/live`, `/health/ready`, safe reason codes, optional store/audit/lifecycle/migration checks.                                                                                           |
| Explicit migrations                          | Implemented                        | Reviewed SQL, explicit operator command, advisory locks per folder, hash reconciliation, fail-closed verification.                                                                                                  |
| Cross-folder migration atomicity             | Known limitation                   | Each folder is a separate transaction under a separate advisory lock. A later-folder failure leaves earlier folders committed; concurrent operators can interleave. All-or-nothing behavior is not claimed.         |
| Structured logging and redaction             | Implemented                        | Level/format/redaction config, event-name validation, child loggers, request-scoped logs, bounded transport isolation.                                                                                              |
| Request correlation                          | Implemented                        | `req_<uuid>` in `x-request-id` and response envelopes; request logs bind the same ID.                                                                                                                               |
| Safe error responses                         | Implemented                        | Fixed error codes/messages; no raw SQL, URLs, hosts, stack traces, or credentials in API/config/database errors.                                                                                                    |
| Graceful shutdown                            | Implemented                        | Drains readiness, closes HTTP/resources/database once, bounded timeout, re-raises the original signal.                                                                                                              |
| Audit events                                 | Implemented                        | Append-only `core_audit_events`, validated sink, transaction-bound identity events, readiness check, namespaced module actions.                                                                                     |
| Audit tamper evidence and retention          | Operator responsibility            | Append-only triggers protect against ordinary roles, not superusers/schema owners. Retention, export, and stronger tamper evidence are not provided.                                                                |
| Background jobs and worker                   | Implemented (v0.3.0)               | `@skeletonstructure/core/jobs` PostgreSQL queue, bounded leases, retries, idempotency, expired-lease recovery, optional in-process worker. At-least-once; handlers must be idempotent; no jobs HTTP surface.        |
| Email provider adapters                      | Implemented (v0.3.0)               | Canonical core port with console, test-only memory, and explicit HTTP relay adapters. No SMTP dependency, default remote provider, or provider-specific deliverability handling.                                    |
| Object storage engine                        | Implemented (v0.3.0)               | Memory/local adapters with key, metadata, content-type, and size validation; hash-only local paths and temporary-file publication. No shared upload/download route; applications own authorization and quotas.      |
| Notifications                                | Implemented (v0.3.0)               | Experimental principal-scoped module with list/read/read-all, dedupe, and cursor pagination. Creation is a trusted in-process service API, not a public route.                                                      |
| Payment intents and webhook verification     | Implemented (v0.3.0)               | Experimental module with owner-scoped idempotent intents, read/list/cancel, application-supplied provider port, and HMAC-SHA256 webhook verification. No provider SDK, card data, refunds, or shared webhook route. |
| Rate limiting                                | Implemented                        | Memory default, optional injected Redis-compatible store, fail-closed storage errors.                                                                                                                               |
| Per-account limits, MFA, OAuth, CAPTCHA      | Not supported                      | Not implemented.                                                                                                                                                                                                    |
| Backup and restore utility                   | Implemented                        | `packages/backup` CLI: custom-format `pg_dump`, SHA-256 manifest, `pg_restore --list`, explicit empty-target `pg_restore`, real PostgreSQL integration test. Operator utility only; not imported by the runtime.    |
| Tested PostgreSQL client/server combination  | Implemented for PostgreSQL 16 only | Integration test uses a real `postgres:16-alpine` server and its PostgreSQL 16 client tools. Matching majors are required; mismatches fail closed. No other combination is claimed.                                 |
| Backup scheduling, retention, cloud storage  | Not supported                      | Operator responsibility. No scheduler, cloud upload, retention automation, or encryption-at-rest management.                                                                                                        |
| Point-in-time recovery (PITR)                | Not supported                      | Logical dumps only. No WAL archiving, continuous archiving, or PITR claims.                                                                                                                                         |
| Restore safety                               | Implemented                        | Explicit `TARGET_DATABASE_URL`, source==target refusal, empty-target enforcement, no drop/recreate/overwrite, single-transaction restore, verification before restore.                                              |
| Deployment guidance                          | Implemented as documentation       | [deployment.md](./deployment.md) covers prerequisites, configuration, build/start, explicit migration, health, shutdown, checklist, and troubleshooting.                                                            |
| Deployment manifests and hosting platform    | Not provided                       | No Dockerfile, Compose, Kubernetes, Procfile, or provider configuration. Hosting remains an application/operator decision.                                                                                          |
| Observability guidance                       | Implemented as documentation       | [observability.md](./observability.md) documents existing signals, safe diagnostics, and gaps.                                                                                                                      |
| Metrics and distributed tracing              | Not supported                      | No metrics endpoint, tracing, OpenTelemetry dependency, dashboards, or alert rules. Application/infrastructure may add them.                                                                                        |
| Independent security review                  | Operator responsibility            | The repository does not establish a second maintainer or an independent review. Owner self-review is not equivalent to independent sign-off.                                                                        |
| Production readiness itself                  | Not claimed                        | Careful defaults and tested components reduce risk; they do not replace review, monitoring, patching, backups, restore drills, or incident response.                                                                |

## What is tested

- Unit, integration, contract, and regression layers, including real PostgreSQL Testcontainers flows.
- Explicit migration CLI smoke, fresh migration, no-op re-run, and a real `v0.1.0 → v0.2.0` upgrade regression.
- Real PostgreSQL backup, verification, and restore into a separate empty database, including data/foreign-key checks, a representative application operation, corrupt/missing/mismatched artifact rejection, failed-backup cleanup, non-empty-target refusal, source==target refusal, and client/server major mismatch rejection.
- Generated OpenAPI/SDK/demo artifact checks and the e-commerce demo build/E2E in the project gate.

Verification results for a specific change belong in its pull request and QA report. This document does not assert that every check passed in every environment.

## Remaining operational limitations

- Migrations are explicit and not atomic across folders.
- No PITR, WAL archiving, continuous replication, or backup scheduler.
- Backup artifacts are paired files, not a single atomically published unit; verification rejects an incomplete pair.
- Restore targets must be empty; ownership and privileges are intentionally omitted from dumps and must be granted after restore.
- No production deployment manifests or hosting abstraction.
- No metrics/tracing platform, bundled dashboards, or alert rules.
- No MFA, OAuth, CAPTCHA, per-account limits, provider-specific email integration, shared file upload/download routes, refunds/fulfillment/inventory release, provider SDKs, or multi-tenancy.
- M13 and M14 are included in `v0.3.0`. M14 adds jobs, generic email/storage adapters, notifications, and payment intents/webhook verification. Jobs are at-least-once, local storage is single-host, and payment webhook routes/raw-body capture, providers, reconciliation, and compliance remain application responsibilities. Neither milestone has an independent security review.
- Audit retention/export and tamper evidence beyond append-only triggers are operator responsibilities.
- No independent maintainer review is evidenced in the repository.

## Minimum production gate for an application

Before treating a deployment as production-ready, the application owner should at least:

1. Run the project verification gate for the exact revision being deployed.
2. Review configuration, secrets, TLS, and least-privilege database access.
3. Run migrations explicitly and verify readiness.
4. Wire liveness/readiness, log collection, and alerting.
5. Schedule, verify, and periodically restore-test backups.
6. Document rollback, incident response, and secret rotation.
7. Obtain an independent security review appropriate to the risk.
