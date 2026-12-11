ALTER TYPE "public"."contact_source" ADD VALUE 'importacao';--> statement-breakpoint
ALTER TYPE "public"."contact_source" ADD VALUE 'getfy';--> statement-breakpoint
CREATE TABLE "getfy_event_flow" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"event" text NOT NULL,
	"flow_id" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "getfy_received_event" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"event" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"order_id" text,
	"contact_phone" text,
	"contact_email" text,
	"summary" jsonb DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'recebido' NOT NULL,
	"result_detail" text,
	"flow_id" text,
	"device_id" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD CONSTRAINT "getfy_event_flow_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD CONSTRAINT "getfy_event_flow_flow_id_flow_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flow"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "getfy_received_event" ADD CONSTRAINT "getfy_received_event_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "getfy_received_event" ADD CONSTRAINT "getfy_received_event_flow_id_flow_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "getfy_received_event" ADD CONSTRAINT "getfy_received_event_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "getfy_event_flow_tenant_event_unique_idx" ON "getfy_event_flow" USING btree ("tenant_id","event");--> statement-breakpoint
CREATE INDEX "getfy_event_flow_flow_idx" ON "getfy_event_flow" USING btree ("flow_id");--> statement-breakpoint
CREATE UNIQUE INDEX "getfy_received_event_tenant_dedupe_unique_idx" ON "getfy_received_event" USING btree ("tenant_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "getfy_received_event_tenant_created_idx" ON "getfy_received_event" USING btree ("tenant_id","created_at");