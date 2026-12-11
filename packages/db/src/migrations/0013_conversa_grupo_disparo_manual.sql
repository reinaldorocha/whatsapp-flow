CREATE TABLE "group_manual_broadcast" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"created_by_user_id" text,
	"status" text DEFAULT 'pendente' NOT NULL,
	"message_type" text DEFAULT 'text' NOT NULL,
	"text" text,
	"media_url" text,
	"file_name" text,
	"mimetype" text,
	"link_url" text,
	"link_title" text,
	"link_description" text,
	"mention_mode" text DEFAULT 'nenhuma' NOT NULL,
	"mention_jids" jsonb,
	"interval_min_seconds" integer DEFAULT 5 NOT NULL,
	"interval_max_seconds" integer DEFAULT 15 NOT NULL,
	"total_groups" integer DEFAULT 0 NOT NULL,
	"sent_groups" integer DEFAULT 0 NOT NULL,
	"failed_groups" integer DEFAULT 0 NOT NULL,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "group_manual_broadcast_recipient" (
	"id" text PRIMARY KEY NOT NULL,
	"broadcast_id" text NOT NULL,
	"group_id" text,
	"device_id" text,
	"group_jid" text NOT NULL,
	"group_subject" text,
	"status" text DEFAULT 'pendente' NOT NULL,
	"error" text,
	"provider_message_id" text,
	"inbox_message_id" text,
	"sent_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "group_sender_jid" text;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "group_sender_name" text;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "group_sender_phone" text;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "mentioned_jids" jsonb;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "mention_all" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "group_broadcast_id" text;--> statement-breakpoint
ALTER TABLE "group_manual_broadcast" ADD CONSTRAINT "group_manual_broadcast_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_manual_broadcast" ADD CONSTRAINT "group_manual_broadcast_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_manual_broadcast_recipient" ADD CONSTRAINT "group_manual_broadcast_recipient_broadcast_id_group_manual_broadcast_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "public"."group_manual_broadcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_manual_broadcast_recipient" ADD CONSTRAINT "group_manual_broadcast_recipient_group_id_chat_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."chat_group"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_manual_broadcast_recipient" ADD CONSTRAINT "group_manual_broadcast_recipient_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_manual_broadcast_tenant_idx" ON "group_manual_broadcast" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "group_manual_broadcast_tenant_created_idx" ON "group_manual_broadcast" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "group_manual_broadcast_status_idx" ON "group_manual_broadcast" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "group_manual_broadcast_recipient_unique_idx" ON "group_manual_broadcast_recipient" USING btree ("broadcast_id","device_id","group_jid");--> statement-breakpoint
CREATE INDEX "group_manual_broadcast_recipient_broadcast_idx" ON "group_manual_broadcast_recipient" USING btree ("broadcast_id");--> statement-breakpoint
CREATE INDEX "group_manual_broadcast_recipient_status_idx" ON "group_manual_broadcast_recipient" USING btree ("status");--> statement-breakpoint
ALTER TABLE "inbox_message" ADD CONSTRAINT "inbox_message_group_broadcast_id_group_manual_broadcast_id_fk" FOREIGN KEY ("group_broadcast_id") REFERENCES "public"."group_manual_broadcast"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_message_group_broadcast_idx" ON "inbox_message" USING btree ("group_broadcast_id");