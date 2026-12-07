# Deployment readiness

This is an operator guide for deploying an application built on SkeletonStructure. It is not a hosting platform, a Kubernetes guide, or a provider-specific recipe. The foundation provides a composed backend process; the operator provides the environment, database, process supervision, TLS termination, secrets, and backups.

## Supported runtime baseline

- Node.js 22 or newer (CI uses Node 24).
- pnpm 10 for installing and building from source.
- PostgreSQL 16 for the application database.
- PostgreSQL 16 client tools only if you use the backup/restore utility; see [backup-recovery.md](./backup-recovery.md).

No deployment manifests are shipped. There is no Dockerfile, Compose file, Kubernetes manifest, Procfile, or provider configuration in the repository.

## Production configuration

Configuration is validated before the server starts. Invalid values fail startup with a configuration error; they are not silently defaulted.

Set at least:

```bash
NODE_ENV=production
APP_URL=https://api.example.com
DATABASE_URL=postgres://app_user:...@db.example:5432/app
DATABASE_SSL=true
COOKIE_SECURE=true
CORS_ORIGINS=https://app.example.com
```

Operator responsibilities:

- Use a least-privilege database role owned by the application, not a cluster superuser.
- Store `DATABASE_URL` and other secrets in your secret manager or environment injection system.
- Use an exact `CORS_ORIGINS` allowlist. Wildcards with credentials are rejected.
- Keep `COOKIE_SECURE=true` and `DATABASE_SSL=true` in production.
- Review the redaction settings and log sink for your environment.
- Terminate TLS at your proxy or load balancer, or configure the application to do so.

Configuration precedence, defaults, and every field are documented in [`../config/reference.md`](../config/reference.md).

## Build and start

From a fresh checkout:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
```

Build the application with its normal TypeScript project build. The root scripts use `tsc -b`; the composed root server starts with:

```bash
pnpm start
```

Applications with their own package scripts should use their documented build and start commands. The demo e-commerce app, for example, builds with:

```bash
pnpm --filter @skeletonstructure/demo-ecommerce build
```

For a production process, prefer a process supervisor that restarts on failure, forwards `SIGTERM`/`SIGINT`, captures stdout/stderr, and does not run migrations automatically. Do not run the application as a development watch process.

## Migrations are an explicit operator step

Run migrations before starting the new application version:

```bash
pnpm db:migrate
```

Equivalent CLI form:

```bash
pnpm skeleton db migrate
```

Application-local migrations may add their own command (for example `pnpm demo:ecommerce:migrate`). Migration order is application-defined and explicit. The application never migrates on startup.

If the application opts into migration readiness, `/health/ready` reports `MIGRATIONS_PENDING` until expected migration hashes are present. Readiness is a preflight signal, not a migration runner.

Known limitation: each migration folder runs in its own transaction under its own advisory-lock acquisition. A failure in a later folder leaves earlier folders committed, and concurrent operators can interleave between folders. Run one migration operator at a time, and use readiness across all folders. Cross-folder atomicity is not provided.

## Health and readiness

Start the process, then check:

```bash
curl -fsS http://127.0.0.1:3000/health/live
curl -fsS http://127.0.0.1:3000/health/ready
```

- `/health/live` checks process responsiveness only. It must not query PostgreSQL.
- `/health/ready` reports whether the process can serve traffic. It can include configuration, database, lifecycle, rate-limit store, audit, and opt-in migration checks.

Readiness responses contain short reason codes, not credentials, SQL, hosts, or stack traces. Common reasons include `DATABASE_UNAVAILABLE`, `DATABASE_NOT_INITIALIZED`, `MIGRATIONS_PENDING`, `RATE_LIMIT_STORE_UNAVAILABLE`, `AUDIT_STORE_UNAVAILABLE`, and lifecycle states.

Use liveness for restart decisions and readiness for traffic routing. A process can be live but not ready.

## Graceful shutdown

The shared runtime installs a shutdown coordinator when you use `startApplication()`. On `SIGTERM` or `SIGINT` it:

1. marks readiness as draining so new traffic can be removed;
2. closes the HTTP server and registered resources;
3. closes the database pool;
4. waits within a bounded timeout (default 10 seconds);
5. re-raises the original signal so the supervisor sees the exit.

Allow enough time for in-flight requests before the supervisor sends `SIGKILL`. If your application adds slow resources, tune the shutdown timeout and close hooks.

## Production checklist

- [ ] Node.js 22+ and PostgreSQL 16 are provisioned.
- [ ] `DATABASE_URL` is a least-privilege application role, not a superuser.
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, and `DATABASE_SSL=true` are set.
- [ ] `APP_URL` and exact `CORS_ORIGINS` match the real frontend origin.
- [ ] Secrets come from the environment or a secret manager, not committed files.
- [ ] `pnpm db:migrate` ran successfully for the deployed version.
- [ ] `/health/live` and `/health/ready` are wired to the process supervisor and load balancer.
- [ ] `SIGTERM` is forwarded and graceful shutdown is allowed to complete.
- [ ] Logs are collected from stdout/stderr with request IDs available.
- [ ] Backups, verification, and a restore drill are scheduled by the operator; see [backup-recovery.md](./backup-recovery.md).
- [ ] TLS termination, firewalling, database network access, and secret rotation are configured.
- [ ] An independent security review or owner sign-off is recorded for the deployment.

## Troubleshooting

| Symptom                                                | Check                                                                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Process exits before listening                         | Configuration validation error, missing `DATABASE_URL`, or composition failure. Read the startup log; it should not contain secrets. |
| `/health/ready` returns `DATABASE_UNAVAILABLE`         | Database reachability, credentials, TLS mode, and pool limits.                                                                       |
| `/health/ready` returns `MIGRATIONS_PENDING`           | Run the explicit migration command for every folder the application uses.                                                            |
| `/health/ready` returns `RATE_LIMIT_STORE_UNAVAILABLE` | The injected Redis-compatible store is unreachable. The limiter fails closed.                                                        |
| `/health/ready` returns `AUDIT_STORE_UNAVAILABLE`      | The audit table is missing or inaccessible. Verify migrations and grants.                                                            |
| Requests fail after deploy but health is green         | Check CORS origin, CSRF/cookie settings, proxy headers, and the request ID in response envelopes and logs.                           |
| Shutdown hangs                                         | Inspect close hooks and the configured shutdown timeout. Do not send `SIGKILL` before the drain window if you can avoid it.          |
| Backup utility rejects the server                      | Client and server PostgreSQL majors must match. See [backup-recovery.md](./backup-recovery.md).                                      |

## Foundation versus operator responsibilities

| Area          | Foundation provides                                                     | Operator provides                                                        |
| ------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Runtime       | Composed Fastify process, startup/shutdown helpers, config validation   | Process supervision, host/container, scaling, restarts                   |
| Database      | Shared pool, health check, explicit migration runner                    | PostgreSQL instance, role, network, TLS, storage, upgrades               |
| Migrations    | Reviewed SQL, ordering, fail-closed reconciliation, readiness preflight | Running migrations once, coordinating operators, backups before change   |
| HTTP edge     | Exact CORS, secure error envelopes, rate limits                         | TLS termination, DNS, load balancing, WAF, request size limits           |
| Observability | Structured logs, request IDs, health/readiness, audit events            | Log collection, retention, alerting, dashboards, incident response       |
| Recovery      | Backup/verify/restore utility and runbook                               | Schedule, storage, retention, restore drills, PITR if required elsewhere |
| Security      | Auth, sessions, CSRF, validation, redaction                             | Least privilege, secret rotation, patching, independent review           |

See [observability.md](./observability.md) and [production-readiness.md](./production-readiness.md) for the capability assessment.
