CREATE TABLE "contact_automation_pause" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"paused_until" timestamp,
	"reason" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"paused_by_user_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_account_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"default_flow_id" text,
	"default_flow_enabled" boolean DEFAULT false NOT NULL,
	"opt_in_flow_id" text,
	"opt_out_flow_id" text,
	"opt_out_words" jsonb DEFAULT '[]' NOT NULL,
	"opt_in_words" jsonb DEFAULT '[]' NOT NULL,
	"use_default_opt_words" boolean DEFAULT true NOT NULL,
	"opt_out_reply" text,
	"opt_in_reply" text,
	"persistent_menu" jsonb DEFAULT '[]' NOT NULL,
	"ice_breakers" jsonb DEFAULT '[]' NOT NULL,
	"menu_published_at" timestamp,
	"ice_breakers_published_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_public_page_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"display_name" text,
	"contact_email" text,
	"privacy_extra" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_publication" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"account_id" text NOT NULL,
	"kind" text NOT NULL,
	"caption" text,
	"media_items" jsonb DEFAULT '[]' NOT NULL,
	"status" text DEFAULT 'agendada' NOT NULL,
	"scheduled_at" timestamp,
	"published_at" timestamp,
	"container_id" text,
	"media_id" text,
	"permalink" text,
	"error" text,
	"created_by_user_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact_automation_pause" ADD CONSTRAINT "contact_automation_pause_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_automation_pause" ADD CONSTRAINT "contact_automation_pause_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_automation_pause" ADD CONSTRAINT "contact_automation_pause_paused_by_user_id_user_id_fk" FOREIGN KEY ("paused_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_account_settings" ADD CONSTRAINT "instagram_account_settings_account_id_instagram_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."instagram_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_account_settings" ADD CONSTRAINT "instagram_account_settings_default_flow_id_flow_id_fk" FOREIGN KEY ("default_flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_account_settings" ADD CONSTRAINT "instagram_account_settings_opt_in_flow_id_flow_id_fk" FOREIGN KEY ("opt_in_flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_account_settings" ADD CONSTRAINT "instagram_account_settings_opt_out_flow_id_flow_id_fk" FOREIGN KEY ("opt_out_flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_public_page_settings" ADD CONSTRAINT "instagram_public_page_settings_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_publication" ADD CONSTRAINT "instagram_publication_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_publication" ADD CONSTRAINT "instagram_publication_account_id_instagram_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."instagram_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_publication" ADD CONSTRAINT "instagram_publication_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contact_automation_pause_contact_unique_idx" ON "contact_automation_pause" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "contact_automation_pause_tenant_idx" ON "contact_automation_pause" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "contact_automation_pause_until_idx" ON "contact_automation_pause" USING btree ("paused_until");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_account_settings_account_unique_idx" ON "instagram_account_settings" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "instagram_public_page_settings_tenant_unique_idx" ON "instagram_public_page_settings" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "instagram_publication_account_idx" ON "instagram_publication" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "instagram_publication_status_schedule_idx" ON "instagram_publication" USING btree ("status","scheduled_at");