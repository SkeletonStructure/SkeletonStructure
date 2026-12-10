# Current state

This is a lightweight, dated snapshot of the SkeletonStructure foundation. It exists so a new session can orient quickly without reconstructing history. It is derived from the implementation; if it conflicts with current code, manifests, generated artifacts, tests, or CI, the repository wins.

Snapshot date: **2026-12-10**
Released baseline: **v0.3.0** (annotated tag `v0.3.0`; release prepared from merged `main`); previous release: **v0.2.0**; compatibility baseline: **v0.1.0** (`9d665ff3462cfc3b4f7adb7f96a2b95974f7ffff`)
Verified on 2026-12-10: GitHub `main` is `0c316061e469e66f8c49631690df4e504a44971c`, the merge of M14 PR #26. M13 PR1 (#17) merged as `46a0fa9c0cf3c70130f9b3dd16f43ced46ba5f14`, PR2 (#18) as `7d86783f817511b28669ba4961835884030014f0`, PR3 (#19) as `9e4c94041d463fa047c745830a7beae8fd61d140`, and PR4 (#24) merged as `9e6401e8a23129cd6294d0205a6afeeae621b5eb`. M11, M12, the M13 production-operations work (backup/recovery utility, deployment/observability guidance, and readiness assessment), and M14 reusable engine capabilities are on `main` and included in `v0.3.0`. `v0.1.0` remains the historical compatibility baseline. Historical refs `docs/skill-continuity-pr-workflow` at `557406bb7776b6e6ef5a7bd86ddc90bbe884ee49` and local QA `1111`/`dde23ba59df044ce766932ceeeeded5a8c6b2f05` remain preserved.

## Refresh before relying on this snapshot

```bash
git status --short --branch
git rev-parse HEAD
git log --oneline --decorate -20
git diff
git ls-remote --heads origin
```

When GitHub is available and the task depends on external state, also check `gh pr view`, `gh run list`, and CodeQL/alert state. Do not treat a local tracking ref as current upstream.

Then verify the relevant implementation directly. For a capability inventory, start with [feature-inventory.md](feature-inventory.md); for milestone history, use [roadmap.md](roadmap.md).

## Current status

- M11 security and operational hardening is merged through PR #7: governance cleanup, shared rate-limit storage seam, persistent audit events, structured logging, graceful shutdown, and failure-path regressions.
- M12 application runtime work is merged on `main` through PR #9: shared startup/migration helpers, `templates/basic-app`, opt-in migration readiness, and ADR 0013.
- M13 PR1–PR4 are merged: config URL/CORS validation at load, unused `SESSION_SECRET` removal, hash-gap migration reconciliation with a real `v0.1.0 → v0.2.0` upgrade regression, and the operator-only backup/recovery CLI with deployment/observability/readiness documentation (PR #24).
- M14 is merged through PR #26 as `0c316061e469e66f8c49631690df4e504a44971c` and included in `v0.3.0`. ADR 0015 adds PostgreSQL-backed at-least-once jobs and an optional in-process worker under `@skeletonstructure/core/jobs`, canonical email adapters under `@skeletonstructure/core/email` (console, memory, explicit HTTP relay; no SMTP dependency), object-storage adapters under `@skeletonstructure/core/storage` (memory/local; no shared upload routes), an experimental principal-scoped notifications module, namespaced audit actions, and optional worker startup/shutdown in `startApplication()`.
- M14 also adds ADR 0016 generic payments: an experimental `module-payments` with owner-scoped idempotent payment intents, read/list/cancel, an application-supplied provider port, and HMAC-SHA256 signature-verified `handleWebhook()` for application-owned webhook routes. Refunds and order-status mutation remain out of scope. ADR 0007's payment deferral is amended; its demo-local cart decision remains accepted.
- PR #26 CI on 2026-12-09 passed CodeQL, both Analyze jobs, and demo E2E; `verify` passed every step except the then-pre-existing dependency audit (eight dev/transitive advisories). On 2026-12-10 the repository audit was cleared with targeted root `pnpm.overrides` for the drizzle-kit esbuild pin and the Testcontainers `archiver-utils` glob chain; both full and production audits now report no known vulnerabilities. This is post-`v0.3.0` and does not change the released tag.
- `v0.3.0` is the current release; `v0.2.0` is the previous release and `v0.1.0` remains the frozen compatibility and migration baseline. The M13/M14 capabilities are additive.
- The active `protect-main` ruleset still enforces PR-only changes, deletion protection, and non-fast-forward protection, but requires zero status checks and zero approvals. No independent second maintainer is verified; PR #7 and PR #9 had no approving review.
- M1–M10, M9a, and the `v0.1.0` release are complete. M9b restaurant demo is **planned/deferred**, not started.
- Eight shared modules exist: `users`, `auth`, `catalog`, `products`, `inventory`, `orders`, `notifications`, `payments`. The demo cart is app-local; the demo does not adopt notifications or payments.
- The public SDK is workspace/source distributed; it is not published to npm.
- The project is an early foundation and is **not** production-ready beyond the tested scope. `v0.3.0` does not remove the need for independent review, monitoring, or operator hardening.
- No Orgo implementation or reference was found. The local bookstore workspace is the concrete dependent-application example, but it is not upstream-documented.
- The website is a separate repository; backend work must not rewrite it.

## How to use this file

- Use it as orientation, not as proof. Confirm claims in source before acting.
- Keep it short. Longer explanations belong in [architecture.md](architecture.md), [roadmap.md](roadmap.md), [security.md](security.md), or [known-limitations.md](known-limitations.md).
- Update it in the same change when project status, release baseline, active milestone, remote state, or major capability status changes.

## Update protocol

When implementation changes, update this file and [feature-inventory.md](feature-inventory.md), then update whichever of these are affected:

- [architecture.md](architecture.md) — structure, module graph, API, DB, config, SDK behavior.
- [security.md](security.md) — auth, authz, CSRF, secrets, validation, rate limits.
- [testing-and-quality.md](testing-and-quality.md) — test layers, commands, CI, artifact checks.
- [known-limitations.md](known-limitations.md) — new or resolved gotchas.
- [roadmap.md](roadmap.md) — completed, active, deferred, or blocked work.
- [architectural-decisions.md](architectural-decisions.md) — accepted, superseded, or newly rejected decisions.
- Project docs, changelog, and release notes as appropriate.

Never rewrite the long-term vision or established principles here. Those belong to human-authorized decisions.
