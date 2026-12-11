CREATE TABLE "group_message_schedule" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"device_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'ativa' NOT NULL,
	"message_type" text DEFAULT 'texto' NOT NULL,
	"body" text NOT NULL,
	"media_url" text,
	"audience" jsonb NOT NULL,
	"frequency" text DEFAULT 'avulso' NOT NULL,
	"time_of_day" text,
	"week_days" jsonb,
	"month_day" integer,
	"timezone" text DEFAULT 'America/Fortaleza' NOT NULL,
	"scheduled_at" timestamp,
	"ends_at" timestamp,
	"next_run_at" timestamp,
	"last_run_at" timestamp,
	"interval_min_seconds" integer DEFAULT 10 NOT NULL,
	"interval_max_seconds" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_message_schedule_run" (
	"id" text PRIMARY KEY NOT NULL,
	"schedule_id" text NOT NULL,
	"scheduled_for" timestamp NOT NULL,
	"status" text DEFAULT 'executando' NOT NULL,
	"total_groups" integer DEFAULT 0 NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_message_schedule_run_target" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"group_id" text,
	"jid" text NOT NULL,
	"group_name" text,
	"status" text DEFAULT 'enviado' NOT NULL,
	"error" text,
	"provider_message_id" text,
	"sent_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "message_type" text DEFAULT 'texto' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "media_url" text;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD COLUMN "group_id" text;--> statement-breakpoint
ALTER TABLE "group_message_schedule" ADD CONSTRAINT "group_message_schedule_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_message_schedule" ADD CONSTRAINT "group_message_schedule_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_message_schedule" ADD CONSTRAINT "group_message_schedule_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_message_schedule_run" ADD CONSTRAINT "group_message_schedule_run_schedule_id_group_message_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."group_message_schedule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_message_schedule_run_target" ADD CONSTRAINT "group_message_schedule_run_target_run_id_group_message_schedule_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."group_message_schedule_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_message_schedule_run_target" ADD CONSTRAINT "group_message_schedule_run_target_group_id_chat_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."chat_group"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_message_schedule_tenant_status_idx" ON "group_message_schedule" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "group_message_schedule_due_idx" ON "group_message_schedule" USING btree ("status","next_run_at");--> statement-breakpoint
CREATE INDEX "group_message_schedule_device_idx" ON "group_message_schedule" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "group_message_schedule_run_schedule_idx" ON "group_message_schedule_run" USING btree ("schedule_id","created_at");--> statement-breakpoint
CREATE INDEX "group_message_schedule_run_target_run_idx" ON "group_message_schedule_run_target" USING btree ("run_id","status");--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_group_id_chat_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."chat_group"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_recipient_group_idx" ON "campaign_recipient" USING btree ("group_id");