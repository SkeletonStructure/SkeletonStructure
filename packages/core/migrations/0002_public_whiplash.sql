CREATE TABLE "core_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"queue" text NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"idempotency_key" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"lease_token" text,
	"last_error_code" text,
	"last_error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "core_jobs_state_check" CHECK ("core_jobs"."state" in ('pending', 'processing', 'succeeded', 'failed', 'dead')),
	CONSTRAINT "core_jobs_attempts_check" CHECK ("core_jobs"."attempts" >= 0),
	CONSTRAINT "core_jobs_max_attempts_check" CHECK ("core_jobs"."max_attempts" > 0 and "core_jobs"."max_attempts" <= 20)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "core_jobs_queue_idempotency_key_unique" ON "core_jobs" USING btree ("queue","idempotency_key");--> statement-breakpoint
CREATE INDEX "core_jobs_claim_idx" ON "core_jobs" USING btree ("queue","state","available_at");--> statement-breakpoint
CREATE INDEX "core_jobs_lease_idx" ON "core_jobs" USING btree ("lease_expires_at");