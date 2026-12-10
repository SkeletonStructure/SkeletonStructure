# Architecture records

This directory holds the repository's architecture documentation and accepted ADRs. The sibling `SkeletonStructure-blueprint` workspace was the authoritative design intent during bootstrap; it has not been imported here and is historical, not current implementation status. Current accepted decisions are the ADRs listed below and in the engineering skill's source-of-truth hierarchy.

Use `adr/0000-template.md` for new architectural decisions.

## Decision records

- [ADR 0001 — Explicit module registry](./adr/0001-explicit-module-registry.md)
- [ADR 0002 — API infrastructure boundary](./adr/0002-api-infrastructure-boundary.md)
- [ADR 0003 — Opaque sessions and authorization](./adr/0003-opaque-sessions-and-authz.md)
- [ADR 0004 — OpenAPI-derived thin SDK](./adr/0004-openapi-derived-thin-sdk.md)
- [ADR 0005 — Static M8 composition and early port ambiguity checks](./adr/0005-m8-static-composition-and-port-ambiguity.md)
- [ADR 0006 — Generic catalog extensions and immutable order snapshots](./adr/0006-generic-catalog-extensions-and-order-snapshots.md)
- [ADR 0007 — Demo-local cart and deferred payment seam](./adr/0007-demo-local-cart-and-deferred-payment-seam.md)
- [ADR 0008 — Replaceable rate-limit storage](./adr/0008-rate-limit-storage.md)
- [ADR 0009 — Persistent audit logging](./adr/0009-persistent-audit-logging.md)
- [ADR 0010 — Audit integrity](./adr/0010-audit-integrity.md)
- [ADR 0011 — Structured logging and request correlation](./adr/0011-structured-logging.md)
- [ADR 0012 — Security infrastructure failure behavior](./adr/0012-security-infrastructure-failure-behavior.md)
- [ADR 0013 — Reusable application runtime and opt-in migration readiness](./adr/0013-application-runtime-and-migration-readiness.md)
- [ADR 0014 — Operator-only backup and restore boundary](./adr/0014-backup-restore-operator-boundary.md)
- [ADR 0015 — Reusable engine capabilities](./adr/0015-reusable-engine-capabilities.md)
- [ADR 0016 — Generic payment intents and verified webhooks](./adr/0016-generic-payments-and-verified-webhooks.md)

ADRs 0008–0012 record M11 hardening merged through PR #7, ADR 0013 records M12 application runtime and opt-in migration readiness work merged through PR #9, and ADR 0014 records the M13 operator-only backup/restore boundary merged through PR #24. These are included in the post-`v0.1.0` baseline; none retroactively changes the historical `v0.1.0` release.

ADR 0015 records M14's additive jobs, email, storage, notifications, and audit-action capabilities. ADR 0016 records M14's optional generic payment-intent module and amends ADR 0007's payment deferral; the demo-local cart decision in ADR 0007 remains accepted. ADRs 0014–0016 are merged through PRs #24 and #26 and included in `v0.3.0`; they do not retroactively change the historical `v0.1.0` or `v0.2.0` records.
