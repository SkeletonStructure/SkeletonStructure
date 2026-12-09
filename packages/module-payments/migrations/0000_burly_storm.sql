CREATE TABLE "payments_payment_intents" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_ref" text NOT NULL,
	"reference" text NOT NULL,
	"provider" text NOT NULL,
	"amount" integer NOT NULL,
	"currency" char(3) NOT NULL,
	"status" text DEFAULT 'requires_payment' NOT NULL,
	"provider_reference" text,
	"idempotency_key" text,
	"request_hash" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"failure_code" text,
	"failure_message" text,
	"canceled_at" timestamp with time zone,
	"succeeded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_payment_intents_amount_check" CHECK ("payments_payment_intents"."amount" > 0),
	CONSTRAINT "payments_payment_intents_status_check" CHECK ("payments_payment_intents"."status" in ('requires_payment', 'processing', 'succeeded', 'canceled', 'failed')),
	CONSTRAINT "payments_payment_intents_currency_check" CHECK ("payments_payment_intents"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "payments_payment_intents_metadata_check" CHECK (jsonb_typeof("payments_payment_intents"."metadata") = 'object')
);
--> statement-breakpoint
CREATE TABLE "payments_webhook_events" (
	"provider_event_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"provider_reference" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_payment_intents_owner_idempotency_key_unique" ON "payments_payment_intents" USING btree ("owner_ref","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_payment_intents_provider_reference_unique" ON "payments_payment_intents" USING btree ("provider_reference");--> statement-breakpoint
CREATE INDEX "payments_payment_intents_owner_created_idx" ON "payments_payment_intents" USING btree ("owner_ref","created_at","id");--> statement-breakpoint
CREATE INDEX "payments_payment_intents_reference_idx" ON "payments_payment_intents" USING btree ("reference");