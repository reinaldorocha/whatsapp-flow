CREATE TABLE "campaign" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"device_id" text,
	"channel" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_detail" text,
	"subject" text,
	"body" text NOT NULL,
	"audience" jsonb NOT NULL,
	"only_prior_relationship" boolean DEFAULT true NOT NULL,
	"interval_min_seconds" integer DEFAULT 30 NOT NULL,
	"interval_max_seconds" integer DEFAULT 90 NOT NULL,
	"daily_limit" integer DEFAULT 50 NOT NULL,
	"daily_limit_growth" integer DEFAULT 10 NOT NULL,
	"allow_transactional_smtp" boolean DEFAULT false NOT NULL,
	"scheduled_at" timestamp,
	"started_at" timestamp,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_email_setting" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"provider_name" text,
	"host" text,
	"port" integer,
	"secure" boolean DEFAULT false NOT NULL,
	"user" text,
	"password_encrypted" text,
	"password_updated_at" timestamp,
	"from_address" text,
	"from_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_opt_out" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"channel" text NOT NULL,
	"destination" text NOT NULL,
	"contact_id" text,
	"source" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_recipient" (
	"id" text PRIMARY KEY NOT NULL,
	"campaign_id" text NOT NULL,
	"contact_id" text,
	"channel" text NOT NULL,
	"destination" text NOT NULL,
	"name" text,
	"status" text DEFAULT 'pendente' NOT NULL,
	"error" text,
	"provider_message_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp,
	"delivered_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_email_setting" ADD CONSTRAINT "campaign_email_setting_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_opt_out" ADD CONSTRAINT "campaign_opt_out_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_opt_out" ADD CONSTRAINT "campaign_opt_out_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipient" ADD CONSTRAINT "campaign_recipient_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_tenant_status_idx" ON "campaign" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "campaign_tenant_created_idx" ON "campaign" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "campaign_device_idx" ON "campaign" USING btree ("device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_email_setting_tenant_unique_idx" ON "campaign_email_setting" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_opt_out_tenant_channel_destination_unique_idx" ON "campaign_opt_out" USING btree ("tenant_id","channel","destination");--> statement-breakpoint
CREATE INDEX "campaign_opt_out_tenant_idx" ON "campaign_opt_out" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_recipient_campaign_destination_unique_idx" ON "campaign_recipient" USING btree ("campaign_id","destination");--> statement-breakpoint
CREATE INDEX "campaign_recipient_campaign_status_idx" ON "campaign_recipient" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "campaign_recipient_contact_idx" ON "campaign_recipient" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "campaign_recipient_sent_idx" ON "campaign_recipient" USING btree ("sent_at");