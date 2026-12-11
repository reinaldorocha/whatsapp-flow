DROP INDEX "getfy_event_flow_tenant_event_unique_idx";--> statement-breakpoint
ALTER TABLE "flow_execution_log" ADD COLUMN "variables" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD COLUMN "product_id" text;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD COLUMN "offer_id" text;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD COLUMN "product_name_contains" text;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD COLUMN "offer_name_contains" text;--> statement-breakpoint
ALTER TABLE "getfy_event_flow" ADD COLUMN "priority" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "getfy_event_flow_tenant_event_idx" ON "getfy_event_flow" USING btree ("tenant_id","event");--> statement-breakpoint
CREATE UNIQUE INDEX "getfy_event_flow_regra_unique_idx" ON "getfy_event_flow" ("tenant_id","event","flow_id",COALESCE("product_id",''),COALESCE("offer_id",''),COALESCE(lower("product_name_contains"),''),COALESCE(lower("offer_name_contains"),''));
