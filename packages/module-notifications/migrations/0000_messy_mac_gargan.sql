CREATE TABLE "notifications_notifications" (
	"id" text PRIMARY KEY NOT NULL,
	"recipient_ref" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dedupe_key" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_notifications_kind_check" CHECK ("notifications_notifications"."kind" ~ '^[a-z][a-z0-9_.-]{0,63}$'),
	CONSTRAINT "notifications_notifications_title_check" CHECK (char_length("notifications_notifications"."title") between 1 and 200),
	CONSTRAINT "notifications_notifications_body_check" CHECK (char_length("notifications_notifications"."body") <= 4000),
	CONSTRAINT "notifications_notifications_data_check" CHECK (jsonb_typeof("notifications_notifications"."data") = 'object')
);
--> statement-breakpoint
CREATE INDEX "notifications_recipient_created_idx" ON "notifications_notifications" USING btree ("recipient_ref","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_recipient_dedupe_unique" ON "notifications_notifications" USING btree ("recipient_ref","dedupe_key");