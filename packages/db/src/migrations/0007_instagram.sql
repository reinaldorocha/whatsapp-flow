ALTER TYPE "public"."contact_source" ADD VALUE 'instagram';--> statement-breakpoint
ALTER TYPE "public"."device_provider" ADD VALUE 'instagram';--> statement-breakpoint
ALTER TYPE "public"."trigger_type" ADD VALUE 'instagram';--> statement-breakpoint
CREATE TABLE "instagram_account" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"device_id" text NOT NULL,
	"ig_user_id" text NOT NULL,
	"username" text NOT NULL,
	"name" text,
	"profile_picture_url" text,
	"access_token_encrypted" text NOT NULL,
	"token_expires_at" timestamp,
	"last_token_refresh_at" timestamp,
	"webhook_subscribed_at" timestamp,
	"status" text DEFAULT 'conectada' NOT NULL,
	"last_error" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_contact" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"unified_contact_id" text,
	"igsid" text NOT NULL,
	"username" text,
	"name" text,
	"profile_picture_url" text,
	"follower_count" integer,
	"is_follower" boolean,
	"is_business_follow_user" boolean,
	"follower_checked_at" timestamp,
	"opt_out" boolean DEFAULT false NOT NULL,
	"last_flow_id" text,
	"last_interaction_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_event" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text,
	"event_type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"igsid" text,
	"username" text,
	"comment_id" text,
	"media_id" text,
	"text" text,
	"payload" jsonb DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'recebido' NOT NULL,
	"result_detail" text,
	"flow_id" text,
	"execution_log_id" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "instagram_account" ADD CONSTRAINT "instagram_account_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_account" ADD CONSTRAINT "instagram_account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_account" ADD CONSTRAINT "instagram_account_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_contact" ADD CONSTRAINT "instagram_contact_account_id_instagram_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."instagram_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_contact" ADD CONSTRAINT "instagram_contact_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_contact" ADD CONSTRAINT "instagram_contact_unified_contact_id_contact_id_fk" FOREIGN KEY ("unified_contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_contact" ADD CONSTRAINT "instagram_contact_last_flow_id_flow_id_fk" FOREIGN KEY ("last_flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_event" ADD CONSTRAINT "instagram_event_account_id_instagram_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."instagram_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_event" ADD CONSTRAINT "instagram_event_flow_id_flow_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_event" ADD CONSTRAINT "instagram_event_execution_log_id_flow_execution_log_id_fk" FOREIGN KEY ("execution_log_id") REFERENCES "public"."flow_execution_log"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_account_ig_user_unique_idx" ON "instagram_account" USING btree ("ig_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_account_device_unique_idx" ON "instagram_account" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "instagram_account_tenant_idx" ON "instagram_account" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_contact_account_igsid_unique_idx" ON "instagram_contact" USING btree ("account_id","igsid");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_contact_contact_unique_idx" ON "instagram_contact" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "instagram_contact_unified_idx" ON "instagram_contact" USING btree ("unified_contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_event_dedupe_unique_idx" ON "instagram_event" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "instagram_event_account_created_idx" ON "instagram_event" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "instagram_event_status_idx" ON "instagram_event" USING btree ("status");