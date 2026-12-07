# Current state

This is a lightweight, dated snapshot of the SkeletonStructure foundation. It exists so a new session can orient quickly without reconstructing history. It is derived from the implementation; if it conflicts with current code, manifests, generated artifacts, tests, or CI, the repository wins.

Snapshot date: **2026-12-07**
Released baseline: **v0.2.0** (annotated tag `v0.2.0`); compatibility baseline: **v0.1.0** (`9d665ff3462cfc3b4f7adb7f96a2b95974f7ffff`)
Verified on 2026-12-07: GitHub `main` is `9e4c94041d463fa047c745830a7beae8fd61d140`, the merge of PR #19. M13 PR1 (#17) merged as `46a0fa9c0cf3c70130f9b3dd16f43ced46ba5f14`, PR2 (#18) as `7d86783f817511b28669ba4961835884030014f0`, and PR3 (#19) as `9e4c94041d463fa047c745830a7beae8fd61d140`. The combined M13 production-operations work (backup/recovery utility, deployment/observability guidance, and readiness assessment) is implemented on branch `task/m13-production-ops-readiness` from `9e4c940`; it is not merged. M11 and M12 remain included in `v0.2.0`; the `v0.1.0` tag remains the historical compatibility baseline. Historical refs `docs/skill-continuity-pr-workflow` at `557406bb7776b6e6ef5a7bd86ddc90bbe884ee49` and local QA `1111`/`dde23ba59df044ce766932ceeeeded5a8c6b2f05` remain preserved.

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
- M13 PR1–PR3 are merged: config URL/CORS validation at load, unused `SESSION_SECRET` removal, and hash-gap migration reconciliation with a real `v0.1.0 → v0.2.0` upgrade regression.
- The combined M13 production-operations work adds an operator-only `packages/backup` CLI (`backup`/`verify`/`restore`), a real PostgreSQL 16 backup/restore integration test, deployment/observability/backup/recovery docs, and a factual production-readiness assessment. It is implemented on `task/m13-production-ops-readiness` and is not merged.
- `v0.2.0` is the current release; `v0.1.0` remains the frozen compatibility and migration baseline.
- The active `protect-main` ruleset still enforces PR-only changes, deletion protection, and non-fast-forward protection, but requires zero status checks and zero approvals. No independent second maintainer is verified; PR #7 and PR #9 had no approving review.
- M1–M10, M9a, and the `v0.1.0` release are complete. M9b restaurant demo is **planned/deferred**, not started.
- Six shared modules exist: `users`, `auth`, `catalog`, `products`, `inventory`, `orders`. The demo cart is app-local.
- The public SDK is workspace/source distributed; it is not published to npm.
- The project is an early foundation and is **not** production-ready beyond the tested scope. `v0.2.0` does not remove the need for independent review, monitoring, or operator hardening.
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
