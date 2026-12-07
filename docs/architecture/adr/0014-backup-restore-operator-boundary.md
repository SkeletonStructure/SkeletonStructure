# ADR 0014 — Operator-only backup and restore boundary

- Date: 2026-12-07
- Status: accepted
- Milestone: M13 (PR4)

## Context

M13 production-readiness work needed a practical PostgreSQL backup and recovery path without turning backup infrastructure into application runtime behavior. The foundation already had explicit migrations, health/readiness, structured logging, and operator documentation, but no tested backup/restore utility or recovery runbook.

Backup tooling is security-sensitive: it handles database credentials and full data copies, can destroy or contaminate data when restore targets are unsafe, and can create false confidence when verification is incomplete. The solution also needed to preserve the foundation's boundaries: no cloud provider integration, no scheduler, no deployment platform assumptions, and no claim of point-in-time recovery.

## Decision

1. Add an operator-only workspace package, `packages/backup`, exposed as one CLI with `backup`, `verify`, and `restore` subcommands and small root script wrappers (`db:backup`, `db:backup:verify`, `db:restore`). The package is not imported by `packages/core`, modules, app composition, or application startup paths.
2. Backups use PostgreSQL logical dumps in custom format (`pg_dump --format=custom --no-owner --no-privileges`). The utility writes a SHA-256 manifest beside the archive, verifies archive readability with `pg_restore --list`, and publishes files only after verification. Existing backup/manifest outputs are never overwritten.
3. Backup creation is fail-closed and safe by default: credentials are read from environment variables only (`DATABASE_URL` / `TARGET_DATABASE_URL`), child processes receive a minimal environment and no shell, command output is bounded and redacted before surfacing, and TLS is not silently downgraded (`sslmode` URL parameter preserved; `DATABASE_SSL=true` maps to `verify-full`, `DATABASE_SSL=false` to `disable`).
4. Restore is explicit and non-destructive: it verifies the artifact first, requires `TARGET_DATABASE_URL`, refuses source==target, requires an empty target (no user relations/routines/types/non-system schemas), and runs `pg_restore --single-transaction --no-owner --no-privileges`. It never creates or drops databases and never uses overwrite/clean/drop flags.
5. PostgreSQL client/server compatibility is intentionally narrow: the utility fails closed when client/server major versions cannot be determined or do not match. Only PostgreSQL 16 server with PostgreSQL 16 client tools is tested and documented; no other combination is claimed.
6. Operational scope is explicit: no scheduling, retention automation, cloud/object storage, encryption-at-rest management, WAL archiving, replication management, automatic restore, startup restore, or point-in-time recovery (PITR). Recovery confidence requires a real restore drill.

## Alternatives considered

1. **Runtime-integrated backup service or startup hook.** Rejected: backups are operator actions and would couple runtime availability/startup to external tooling and credentials.
2. **Cloud/storage/scheduler integration.** Rejected: provider-specific and outside the foundation boundary; operators own scheduling, storage, retention, and encryption controls.
3. **Directory/plain-format dumps or custom copy logic.** Rejected: custom format gives one archive plus `pg_restore --list` verification with less accidental partial-copy surface; directory dumps add more file-management risk.
4. **Allow overwrite/force or destructive restore (`--clean`/drop/create).** Rejected: too easy to destroy valid artifacts or overwrite the wrong database.
5. **Accept mismatched PostgreSQL majors with warnings.** Rejected: real incompatibilities exist (newer dump features can fail on older servers); the tool fails closed and documents only the tested combination.
6. **Claim PITR or backup completeness from checksums/listing alone.** Rejected: checksums and archive listing prove integrity/readability, not recoverability.

## Consequences

- Operators get a small, tested backup/verify/restore path with clear safety checks and no runtime coupling.
- The supported/tested compatibility matrix is narrow (PG16↔PG16). Other combinations require operator validation before use.
- Backup and manifest are published as separate files (two renames), so publication is not atomic across the pair; verification rejects incomplete/mismatched pairs and operators must rerun to a new path.
- Restore requires an empty target and leaves privilege/ownership grants to operators (`--no-owner --no-privileges`).
- Logical dumps do not provide PITR; operators needing PITR must use PostgreSQL-native WAL archiving/physical backup tooling outside this utility.
- The backup utility increases the repository's operational surface and test time (real PostgreSQL integration test) but keeps behavior explicit and reviewable.

## Verification

Unit tests cover redaction, URL parsing, and manifest round-trips. A real PostgreSQL 16 Testcontainers integration test covers backup creation, checksum/manifest verification, restore into a separate empty database, representative data and foreign-key integrity, tampered/missing/mismatched artifact rejection, no-overwrite behavior, non-empty target refusal (including view-only targets), source==target refusal, client/server major mismatch rejection, failed-backup cleanup, owner-only permissions, and absence of staging leftovers. Full repository gates (`typecheck`, `lint`, unit/integration/contract/regression, migration smoke, OpenAPI/SDK/config/demo checks, demo build/E2E, and audit) passed on the PR #24 verification run.
