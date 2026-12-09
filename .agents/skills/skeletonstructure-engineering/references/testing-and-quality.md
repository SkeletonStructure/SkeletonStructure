# Testing and quality

Counts below are from the M14 engine-capabilities verification pass on `task/engine-capabilities` on 2026-12-08. That work is on the unmerged branch, not merged or released. Re-run to confirm numbers after dependency or test changes. Locally, `pnpm install --frozen-lockfile`, `pnpm typecheck`, the SDK/example TypeScript build, `pnpm lint` (375 files), all four Vitest layers, the full Vitest suite, the migration smoke test, OpenAPI/SDK checks, demo artifact checks, the demo production build, the Playwright demo happy path, and config-reference regeneration passed. `pnpm audit --audit-level=high` still reports the same eight pre-existing dev/transitive advisories (5 moderate, 2 high, 1 critical) from `testcontainers > archiver > archiver-utils > glob > foreground-child > cross-spawn`; `pnpm audit --prod` is clean. PR #26 CI on 2026-12-09 passed CodeQL, both Analyze jobs, and demo E2E; `verify` passed every step except that same dependency audit. M13 PR4's `verify` check failed at that audit step while its other four checks passed, and post-merge `CI` at `6d8e60e` failed for the same pre-existing reason. PR #9's five checks and two post-merge runs at `9f14557` passed. M11's final pass at `b09356f`, PR #7's five checks, and two post-merge runs at `b399a21` also passed. See [`../../../../docs/quality-assurance.md`](../../../../docs/quality-assurance.md) for GitHub and local evidence.

## Test layers

| Layer           | Command                        |             Snapshot | Purpose                                                                                                                                                                                                                                                                                        | Docker?                                         |
| --------------- | ------------------------------ | -------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Unit            | `pnpm test:unit`               | 27 files / 189 cases | Pure config, registry, API helpers, rate-limit stores, redaction/logging, lifecycle/shutdown, security primitives, backup redaction/URL/manifest utilities, module/service logic, migration hash derivation, job worker retry/stop, email adapters, storage validation.                        | No                                              |
| Integration     | `pnpm test:integration`        |  20 files / 83 cases | Fastify `inject` and/or real PostgreSQL flows across core, audit, auth, users, catalog, products, inventory, orders, notifications, payments, composition, migration preflight, basic-app starter, startup cleanup, worker start/stop, demo checkout, and PostgreSQL 16 backup/verify/restore. | Mostly yes; a few core API files use a fake DB. |
| Contract        | `pnpm test:contract`           |   5 files / 16 cases | Public SDK boundaries, generated operation aliases, module port/route/permission/OpenAPI contracts.                                                                                                                                                                                            | No                                              |
| Regression      | `pnpm test:regression`         |  10 files / 31 cases | Previously fixed failures and invariants: API surface, artifacts, migrations, CSRF/reset replay, idempotency, linear parsing, SDK runtime, audit and failure paths.                                                                                                                            | Several files.                                  |
| Full Vitest     | `pnpm test`                    | 62 files / 319 cases | Convenience run across package tests, app/template integration, and root regressions; excludes Playwright.                                                                                                                                                                                     | Same as layers.                                 |
| Browser E2E     | `pnpm demo:ecommerce:test:e2e` |      1 spec / 1 case | Browser login → browse → cart add/remove → checkout → order history.                                                                                                                                                                                                                           | Yes: PostgreSQL container + Chromium.           |
| Migration smoke | `pnpm test:migration-smoke`    |      1 file / 1 case | Real `pnpm db:migrate` against a temporary PostgreSQL container, then no-op re-run.                                                                                                                                                                                                            | Yes                                             |

Docker-backed tests use Testcontainers `postgres:16-alpine` with development credentials. Playwright uses API port `3000` and Vite port `5173`, with `reuseExistingServer: false`; verify those ports are free before running and do not kill unrelated processes.

## Commands

Minimum local gate:

```bash
pnpm run ci
```

This runs typecheck, lint, full Vitest, SDK check, demo OpenAPI check, and demo client check. It is shorter than CI.

Full PR-level gate:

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

`pnpm ci` is wrong: it invokes pnpm's built-in command and fails. Use `pnpm run ci`.

## Tooling

- Node `>=22`; pnpm `10.34.9` pinned by `packageManager`. CI uses Node `24.x`.
- TypeScript builds project references with `tsc -b --pretty false`.
- Biome is authoritative for lint/format: `biome check .`; `pnpm format` applies formatting.
- Vitest layer configs are root-level: `vitest.unit.config.ts`, `vitest.integration.config.ts`, `vitest.contract.config.ts`, `vitest.regression.config.ts`; root config is `vitest.config.ts`.
- Playwright config lives in `apps/demo-ecommerce/playwright.config.ts`; CI installs Chromium with `--with-deps`.

## Generated artifact checks

| Artifact                                               | Check                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------- |
| `openapi/openapi.json`                                 | `pnpm openapi:check`                                                   |
| `packages/sdk/generated/api.ts`                        | `pnpm sdk:check`                                                       |
| `apps/demo-ecommerce/openapi/demo-openapi.json`        | `pnpm demo:ecommerce:openapi:check`                                    |
| `apps/demo-ecommerce/src/web/demo-client.generated.ts` | `pnpm demo:ecommerce:client:check`                                     |
| `docs/config/reference.md`                             | `pnpm config:docs && git diff --exit-code -- docs/config/reference.md` |

Never hand-edit generated artifacts. Change the source, regenerate with the documented script, and verify drift checks.

## CI workflow

`.github/workflows/ci.yml` triggers on every pull request and push to `main`, with `permissions: contents: read`, SHA-pinned actions, no workflow secrets, and two jobs:

- `verify`: frozen install, typecheck, SDK/example typecheck, lint, OpenAPI/SDK/demo artifact checks, all four Vitest layers, migration smoke, demo build, config docs drift, `pnpm audit --audit-level=high`.
- `demo-ecommerce-e2e`: frozen install, Playwright Chromium install, `pnpm demo:ecommerce:test:e2e`.

Remote `main` retained these steps after Dependabot bumped action versions.

## Compatibility and migration gates

- `docs/compatibility/v0.1.0-operations.json` freezes paths, operations, required parameters/body fields, and response codes.
- `docs/compatibility/v0.1.0-allowlist.json` is currently empty. Keys are `/v1/path:method` or a bare path; new operations are not breaks and response body schemas are not frozen.
- `docs/compatibility/v0.1.0-migrations.json` pins SHA-256 hashes of all v0.1.0 migration files.
- Migration safety regression recursively discovers SQL files, requires them under `migrations/`, rejects destructive DDL, and preserves uniqueness/ownership constraints.
- Fresh migration and no-op re-run are covered by integration and regression tests.
- Breaking API/SDK/config/schema changes require a `Breaking` changelog entry, release notes, and a version bump.

## Security checks

- `pnpm audit --audit-level=high` on 2026-12-07 reports 8 dev/transitive advisories (5 moderate, 2 high, 1 critical) from `testcontainers > archiver > archiver-utils > glob > foreground-child > cross-spawn`; `pnpm audit --prod --audit-level=high` is clean. The same `cross-spawn@7.0.6` was already on `main`, so this is a pre-existing gate failure, not an M13 PR4 regression. Re-run after dependency changes; no audit output is committed.
- CodeQL default setup is outside the repository. GitHub/API state re-queried after PR #7 on 2026-11-27 (re-query before relying on it):
  - #1–#3 `js/polynomial-redos` — **fixed** after PR #1.
  - #4–#5 `js/missing-rate-limiting` in `packages/core/src/api/server.ts` — **fixed** at 2026-11-27T11:05:45Z after PR #7; the merged source registers the limiter before the authorization/CSRF hooks with `skipOnError: false`, and no alert was dismissed.
  - Alert evidence and exact commands are in `docs/quality-assurance.md` and `docs/security/github-governance.md`.

## Verification discipline

- Run the smallest relevant gate first, then the full gate when the change affects shared infrastructure.
- Capture actual output; do not paraphrase failure as success.
- If Docker, network, or a required tool is unavailable, state the limitation explicitly.
- A passing shortcut is not evidence that CI-equivalent checks ran.
- Keep tests independent; prefer real Fastify/PostgreSQL behavior when infrastructure semantics matter.
