# ADR 0016 — Generic payment intents and verified webhooks

- Date: 2026-12-08
- Status: accepted
- Milestone: M14 — reusable engine capabilities

## Context

ADR 0007 intentionally deferred payment because the M9a demonstration only
needed to prove the order confirmation seam. Applications still need a
provider-agnostic place to represent a payment attempt, cancel it, and react to
signed provider events without making the foundation own order state, card
data, or a specific processor.

The foundation must also avoid implying that a payment integration is complete.
Provider choice, checkout UI, card handling, reconciliation, refunds, and
dispute handling remain application or provider responsibilities.

## Decision

1. **Payments are a separate experimental module**, not core:
   `@skeletonstructure/module-payments`. It owns additive
   `payments_payment_intents` and `payments_webhook_events` tables.
2. **The unit of record is a generic payment intent.** It stores an opaque
   owner reference, an application reference, a provider label, an integer
   amount in minor units, an ISO 4217 currency, metadata, an optional
   idempotency key, and a status from `requires_payment`, `processing`,
   `succeeded`, `canceled`, or `failed`. It deliberately stores no card data, no
   order status, and no provider SDK objects or raw requests.
3. **The HTTP surface is owner-scoped and minimal.** Authenticated principals
   can create an intent, read/list their own intents, and cancel an intent while
   it is not terminal. Creation supports an idempotency key; reuse with a
   different request hash is rejected. Non-owners receive `404`. No
   cross-principal or admin payment permission is added.
4. **Providers are an application-supplied port.** `PaymentProviderPort`
   creates and cancels intents by provider reference. The foundation ships no
   provider SDK, no default remote client, no card collection, and no default
   network path. A provider failure marks the local intent failed with a safe
   code and does not leak provider error text.
5. **Webhook handling is a verified service method, not a shared route.** The
   module exports `handleWebhook({ rawBody, signature, timestamp })`. It
   verifies an HMAC-SHA256 digest over `${timestamp}.${rawBody}` in constant
   time, rejects timestamps outside the configured tolerance (default 300
   seconds), validates a small event payload, deduplicates provider event ids,
   and applies status transitions while refusing to overwrite terminal states.
   Applications own the webhook HTTP route and must capture the exact raw body
   before JSON parsing. Core does not add a raw-body parser or webhook route.
6. **Cancellation and webhook application are local state transitions.** A
   cancel request may call the provider before updating the local row; that
   provider call and the database update are not one distributed transaction.
   Webhook events are recorded without storing raw payloads.
7. **Refunds are out of scope for this phase.** There is no refund endpoint,
   refund status, order-status mutation, inventory release, or automatic
   fulfillment.
8. **ADR 0007's payment deferral is superseded by this record.** ADR 0007's
   demo-local cart decision remains accepted. The e-commerce demonstration does
   not adopt payments in this change.

## Alternatives considered

1. **Keep payment deferred with no generic seam.** Rejected: applications would
   each invent incompatible intent semantics, idempotency, and webhook
   verification, while the foundation already exposes orders as the natural
   reference point.
2. **Make payments part of core.** Rejected: payment is a domain capability
   with tables, permissions, and routes; it belongs in an optional module.
3. **Model order status or fulfillment in the module.** Rejected: orders stay
   application/domain-owned and the payment module must not couple to order
   internals.
4. **Ship a specific provider SDK and webhook route.** Rejected: it creates an
   unrequested dependency, a default network path, and a public endpoint the
   foundation cannot authorize uniformly.
5. **Implement refunds and cancellation accounting now.** Rejected: refunds
   need provider-specific reconciliation and were explicitly deferred.
6. **Trust a parsed body or a provider-specific signature header.** Rejected:
   raw bytes are required for signature correctness, and the service stays
   provider-agnostic by accepting an explicit signature value.

## Consequences

- Applications get a tested, provider-agnostic intent model, owner checks,
  idempotent creation, cancellation, and webhook verification without adopting
  a processor.
- Applications must supply the provider port, the webhook secret, the public
  webhook route, raw-body capture, and any fulfillment or order-status update.
- The module cannot guarantee provider/database atomicity. A cancel or create
  that fails between the provider and the database may need application
  reconciliation; monotonic terminal-state protection prevents a late event
  from regressing a succeeded, canceled, or failed intent.
- Webhook event ids are deduplicated, but unverifiable or unknown-reference
  events are not a delivery queue. Applications should monitor ignored and
  duplicate outcomes.
- No card data enters the foundation, reducing PCI scope, but the application
  and provider remain responsible for compliance, checkout security, fraud,
  refunds, disputes, and reconciliation.
- New public payment routes require regenerated OpenAPI and SDK artifacts. The
  demo flow is unchanged.

## Verification

Unit tests cover intent validation, idempotency, ownership, cancellation
rules, webhook signature/timestamp rejection, payload validation, dedupe, and
terminal-state protection. PostgreSQL integration tests cover create/list/get,
idempotent replay and conflict, provider port success/failure, owner isolation,
cancellation, signed webhook application, duplicate events, ignored unknown
references, and route response shapes. OpenAPI and SDK drift checks cover the
public payment routes.
