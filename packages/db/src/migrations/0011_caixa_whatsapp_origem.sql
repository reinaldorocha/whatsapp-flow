ALTER TABLE "inbox_message" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "sent_by_user_id" text;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "flow_id" text;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD CONSTRAINT "inbox_message_sent_by_user_id_user_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD CONSTRAINT "inbox_message_flow_id_flow_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flow"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_message_thread_created_idx" ON "inbox_message" USING btree ("thread_id","created_at");