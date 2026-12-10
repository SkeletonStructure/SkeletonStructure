# Database infrastructure

SkeletonStructure uses one PostgreSQL database and one shared connection pool. The core package owns that pool and the Drizzle instance; modules and application code receive the shared `Database` interface and must not create their own pools.

PostgreSQL is the only supported database in v0.1. This is a deliberate narrow port, not a promise of database portability.

## Configuration

Database settings come from the M2 configuration system:

```ts
import { defineConfig, env, envBool, envInt } from '@skeletonstructure/core/config';

export default defineConfig({
  database: {
    url: env('DATABASE_URL'),
    ssl: envBool('DATABASE_SSL', false),
    pool: {
      max: envInt('DB_POOL_MAX', 10),
      idleTimeoutMs: envInt('DB_POOL_IDLE_TIMEOUT_MS', 300_000),
      connectTimeoutMs: envInt('DB_POOL_CONNECT_TIMEOUT_MS', 10_000),
    },
  },
});
```

`DATABASE_URL` is a required secret and can only be supplied through the environment. Pool defaults are a maximum of 10 connections, a five-minute idle timeout, and a ten-second connect timeout. When `DATABASE_SSL=true`, TLS is enabled with certificate verification.

See [`config/reference.md`](./config/reference.md) for the complete field list.

## Startup and shutdown

Initialize the database once during application startup:

```ts
import { loadConfig } from '@skeletonstructure/core/config';
import { closeDatabase, initializeDatabase } from '@skeletonstructure/core/database';

const config = await loadConfig();
await initializeDatabase(config.database);

try {
  // Start the HTTP server and application work here.
} finally {
  await closeDatabase();
}
```

`initializeDatabase()` verifies connectivity with `SELECT 1` before it resolves. If the database is unreachable, it throws `DatabaseError` with code `DATABASE_INITIALIZATION_FAILED`, closes the partially created pool, and startup should fail. Error messages never include the connection URL, password, host, or SQL details.

Duplicate calls to `initializeDatabase()` fail with `DATABASE_ALREADY_INITIALIZED`. `closeDatabase()` is idempotent and should be called from the application shutdown path.

## Using the shared database from modules

Modules should obtain the already initialized database:

```ts
import { sql } from 'drizzle-orm';
import { getDatabase } from '@skeletonstructure/core/database';

export async function pingDatabase() {
  const { db } = getDatabase();
  return db.execute(sql`select 1 as ok`);
}
```

For a use-case transaction:

```ts
import { sql } from 'drizzle-orm';
import { getDatabase } from '@skeletonstructure/core/database';

export async function runUseCase() {
  const database = getDatabase();

  return database.transaction(async (tx) => {
    // Use tx for every query in this unit of work.
    return tx.execute(sql`select 1 as ok`);
  });
}
```

`getDatabase()` throws `DATABASE_NOT_INITIALIZED` if startup skipped initialization. Do not import `pg` in modules, construct `Pool` instances, or expose the raw pool. The public `Database` interface intentionally does not expose credentials or pool internals.

Prefer Drizzle query builders. Raw SQL is allowed only through Drizzle tagged templates with parameters and must never be built by string concatenation.

## Health checks

`database.health()` is a database readiness check:

```ts
import { checkDatabaseHealth } from '@skeletonstructure/core/database';

const result = await checkDatabaseHealth();
// { status: 'ok' }
// { status: 'error', reason: 'DATABASE_UNAVAILABLE' }
// { status: 'error', reason: 'DATABASE_NOT_INITIALIZED' }
```

This is intentionally separate from application liveness. Process liveness means the event loop is responsive and must not query PostgreSQL. Readiness may include database availability, migration state, the lifecycle state, rate-limit storage, and the audit table. Health output contains only a status and short reason code; it never contains credentials, hostnames, connection strings, or SQL errors.

HTTP health endpoints are provided by the M5 API adapter; see [`api.md`](./api.md#health-endpoints).

## Audit events

M11 adds one core-owned table, `core_audit_events`, for append-only security events. `createDatabaseAuditSink(database)` validates the action/outcome vocabulary and all identifiers and metadata before inserting through the shared `Database` port. Passing a transaction executor records the audit row atomically with the domain change; a failed record propagates instead of silently dropping the event. The sink's health check queries the table, so a missing or inaccessible table produces `AUDIT_STORE_UNAVAILABLE` in readiness.

PostgreSQL triggers reject `UPDATE` and `DELETE` on the table. This protects against ordinary application roles, not against a superuser or schema owner; retention and deletion require a controlled operator procedure. See [ADR 0009](./architecture/adr/0009-persistent-audit-logging.md) and [ADR 0010](./architecture/adr/0010-audit-integrity.md).

## Migrations

Core migration SQL lives in `packages/core/migrations/`. The committed `0000_core_baseline` migration is intentionally empty and remains byte-for-byte pinned as the v0.1.0 baseline. v0.2.0 appends `0001_supreme_blazing_skull.sql` before the users/auth migrations; it creates `core_audit_events`, its indexes, outcome constraint, and append-only triggers. v0.3.0 appends `0002_public_whiplash.sql` for the `core_jobs` table. M6 modules own their SQL in `packages/module-users/migrations/` and `packages/module-auth/migrations/`; M8 modules own `catalog_items`, `commerce_products`, `inventory_items`, and the three `orders_*` tables; M14 adds `notifications_notifications` plus the `payments_payment_intents` and `payments_webhook_events` tables in their respective package folders. All v0.3.0 additions are additive.

Generate a reviewed SQL migration:

```bash
pnpm db:generate --custom --name=add_example_table
pnpm db:generate:users --custom --name=add_users_field
pnpm db:generate:auth --custom --name=add_auth_index
pnpm db:generate:catalog --custom --name=add_catalog_index
pnpm db:generate:products --custom --name=add_product_field
pnpm db:generate:inventory --custom --name=add_inventory_index
pnpm db:generate:orders --custom --name=add_order_index
pnpm db:generate:notifications --custom --name=add_notification_index
pnpm db:generate:payments --custom --name=add_payment_index
```

Apply migrations explicitly:

```bash
pnpm db:migrate
# equivalent CLI form:
pnpm skeleton db migrate
```

`pnpm db:migrate` loads the same validated configuration as the application, initializes the shared database, applies core/users/auth, catalog, products, inventory, orders, notifications, then payments migrations in dependency order, and closes the pool. `runM8Migrations(database)` from `@skeletonstructure/app-composition` is the programmatic equivalent; `runApplicationMigrations()` now supplies the shared config/database/close sequence for CLI scripts, and `runAuthUsersMigrations(database)` covers only the M6 subset. Production must not auto-migrate on startup; migration remains an explicit operator action.

The M9a demonstration adds one app-local migration under `apps/demo-ecommerce/modules/cart/migrations/`. `pnpm demo:ecommerce:migrate` applies the shared M1–M8 migrations first, then `demo_ecommerce_carts` and `demo_ecommerce_cart_items`. The cart-item foreign key to shared `catalog_items` is written manually in the reviewed SQL so Drizzle Kit does not redeclare a table owned by `module-catalog`. Shared migration artifacts are unchanged.

The runner obtains a dedicated client from the shared pool, takes a PostgreSQL advisory lock, applies migrations on that same client, then releases the lock and client. Concurrent migration processes cannot race within one folder. Drizzle's internal `drizzle.__drizzle_migrations` table is created by the baseline workflow. Later migrations add only additive tables (`core_audit_events`, `core_jobs`, notifications, and payments); no pinned `v0.1.0` migration is rewritten.

Drizzle keeps one shared history and compares a migration's journal timestamp only with the single latest applied row. To keep real upgrade paths safe, `database.migrate()` reconciles the journal with the recorded SHA-256 hashes after Drizzle runs: any expected migration that was skipped because a later migration was already applied is applied in journal order and recorded with a newer timestamp. This is what makes a `v0.1.0` database upgrade correctly, because the core `0001` audit migration was inserted before the module migrations that `v0.1.0` already applied. If expected migrations still remain unapplied after reconciliation, the call fails with `DATABASE_MIGRATION_FAILED` instead of reporting an up-to-date database. Reconciliation runs only inside the explicit operator migration command; startup still never migrates.

Applications can opt into a read-only migration preflight with `createMigrationReadinessCheck()`. It hashes the SQL named in explicit Drizzle journals, compares those hashes with `drizzle.__drizzle_migrations`, and contributes `MIGRATIONS_PENDING` to `/health/ready` when a migration is missing or the state cannot be read. The check never executes SQL migrations, changes configuration, or exposes SQL text, file paths, or database errors. `m8MigrationFolders()` provides the shared M1–M8 folders; application-local folders must be appended by the application.

Module-owned tables and migrations arrived in M6 and expanded in M8. Disabling a module does not drop its tables. Product and inventory rows reference `catalog_items` with `ON DELETE RESTRICT`; order items also reference catalog items so historical lines cannot be orphaned. Auth sessions and password-reset tokens have a separate explicit cleanup job (`pnpm auth:cleanup`); destructive migration policy and deployment readiness enforcement are still operator responsibilities.

## Backups and recovery

The foundation includes a small operator-only backup utility in `packages/backup`, exposed as one CLI with `backup`, `verify`, and `restore` subcommands. It is not imported by the runtime, never runs at startup, and does not add scheduling, cloud storage, or point-in-time recovery.

```bash
DATABASE_URL=... pnpm db:backup --output backups/app.dump
DATABASE_URL=... pnpm db:backup:verify --file backups/app.dump
DATABASE_URL=... TARGET_DATABASE_URL=... pnpm db:restore --file backups/app.dump
```

Backups use `pg_dump --format=custom`, are written to a temporary file, checked with `pg_restore --list`, hashed with SHA-256, and published only after the archive and manifest verify. Existing backup or manifest files are never overwritten. Restore requires an explicit empty target, refuses the source database, and does not drop, recreate, or overwrite objects. A checksum or archive listing is not proof of recoverability; perform a real restore drill.

Only the PostgreSQL 16 server with PostgreSQL 16 client tools combination is tested and supported. Matching client/server majors are required; mismatches fail closed. See [`operations/backup-recovery.md`](./operations/backup-recovery.md) for prerequisites, safeguards, the recovery drill, and limitations. Deployment and observability guidance is in [`operations/deployment.md`](./operations/deployment.md) and [`operations/observability.md`](./operations/observability.md).

## Testing

Ordinary unit tests use injected fake pools and migrators and do not require PostgreSQL. Integration tests use Testcontainers with `postgres:16-alpine` and verify:

- initialization against a real database;
- fresh migration and no-op re-run;
- readiness health and clean pool shutdown;
- append-only audit triggers, sink validation, and transaction rollback behavior;
- users module constraints and ownership checks;
- auth flows, session rotation, CSRF, reset tokens, and the authorization matrix;
- M9a fresh/repeated migration and seed runs, cart authz and ownership, checkout failure consistency, successful clearing, and idempotent replay.
- migration preflight failure before applying migrations and success afterward, plus safe reason handling when migration state cannot be read;
- a real `v0.1.0 → v0.2.0` upgrade: the pinned baseline is rebuilt, data is seeded, the skipped core audit migration is reconciled, migration readiness flips from `MIGRATIONS_PENDING` to ready, and the upgraded schema is exercised through the demo app and audit sink.
- a real PostgreSQL 16 backup/restore flow: custom-format dump, SHA-256 manifest, archive listing, restore into a separate empty database, representative data and foreign-key checks, and rejection of corrupt, missing, mismatched, non-empty-target, unsafe-target, and client/server-mismatch cases;
- M14 jobs, notifications, and payments tables, including lease/retry recovery, principal-scoped notification access, and owner-scoped payment intents with verified webhook transitions.

Run only that test with:

```bash
pnpm test:integration
```

## Known limitations

- Module migration ordering is explicit in the composition/migration script; there is no automatic discovery.
- No destructive-migration flag exists; migration remains an explicit operator action.
- `database.migrate()` reconciles missing journal hashes and fails closed, but each folder is still a separate transaction under a separate advisory-lock acquisition. A failure in a later folder leaves earlier folders committed, and concurrent operators can interleave between folders. All-or-nothing behavior requires a single operator run plus readiness over every folder.
- A fail-closed readiness gate is available only when an application opts in and supplies every relevant migration folder. It verifies recorded hashes, not schema semantics, and HTTP readiness still does not report per-module migration details.
- Audit events rely on database privileges: a superuser or schema owner can disable the append-only triggers.
- Retention, archival, and controlled deletion of audit rows are operator responsibilities; there is no hash chain or external tamper-evidence service.
- The backup utility is explicit operator tooling. Backup scheduling, retention, storage, encrypted-at-rest management, point-in-time recovery (PITR), restore drills, least-privilege database roles, and cleanup scheduling remain operator responsibilities.
- Backup/restore requires matching PostgreSQL client/server major versions. Only PostgreSQL 16 with PostgreSQL 16 client tools is covered by the integration test; other combinations are not claimed.
- Backup and manifest publication uses two renames and is not atomic across both files. Verification rejects an incomplete pair; choose a new output path and retry.
- Restore requires an empty target database and intentionally omits ownership and privilege grants; grant access after restore.
