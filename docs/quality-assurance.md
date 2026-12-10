# Quality assurance

SkeletonStructure uses layered tests and CI checks to catch regressions before merge. Every layer is deterministic and can be run locally with the commands below.

## Test layers

| Layer           | Command                                                                | What it covers                                                                                                                                                                                         |
| --------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit            | `pnpm test:unit`                                                       | Pure logic, schemas, registry, security primitives, module contracts that do not need infrastructure                                                                                                   |
| Integration     | `pnpm test:integration`                                                | Fastify/PostgreSQL integration for core, modules, app composition, migration preflight, the basic-app starter, the e-commerce demo, and real PostgreSQL 16 backup/verify/restore, using Testcontainers |
| Contract        | `pnpm test:contract`                                                   | Public SDK boundaries and generated operation type aliases                                                                                                                                             |
| Regression      | `pnpm test:regression`                                                 | Explicit tests for previously fixed failure modes and invariants                                                                                                                                       |
| Migration smoke | `pnpm test:migration-smoke`                                            | Real `pnpm db:migrate` run against a temporary PostgreSQL container, including the no-op re-run                                                                                                        |
| Full suite      | `pnpm test`                                                            | Everything in the four layers above, plus any future Vitest layer added to the root config                                                                                                             |
| Browser E2E     | `pnpm demo:ecommerce:test:e2e`                                         | Real browser storefront flow against a real API and PostgreSQL container                                                                                                                               |
| Artifact checks | `pnpm sdk:check`, `pnpm openapi:check`, `pnpm demo:ecommerce:verify`   | Generated artifacts match their committed sources                                                                                                                                                      |
| Config docs     | `pnpm config:docs && git diff --exit-code -- docs/config/reference.md` | Configuration reference matches the live schema                                                                                                                                                        |

`pnpm test` is the local convenience command. CI runs the layers separately so each result is visible as its own check result; these are not currently required by the `protect-main` ruleset.

Integration, browser E2E, the migration smoke test, and several regression tests require Docker because they start real PostgreSQL containers. Pure unit and artifact tests do not.

## Writing tests

- Add unit tests for pure logic and validation.
- Add integration tests when behavior depends on HTTP, PostgreSQL, migrations, or module composition.
- Add a regression test whenever a bug is fixed. Name the file `*.regression.test.ts` and place it under `tests/regression/` or the affected package's `tests/` directory.
- Keep tests independent. Do not rely on execution order or shared mutable state.
- Prefer real integration testing over mocks when the behavior depends on PostgreSQL or Fastify.
- Do not weaken or delete existing tests to make a change pass.

Regression tests already pin these invariants:

- Public OpenAPI excludes internal health/config surfaces.
- Demo-only routes stay local to the cart.
- Every discovered SQL file lives in a `migrations` directory and contains no destructive DDL.
- Migrations retain uniqueness/ownership constraints and the v0.1.0 files remain byte-for-byte present.
- `pnpm db:migrate` applies every module migration and reports a no-op on a second run.
- Generated SDK and demo client artifacts stay bound to their sources.
- The v0.1.0 operation baseline keeps paths, operations, required fields, and response codes stable unless an explicit allowlist records the change.
- The real SDK client parses real Fastify success and 404 responses.
- CSRF tokens cannot be replayed after rotation; password reset tokens cannot be replayed or used after expiry.
- Concurrent orders with the same idempotency key resolve to one order.
- Email validation preserves v0.1.0 acceptance while parsing pathological input linearly; bearer headers and SDK base URLs also handle pathological input linearly.
- Structured logs filter by level, redact nested secret paths, control unsafe values, tolerate a broken sink, and bind `requestId` to request logs.
- Shared limiters are isolated per route, fail closed on storage errors, and report an injected store as unready.
- Audit rows are append-only, validated, transaction-bound, and emitted for auth success/failure and role assignment.
- Lifecycle transitions are monotonic, readiness drains before close, shutdown is one-shot, and a hung close ends with `SIGKILL` after the configured timeout.

## Commands before opening a pull request

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test:unit
pnpm test:integration
pnpm test:contract
pnpm test:regression
pnpm test:migration-smoke
pnpm openapi:check
pnpm sdk:check
pnpm demo:ecommerce:verify
pnpm --filter @skeletonstructure/demo-ecommerce build
pnpm config:docs && git diff --exit-code -- docs/config/reference.md
pnpm audit --audit-level=high
```

`pnpm run ci` is also available as a shorter local check, but CI runs the explicit steps above.

## M11 verification evidence

### Local verification before merge

The complete PR-level gate was executed locally on the final pushed head `b09356fb45b250fd28a5cf9592eaf1fb0ae08de0`:

- `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm lint` passed.
- Unit: 19 files / 133 tests; integration: 12 files / 62 tests; contract: 5 files / 16 tests; regression: 10 files / 31 tests; `pnpm test`: 46 files / 242 tests.
- `pnpm test:migration-smoke`, `pnpm openapi:check`, `pnpm sdk:check`, `pnpm demo:ecommerce:verify` (including Playwright E2E), and the demo production build passed.
- `pnpm config:docs` produced no `docs/config/reference.md` drift.
- `pnpm audit --audit-level=high` passed with 0 high/critical advisories and 3 moderate transitive dev/test advisories.

These are local results from before merge, not a substitute for GitHub CI.

### GitHub PR CI verification

PR #7 was merged at 2026-11-27T11:04:44Z as `b399a21cf86866a725eb29b9c95ff3405853c7b8`. `gh pr checks 7` reported five completed, successful checks:

- `verify` and `demo-ecommerce-e2e` — [run `45986862863`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45986862863).
- `Analyze (javascript-typescript)` and `Analyze (actions)` — [run `45986855658`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45986855658).
- `CodeQL` — [check run `140464885436`](https://github.com/SkeletonStructure/SkeletonStructure/runs/140464885436).

PR #9 was merged at 2026-11-27T12:33:15Z as `9f1455705d61dd8cd2fe6bddfc3164e31291b7f6` from head `b3aeb7dd7d6b34c66bcd2aa5596810e0edeb6980`. `gh pr checks 9` reported five completed, successful checks:

- `verify` and `demo-ecommerce-e2e` — [run `45998899952`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45998899952).
- `Analyze (javascript-typescript)` and `Analyze (actions)` — [run `45998897136`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45998897136).
- `CodeQL` — [check run `140505465888`](https://github.com/SkeletonStructure/SkeletonStructure/runs/140505465888).

`gh pr view 7` and `gh pr view 9` recorded no reviews and no approving review decision. Passing checks are not evidence of independent review.

### Post-merge verification

`gh run list --commit b399a21cf86866a725eb29b9c95ff3405853c7b8` reported two successful completed runs at the PR #7 merge commit:

- [`CI` run `45987449807`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45987449807).
- [`Push on main` run `45987449130`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45987449130).

`gh run list --commit 9f1455705d61dd8cd2fe6bddfc3164e31291b7f6` reported two successful completed runs at the PR #9 merge commit:

- [`CI` run `45999611587`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45999611587).
- [`Push on main` run `45999611907`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/45999611907).

Re-query GitHub before relying on these external facts later.

## M13 PR4 verification evidence

### Local verification before merge

The complete PR-level gate was executed locally on the final tree for `task/m13-production-ops-readiness` before merge:

- `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm lint` (325 files) passed.
- Unit: 22 files / 168 tests; integration: 17 files / 70 tests; contract: 5 files / 16 tests; regression: 10 files / 31 tests; `pnpm test`: 54 files / 285 tests.
- The integration layer includes real PostgreSQL 16 backup, verification, and restore into a separate empty database.
- `pnpm test:migration-smoke`, `pnpm openapi:check`, `pnpm sdk:check`, demo OpenAPI/client checks, and `pnpm demo:ecommerce:verify` (8 integration + 1 Playwright E2E) passed.
- The demo production build passed and `pnpm config:docs` produced no `docs/config/reference.md` drift.
- `pnpm audit --prod --audit-level=high` reported no known vulnerabilities.
- `pnpm audit --audit-level=high` reported eight pre-existing dev/transitive advisories (5 moderate, 2 high, 1 critical) from `testcontainers > archiver > archiver-utils > glob > foreground-child > cross-spawn`. The same `cross-spawn@7.0.6` is present on `main`; this work did not introduce it.

These are local results from before merge, not a substitute for GitHub CI.

### GitHub PR CI verification

PR #24 was merged at 2026-12-07T09:35:20Z as `9e6401e8a23129cd6294d0205a6afeeae621b5eb` from head `4990e1e23c054489da67c3c52400b748c76942f6`. `gh pr checks 24` reported:

- `demo-ecommerce-e2e` — pass ([run `47791114464`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/47791114464)).
- `Analyze (javascript-typescript)` and `Analyze (actions)` — pass ([run `47791107966`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/47791107966)).
- `CodeQL` — pass ([check run `146533544456`](https://github.com/SkeletonStructure/SkeletonStructure/runs/146533544456)).
- `verify` — **fail** at the `pnpm audit --audit-level=high` step for the pre-existing `cross-spawn` dev/transitive advisories above ([job `146533292045`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/47791114464/job/146533292045)). Other verify steps, including the PostgreSQL 16 backup/restore integration test, passed before the audit step.

`gh pr view 24` recorded zero reviews and no approving review decision. Passing checks are not evidence of independent review.

### Post-merge verification

`gh run list --branch main --workflow CI` at 2026-12-07 reported:

- [`CI` run `47799821097`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/47799821097) at `6d8e60e` — **failure** at the same dependency-audit step.
- [`CI` run `47791973874`](https://github.com/SkeletonStructure/SkeletonStructure/actions/runs/47791973874) at `166da5e` — **failure** for the same pre-existing reason.

This is a repository-wide gate issue, not a regression introduced by M13 PR4. Until the dev/transitive dependency is updated or the audit policy is changed deliberately, `verify` remains red on `main` even though production dependencies audit clean.

## M14 engine capabilities verification (included in v0.3.0)

Local verification on `task/engine-capabilities` on 2026-12-08, before merge:

- `pnpm install --frozen-lockfile` reported the lockfile up to date.
- `pnpm typecheck` passed, as did the separate SDK/example TypeScript build.
- `pnpm lint` passed after formatting (375 files checked).
- Unit: 27 files / 189 tests; integration: 20 files / 83 tests; contract: 5 files / 16 tests; regression: 10 files / 31 tests; `pnpm test`: 62 files / 319 tests.
- `pnpm test:integration` started real PostgreSQL 16 Testcontainers for core jobs, notifications, payments, composition, runtime startup, migration, and backup/restore coverage.
- `pnpm test:migration-smoke` passed.
- `pnpm openapi:check` and `pnpm sdk:check` passed. The regenerated artifacts include 28 operations across 20 paths.
- The e-commerce demo OpenAPI/client artifact checks and production build passed; the Playwright commerce happy path passed (1 test).
- `pnpm config:docs` regenerated `docs/config/reference.md`; repeated generation produced an identical SHA-256 (`d04d0af0…`), confirming no generator drift. The file is committed as part of this branch because the new config fields belong to the M14 change.
- `pnpm audit --prod --audit-level=high` was clean. The full `pnpm audit --audit-level=high` remains red from the pre-existing eight dev/transitive advisories described above.

These were pre-merge branch results; `v0.3.0` release evidence is recorded below.

### M14 PR #26 CI and merge (2026-12-09)

`gh pr checks 26` reported:

- `CodeQL` — pass.
- `Analyze (actions)` — pass.
- `Analyze (javascript-typescript)` — pass.
- `demo-ecommerce-e2e` — pass.
- `verify` — fail only at the dependency audit step. Every preceding step passed: install, type-check, SDK/example type-check, lint, OpenAPI, SDK, demo artifacts, unit, integration, contract, regression, migration smoke, demo build, and config-reference drift. The audit step reported the same eight pre-existing dev/transitive `cross-spawn` advisories described above; production dependencies audit clean.

No M14-specific CI step failed. The `verify` job is red because the repository-wide audit gate is already red on `main` for the same pre-existing advisories. PR #26 was merged at 2026-12-09T05:33:18Z as `0c316061e469e66f8c49631690df4e504a44971c`. The GitHub API recorded no approving review, matching the repository-wide review gap; the Admin review is a human statement, not a GitHub approval event.

## v0.3.0 release verification

Release preparation on `release/v0.3.0`, based on merged `main` at `0c31606`, repeated the full gate on 2026-12-10:

- `pnpm install --frozen-lockfile`, `pnpm typecheck`, and `pnpm lint` (377 files) passed.
- Unit: 27 files / 189 tests; integration: 20 files / 83 tests; contract: 5 files / 16 tests; regression: 10 files / 31 tests; `pnpm test`: 62 files / 319 tests.
- `pnpm test:migration-smoke` passed (1 file / 1 test).
- `pnpm openapi:check`, `pnpm sdk:check`, demo OpenAPI/client checks, and `pnpm config:docs` produced no uncommitted drift. The generated OpenAPI artifact contains 28 operations across 20 paths.
- `pnpm demo:ecommerce:verify` passed 8 integration tests plus 1 Playwright browser happy path; the demo production build passed.
- `pnpm audit --prod --audit-level=high` was clean. `pnpm audit --audit-level=high` still reported the same eight pre-existing dev/transitive advisories (5 moderate, 2 high, 1 critical) from the `cross-spawn` chain described above; this remains the only red `verify` step and is recorded as a known caveat in the release notes.

## Post-release dependency audit resolution (2026-12-10)

After `v0.3.0`, the accepted dev/transitive advisories were remediated on `task/fix-dependency-advisories` with two targeted root `pnpm.overrides`; the audit policy was not relaxed:

- `@esbuild-kit/core-utils>esbuild`: `0.25.12` — replaces the `~0.18.20` pin in drizzle-kit's config loader and clears `GHSA-67mh-4wv8-2f99`.
- `archiver-utils>glob`: `15.0.3` — replaces glob `10.5.0` in the Testcontainers archive chain. Glob 15 resolves minimatch `11.0.12`, clearing `GHSA-g3hv-75wg-m249`, `GHSA-3g3m-2fjr-6pw4`, `GHSA-c859-jr93-m5j4`, `GHSA-c6wh-w8c3-cv3g`, and removing the `foreground-child > cross-spawn` path and its `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, and `GHSA-w3gc-668g-rf8f` advisories.

Fresh results on the branch:

```text
pnpm audit --audit-level=high       -> No known vulnerabilities found
pnpm audit --prod --audit-level=high -> No known vulnerabilities found
```

Both affected packages are development/test transitives; application runtime dependencies are unchanged. Compatibility smokes exercised the overridden packages directly: `archiver-utils.file.expand()` globbing and `@esbuild-kit/core-utils` TypeScript transform both worked, and `drizzle-kit --version` ran. The full gate was re-run: install, typecheck, lint (377 files), unit 27/189, integration 20/83, contract 5/16, regression 10/31, migration smoke 1/1, full suite 62/319, OpenAPI/SDK/demo/config artifact checks, demo verification (8 integration + 1 Playwright E2E), and the demo production build. The dated M13/M14/v0.3.0 evidence above is preserved as historical record of the state at those releases.

## CI behavior

`.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. It fails the workflow if any required check fails. Actions are pinned to verified commit SHAs, permissions are limited to `contents: read`, and superseded runs are cancelled.

The verify job reports the migration CLI smoke check as its own step. The workflow does not use repository secrets. Dependency installation always uses the committed lockfile.

## CodeQL triage

GitHub CodeQL default setup is configured outside the repository. The initial run produced five warning-level findings. GitHub state re-queried after the PR #9 merge on 2026-11-27; all five remained `fixed` (re-query before relying on it):

| Finding                        | Location                                             | GitHub state                           | Disposition                                                                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `js/missing-rate-limiting` × 2 | `packages/core/src/api/server.ts` pre-handler hooks  | fixed 2026-11-27T11:05:45Z (#4 and #5) | M11 registers the shared limiter before the authorization/CSRF hooks with `skipOnError: false`; the merged source was inspected directly. GitHub marked both fixed; no dismissal was performed. |
| `js/polynomial-redos`          | `packages/sdk/src/client.ts` base URL normalization  | fixed on 2026-11-26                    | Fixed with a linear trailing-slash loop; regression test retained.                                                                                                                              |
| `js/polynomial-redos`          | `packages/module-users/src/service.ts` email parsing | fixed on 2026-11-26                    | Fixed with linear parsing that preserves v0.1.0 acceptance; regression test retained.                                                                                                           |
| `js/polynomial-redos`          | `packages/module-auth/src/service.ts` bearer parsing | fixed on 2026-11-26                    | Fixed with a linear prefix/whitespace scan; regression test retained.                                                                                                                           |

New CodeQL findings must be triaged before merge: fix them or record a written justification in this file. Evidence, exact alert IDs, and owner actions are in [`security/github-governance.md`](./security/github-governance.md).

## Compatibility strategy

Compatibility is checked without adding a second demonstration application. The `v0.1.0` baselines remain frozen for every later release. `v0.2.0` changed only OpenAPI `info.version` metadata; `v0.3.0` keeps every prior operation and adds opt-in notification/payment operations, so the new artifact contains 28 operations across 20 paths instead of 21 across 14.

1. **Public API:** the committed OpenAPI artifact and regression tests fail on internal route exposure or loss of the `/v1` boundary. `docs/compatibility/v0.1.0-operations.json` freezes the v0.1.0 paths, operations, required parameters/body fields, and response codes. An intentional breaking change must update the artifact deliberately or add an entry to `docs/compatibility/v0.1.0-allowlist.json`. The allowlist is a JSON array of operation keys in the form `/v1/path:method` (for example, `/v1/orders:get`); a bare path key such as `/v1/orders` permits the removal of that path and all its operations. New operations are not treated as v0.1.0 breaks; response body schemas are not frozen by the operation snapshot.
2. **SDK:** generated type checks and contract tests fail on drift. `tests/regression/sdk-runtime.regression.test.ts` runs the real SDK client against a real Fastify server through an in-process fetch adapter, covering success and error envelopes.
3. **Database:** fresh migration and no-op re-run tests are part of the integration and regression suites, and `pnpm test:migration-smoke` exercises the real `pnpm db:migrate` CLI against a temporary PostgreSQL container. `docs/compatibility/v0.1.0-migrations.json` pins the SHA-256 of every v0.1.0 migration so the baseline cannot be altered; future migrations must be appended, not rewritten. A `v0.1.0 → v0.2.0` upgrade regression rebuilds the pinned baseline, seeds data, runs the current migrations, and verifies the reconciled audit schema, readiness flipping from `MIGRATIONS_PENDING` to ready, data/foreign-key integrity, application behavior, and append-only triggers. `database.migrate()` reconciles hash gaps and fails closed if expected migrations remain unapplied.
4. **Breaking changes:** any incompatible API, SDK, configuration, or schema change must be marked under `Breaking` in `CHANGELOG.md`, added to the release notes, and released with an appropriate version bump.

## Recommended owner-side GitHub settings (not enforced)

The active `protect-main` ruleset enforces PR-only changes, deletion protection, and non-fast-forward protection, but has zero required status checks and zero required approvals. The PR #7 and PR #9 checks above passed without being required. The following remain recommendations, not active protections:

- Require these exact status checks: `verify`, `demo-ecommerce-e2e`, `Analyze (javascript-typescript)`, and `Analyze (actions)`. The last two are CodeQL **job** names; the CodeQL workflow run name is dynamic.
- Require at least one approving review, dismiss stale approvals on new pushes, and keep deletion, non-fast-forward, PR-only, and no-bypass rules active.
- Add a second maintainer with write access and update CODEOWNERS if independent review is required. Current CODEOWNERS is `* @MrUranium1`.
- Confirm secret scanning and push protection; enable non-provider patterns and validity checks if accepted by the owner.
- Confirm Dependabot security updates in addition to the committed version-update file.

See [`security/github-governance.md`](./security/github-governance.md) for the dated API evidence and exact commands, and `.github/pull_request_template.md` for the PR checklist.
