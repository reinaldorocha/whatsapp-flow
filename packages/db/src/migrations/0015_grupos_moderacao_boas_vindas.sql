ALTER TYPE "public"."trigger_type" ADD VALUE 'group';--> statement-breakpoint
CREATE TABLE "group_automation_setting" (
	"id" text PRIMARY KEY NOT NULL,
	"group_id" text NOT NULL,
	"device_id" text NOT NULL,
	"welcome_enabled" boolean DEFAULT false NOT NULL,
	"welcome_group_message" text,
	"welcome_dm_message" text,
	"moderation_enabled" boolean DEFAULT false NOT NULL,
	"block_links" boolean DEFAULT true NOT NULL,
	"forbidden_words" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warn_in_group" boolean DEFAULT true NOT NULL,
	"warn_message" text,
	"remove_repeat_offender" boolean DEFAULT false NOT NULL,
	"repeat_threshold" integer DEFAULT 3 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_moderation_log" (
	"id" text PRIMARY KEY NOT NULL,
	"group_id" text NOT NULL,
	"device_id" text NOT NULL,
	"participant_jid" text,
	"participant_number" text,
	"participant_name" text,
	"provider_message_id" text,
	"reason" text NOT NULL,
	"matched" text,
	"action" text NOT NULL,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "group_automation_setting" ADD CONSTRAINT "group_automation_setting_group_id_chat_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."chat_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_automation_setting" ADD CONSTRAINT "group_automation_setting_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_moderation_log" ADD CONSTRAINT "group_moderation_log_group_id_chat_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."chat_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_moderation_log" ADD CONSTRAINT "group_moderation_log_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "group_automation_setting_group_unique_idx" ON "group_automation_setting" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "group_automation_setting_device_idx" ON "group_automation_setting" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "group_moderation_log_group_created_idx" ON "group_moderation_log" USING btree ("group_id","created_at");--> statement-breakpoint
CREATE INDEX "group_moderation_log_participant_idx" ON "group_moderation_log" USING btree ("group_id","participant_jid");