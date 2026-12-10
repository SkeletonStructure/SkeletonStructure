# v0.3.0 release checklist

This is the release record for `v0.3.0`. The historical first-release record remains in [`checklist.md`](./checklist.md), and the `v0.2.0` record remains in [`checklist-v0.2.0.md`](./checklist-v0.2.0.md). Every blocking item below was complete before the annotated tag and GitHub Release were published.

## Scope

- [x] Release scope is M13 production operations/migration safety (PRs #17–#19 and #24) and M14 reusable engine capabilities (PR #26).
- [x] M9b restaurant demo remains deferred and is not a release dependency.
- [x] E-commerce demo remains the primary demonstration application.
- [x] No SMTP dependency, shared upload/download route, refund/fulfillment flow, public payment webhook route, audit query/export, or multi-tenancy was added.
- [x] Public API change is additive only: opt-in notification and payment operations; no existing operation, permission, required field, or response code changed.
- [x] No breaking config change; existing defaults and the `v0.1.0` compatibility baseline are unchanged.
- [x] ADR 0016 amends only ADR 0007's payment deferral; the demo-local cart decision remains accepted.

## Version artifacts

- [x] `VERSION` is `0.3.0`.
- [x] Root and all 17 workspace package manifests are `0.3.0`.
- [x] Generated OpenAPI metadata is `0.3.0`; the public contract grows additively from 21 operations / 14 paths to 28 operations / 20 paths.
- [x] `CHANGELOG.md` has a `0.3.0` section and `[Unreleased]` is empty.
- [x] [`docs/releases/v0.3.0.md`](../releases/v0.3.0.md) records included work, compatibility notes, migration guidance, verification, and limitations.
- [x] README, SECURITY, API/database/SDK/security/QA docs, architecture ADR index, production-readiness snapshot, and engineering skill status references reflect the release.
- [x] Historical ADRs, the `v0.1.0` release record, the `v0.2.0` release record, and their checklists were not rewritten.
- [x] No npm publication was attempted.

## Verification

- [x] `pnpm install --frozen-lockfile` — lockfile current; no dependency change.
- [x] `pnpm typecheck`
- [x] `pnpm lint` — 377 files checked.
- [x] `pnpm test:unit` — 27 files / 189 tests.
- [x] `pnpm test:integration` — 20 files / 83 tests against real PostgreSQL 16 Testcontainers.
- [x] `pnpm test:contract` — 5 files / 16 tests.
- [x] `pnpm test:regression` — 10 files / 31 tests.
- [x] `pnpm test:migration-smoke` — 1 file / 1 test against a temporary PostgreSQL container.
- [x] `pnpm test` — 62 files / 319 tests.
- [x] `pnpm openapi:check` and `pnpm sdk:check`.
- [x] Demo OpenAPI/client checks and `pnpm config:docs` drift check produce no uncommitted drift.
- [x] `pnpm demo:ecommerce:verify` — 8 integration tests + 1 Playwright browser happy path.
- [x] `pnpm --filter @skeletonstructure/demo-ecommerce build`.
- [x] `pnpm audit --prod --audit-level=high` — clean (0 known vulnerabilities).
- [x] `pnpm audit --audit-level=high` — 8 pre-existing dev/transitive `cross-spawn` advisories (5 moderate, 2 high, 1 critical); recorded as a known caveat, not a passing gate.
- [x] GitHub PR checks and post-merge runs were verified before tag publication.

Post-release note (2026-12-10): the audit caveat above was resolved after publication with two targeted root `pnpm.overrides` (`@esbuild-kit/core-utils>esbuild` and `archiver-utils>glob`). Both the full and production audits now report no known vulnerabilities. This checklist preserves the release-time state; see [`../quality-assurance.md`](../quality-assurance.md#post-release-dependency-audit-resolution-2026-12-10) and [`../security/checklist.md`](../security/checklist.md) for the remediation evidence.

## Database and compatibility

- [x] The `v0.1.0` migration files remain byte-for-byte pinned by `docs/compatibility/v0.1.0-migrations.json`.
- [x] Additive migrations only: core `0002_public_whiplash.sql` (`core_jobs`), notifications, and payments; no destructive DDL and no pinned migration rewritten.
- [x] The migration runner reconciles skipped hash-gap migrations and fails closed with `DATABASE_MIGRATION_FAILED`.
- [x] Real `v0.1.0 → v0.2.0` upgrade regression, fresh migration, and no-op re-run smoke checks passed.
- [x] Backup/restore is tested only with matching PostgreSQL 16 client and server tools.
- [x] Startup does not auto-migrate; the explicit `pnpm db:migrate` operator step and pre-upgrade backup are documented.

## Security and governance

- [x] The historical `v0.1.0` owner self-review is not represented as a new sign-off.
- [x] M13/M14 have no new independent security review and no second-maintainer approval.
- [x] No CodeQL alert was dismissed; all observed alerts were `fixed`.
- [x] No repository setting was changed.
- [x] Known branch-protection gaps and the review gap remain documented in the release notes.
- [x] Operator responsibilities and remaining limitations are explicit in [`../releases/v0.3.0.md`](../releases/v0.3.0.md).

## Publication

- [x] Release branch `release/v0.3.0` was based on the merged `main` commit `0c316061e469e66f8c49631690df4e504a44971c`.
- [x] The release commit was pushed and verified through a pull request before tagging.
- [x] Annotated tag `v0.3.0` was created from the merged release commit and pushed to `origin`.
- [x] GitHub Release was published from [`../releases/v0.3.0.md`](../releases/v0.3.0.md).
- [x] No force-push, history rewrite, or destructive Git operation was used.
