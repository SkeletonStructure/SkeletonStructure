# Observability

SkeletonStructure provides safe operational signals out of the box: structured logs, request correlation, health and readiness endpoints, database health, audit events, lifecycle state, and graceful shutdown. It does not require an external monitoring stack, and it does not ship metrics or distributed tracing.

## What already exists

### Structured logs

`createLogger()` in `@skeletonstructure/core/logging` provides:

- levels (`trace`, `debug`, `info`, `warn`, `error`);
- JSON or pretty output;
- configured redaction paths;
- bound fields and child loggers;
- event-name validation, so arbitrary text (which could contain secrets) is replaced with `log.invalid_message`;
- transport-failure isolation.

The runtime creates the logger from application configuration. The API binds `requestId` to request-scoped logs and records request completion and failure events with method, route, status, duration, and a safe error code. It does not log request bodies, headers, cookies, raw URLs, SQL, or credentials.

### Request IDs

Every request receives `req_<uuid>`. The ID is returned in the `x-request-id` response header and in the `meta.requestId` or `error.requestId` envelope. Use it to correlate a user report with logs and audit rows.

### Errors and redaction

API errors use fixed safe messages and codes. Configuration startup errors are aggregated and redacted. Database, rate-limit, and audit failures are mapped to short reason codes; raw exception text, connection strings, hosts, and SQL are not exposed.

### Health and readiness

- `GET /health/live` checks only process responsiveness. It must not query PostgreSQL.
- `GET /health/ready` reports whether the process can serve traffic. It includes configuration, database, lifecycle, rate-limit store, audit, and opt-in migration checks.

Readiness is separate from liveness. Use liveness for restart decisions and readiness for traffic routing. Readiness reason codes are intentionally safe and stable.

### Database and audit diagnostics

- `database.health()` runs a safe `SELECT 1` and returns `ok` or a short reason.
- The audit sink readiness check verifies that `core_audit_events` is accessible.
- Audit events are written for auth, authorization, CSRF, rate-limit, and role-assignment outcomes. Identity-changing events share the domain transaction.
- Audit rows are append-only against ordinary roles; retention and stronger tamper evidence remain operator responsibilities.

### Startup and shutdown visibility

The shared runtime logs startup and shutdown lifecycle transitions. Readiness flips to draining before resources close. Shutdown is one-shot, bounded by a timeout, and re-raises the original signal.

## Safe diagnostic workflow

1. Start with the response `requestId` and HTTP status.
2. Check `/health/ready` and its reason code.
3. Search logs for the same `requestId`; logs contain event names and safe fields, not payloads.
4. Check database health and, if relevant, the audit table.
5. Reproduce with a non-sensitive test account and no production data.
6. Never enable raw body, header, cookie, or SQL logging to diagnose an issue. Do not paste connection URLs or tokens into tickets.

## What is never logged

- Passwords, session tokens, CSRF tokens, reset tokens, or bearer headers.
- Request or response bodies.
- Cookies or arbitrary headers.
- Raw URLs or query strings that may contain secrets.
- SQL text, database connection strings, hosts, or credentials.
- Raw exception text from database or child-process failures.

If you add application logging, keep the same discipline: stable event names and bounded, non-sensitive fields.

## Extension points

- Supply a custom log sink to the logger factory for your log pipeline.
- Supply a custom audit sink through the database/audit integration.
- Add application readiness checks through the injected check seam; core reserves `config`, `database`, `rateLimitStore`, `audit`, and `lifecycle`.
- Use the request-scoped logger rather than `console` in request paths.

Metrics and distributed tracing are not provided. They are not required to operate the foundation. If an application needs them, add them at the application or infrastructure layer without coupling the foundation to a monitoring vendor.

## Known observability gaps

- No metrics endpoint, histogram, or scrape configuration.
- No distributed tracing, span propagation, or OpenTelemetry dependency.
- No bundled log shipper, retention policy, dashboard, or alert rules.
- No per-route latency or error dashboard.
- Health reasons are safe and short by design; they do not include full diagnostics.
- Audit retention, export, and tamper evidence beyond append-only triggers are operator responsibilities.

These gaps are operational responsibilities, not hidden features. See [production-readiness.md](./production-readiness.md) for the full capability classification.
