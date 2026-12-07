# Backup and recovery

SkeletonStructure includes a small, independent operator utility for PostgreSQL logical backups and restores. It is not imported by the application runtime, it never runs at startup, and it does not add scheduling, cloud storage, or point-in-time recovery.

The tooling lives in `packages/backup` and is exposed through one CLI with three subcommands:

```text
backup   create a verified custom-format archive and SHA-256 manifest
verify   verify checksum and archive readability
restore  restore a verified archive into an explicit empty database
```

## Supported PostgreSQL combination

Only one client/server combination is tested and supported:

- PostgreSQL 16 server with PostgreSQL 16 client tools (`pg_dump`, `pg_restore`, and `psql`).

The integration test runs a real `postgres:16-alpine` server and uses that container's PostgreSQL 16 client tools. It creates a representative schema with foreign keys, creates a backup, verifies it, restores it into a separate empty database, checks data and relationships, and confirms foreign-key enforcement.

Matching major versions are required. The utility fails closed with `UNSUPPORTED_PG_TOOL_VERSION` when the client and server majors differ. This is deliberate: a newer `pg_dump` can emit settings that an older server cannot restore. No other major-version combination is claimed or tested. If you use a different PostgreSQL major, run the full backup/restore test yourself before relying on it.

## Prerequisites

- `pg_dump`, `pg_restore`, and `psql` on `PATH`, with the same major version as the server.
- A writable directory for backup artifacts.
- `DATABASE_URL` set in the environment. It is the source database for `backup` and the source-safety reference for `restore`.
- `TARGET_DATABASE_URL` set in the environment for `restore`. It must name an already-created, empty database.

Connection URLs are read from environment variables only. Do not pass credentials as command-line arguments.

## Create a backup

Choose a new output path. Existing backup or manifest files are never overwritten; the command fails with `OUTPUT_EXISTS`.

```bash
mkdir -p backups
DATABASE_URL='postgres://user:password@db.example:5432/app' \
  pnpm db:backup --output "backups/app-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

The command:

1. runs `pg_dump --format=custom` into a temporary file in the output directory;
2. checks that the temporary archive is non-empty and readable with `pg_restore --list`;
3. computes its SHA-256 and writes a `.sha256.json` manifest;
4. verifies the manifest before publishing;
5. renames the verified archive and manifest into place.

On a failed run, temporary files are removed. If only one of the paired files was published, it is removed so no incomplete pair remains. A forcefully killed process cannot clean up; it may leave a dot-prefixed staging file or a published archive without its manifest. Staging files are never treated as valid backups, and verification rejects a missing or mismatched manifest. Choose a new output path and rerun.

The archive and manifest are published with owner-only (`0600`) permissions; the archive is flushed before the rename. Protect backups with directory permissions and your normal secret/retention controls as well.

The manifest contains the file name, byte size, SHA-256, creation time, format, and the `pg_dump` version string. It does not contain the connection URL or credentials.

## Verify a backup

```bash
DATABASE_URL='postgres://user:password@db.example:5432/app' \
  pnpm db:backup:verify --file backups/app-20261207T120000Z.dump
```

Verification checks that the archive and manifest exist and are non-empty, that the file size and SHA-256 match the manifest, and that `pg_restore --list` can read the archive. It exits non-zero on a missing, empty, truncated, corrupt, or mismatched artifact.

Checksum and archive-listing verification prove integrity and readability, not restorability. Only a real restore drill proves recoverability.

## Restore a backup

Create an empty target database first. The utility does not create databases, drop objects, recreate databases, or overwrite existing objects.

```bash
# Operator step: create a fresh database (example).
psql "$ADMIN_DATABASE_URL" -c 'CREATE DATABASE app_restore;'

DATABASE_URL='postgres://user:password@db.example:5432/app' \
TARGET_DATABASE_URL='postgres://user:password@db.example:5432/app_restore' \
  pnpm db:restore --file backups/app-20261207T120000Z.dump
```

Restore refuses to run when:

- the target URL is missing;
- the target is the same host, port, and database name as the source;
- the target contains any user objects (tables, views, sequences, routines, types, or additional schemas);
- the target database cannot be inspected;
- the backup fails verification;
- the client/server majors do not match.

Restore runs `pg_restore` with `--single-transaction`, `--no-owner`, and `--no-privileges`. A failure rolls back the restore transaction; the database is not automatically dropped or recreated. After a successful restore, verify application readiness and representative data before returning the database to service.

### Restore prerequisites and limitations

- The target role must be able to create the objects in the dump and use the target database.
- The dump intentionally omits ownership and privilege grants. Grant access to the application role after restore as required by your deployment.
- Extensions or objects that depend on server-level configuration must already be available; the utility does not install extensions.
- The archive is a logical dump, not a physical backup. It does not provide point-in-time recovery (PITR), WAL archiving, or continuous replication.
- Backup and manifest publication uses two file renames. It is not atomic across both files. An interruption can leave one file without the other; `verify` rejects that state. Choose a new output path and rerun.
- There is no scheduling, retention, cloud upload, encryption-at-rest management, or automatic restore.

## Recovery drill

A backup is only useful if a restore succeeds. Periodically:

1. Create a new empty database on an isolated instance.
2. Run `pnpm db:backup:verify` and `pnpm db:restore` against a recent backup.
3. Check representative rows and foreign-key relationships.
4. Run application readiness checks against the restored database.
5. Perform one representative application operation.
6. Record the restore duration, result, and any manual follow-up.
7. Remove the drill database using your normal controlled procedure.

Do not treat a checksum or a successful archive listing as a substitute for this drill.

## Security model

- Credentials are passed to child processes through `PG*` environment variables, never through `argv`.
- Child processes receive a minimal environment and run without a shell.
- Output capture is bounded, and raw command output is not thrown or logged as an error message.
- Connection URLs, passwords, hosts, and database names are redacted from captured text before it can be surfaced.
- TLS is controlled by an explicit `sslmode` URL parameter or the existing boolean `DATABASE_SSL` setting. `DATABASE_SSL=true` maps to `PGSSLMODE=verify-full` (fail closed when libpq cannot verify the server), and `DATABASE_SSL=false` maps to `PGSSLMODE=disable`. The utility does not silently downgrade verified TLS to `require`. `verify-full` needs the libpq root certificate configuration expected by your environment. An explicit `sslmode` in the URL is preserved so operators can choose a different supported libpq mode.
- Backup artifacts contain application data. The utility creates the archive and manifest with owner-only permissions and flushes the archive before publishing, but directory permissions, storage encryption, retention, and off-host copies remain operator controls.
