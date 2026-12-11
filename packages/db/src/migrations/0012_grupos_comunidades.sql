CREATE TYPE "public"."whatsapp_comunidade_papel" AS ENUM('dono', 'superadmin', 'admin', 'membro');--> statement-breakpoint
CREATE TABLE "grupo_comunidade_meta" (
	"id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"grupo_jid" text NOT NULL,
	"eh_comunidade" boolean DEFAULT false NOT NULL,
	"eh_grupo_avisos" boolean DEFAULT false NOT NULL,
	"comunidade_pai_jid" text,
	"somente_admins_enviam" boolean DEFAULT false NOT NULL,
	"somente_admins_editam" boolean DEFAULT false NOT NULL,
	"membros_adicionam" boolean DEFAULT false NOT NULL,
	"aprovacao_entrada" boolean DEFAULT false NOT NULL,
	"codigo_convite" text,
	"foto_url" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_comunidade" (
	"id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"jid" text NOT NULL,
	"nome" text NOT NULL,
	"descricao" text,
	"dono_jid" text,
	"total_participantes" integer DEFAULT 0 NOT NULL,
	"grupo_avisos_jid" text,
	"somente_admins_enviam" boolean DEFAULT false NOT NULL,
	"somente_admins_editam" boolean DEFAULT false NOT NULL,
	"membros_adicionam" boolean DEFAULT false NOT NULL,
	"aprovacao_entrada" boolean DEFAULT false NOT NULL,
	"codigo_convite" text,
	"eh_membro" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_comunidade_participante" (
	"id" text PRIMARY KEY NOT NULL,
	"comunidade_id" text NOT NULL,
	"jid" text NOT NULL,
	"nome" text,
	"papel" "whatsapp_comunidade_papel" DEFAULT 'membro' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_comunidade_subgrupo" (
	"id" text PRIMARY KEY NOT NULL,
	"comunidade_id" text NOT NULL,
	"grupo_jid" text NOT NULL,
	"nome" text NOT NULL,
	"total_participantes" integer,
	"dono_jid" text,
	"eh_grupo_avisos" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "grupo_comunidade_meta" ADD CONSTRAINT "grupo_comunidade_meta_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_comunidade" ADD CONSTRAINT "whatsapp_comunidade_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_comunidade_participante" ADD CONSTRAINT "whatsapp_comunidade_participante_comunidade_id_whatsapp_comunidade_id_fk" FOREIGN KEY ("comunidade_id") REFERENCES "public"."whatsapp_comunidade"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_comunidade_subgrupo" ADD CONSTRAINT "whatsapp_comunidade_subgrupo_comunidade_id_whatsapp_comunidade_id_fk" FOREIGN KEY ("comunidade_id") REFERENCES "public"."whatsapp_comunidade"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grupo_comunidade_meta_device_jid_unique_idx" ON "grupo_comunidade_meta" USING btree ("device_id","grupo_jid");--> statement-breakpoint
CREATE INDEX "grupo_comunidade_meta_device_idx" ON "grupo_comunidade_meta" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "grupo_comunidade_meta_pai_idx" ON "grupo_comunidade_meta" USING btree ("comunidade_pai_jid");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_comunidade_device_jid_unique_idx" ON "whatsapp_comunidade" USING btree ("device_id","jid");--> statement-breakpoint
CREATE INDEX "whatsapp_comunidade_device_idx" ON "whatsapp_comunidade" USING btree ("device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_comunidade_participante_unique_idx" ON "whatsapp_comunidade_participante" USING btree ("comunidade_id","jid");--> statement-breakpoint
CREATE INDEX "whatsapp_comunidade_participante_comunidade_idx" ON "whatsapp_comunidade_participante" USING btree ("comunidade_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_comunidade_subgrupo_unique_idx" ON "whatsapp_comunidade_subgrupo" USING btree ("comunidade_id","grupo_jid");--> statement-breakpoint
CREATE INDEX "whatsapp_comunidade_subgrupo_comunidade_idx" ON "whatsapp_comunidade_subgrupo" USING btree ("comunidade_id");