CREATE TABLE "sorties_economat" (
	"id" serial PRIMARY KEY NOT NULL,
	"article_id" integer NOT NULL,
	"quantite" numeric(14, 4) NOT NULL,
	"destination" text NOT NULL,
	"date" date NOT NULL,
	"poste_id" integer NOT NULL,
	"personne_id" integer NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commandes" ADD COLUMN "validation_role" "role";--> statement-breakpoint
ALTER TABLE "commandes" ADD COLUMN "motif_validation" text;--> statement-breakpoint
ALTER TABLE "ruptures" ADD COLUMN "levee_par_personne_id" integer;--> statement-breakpoint
ALTER TABLE "ruptures" ADD COLUMN "produits" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "ruptures" ADD COLUMN "tache_retrait_id" integer;--> statement-breakpoint
ALTER TABLE "ruptures" ADD COLUMN "tache_remise_id" integer;--> statement-breakpoint
ALTER TABLE "tache_modeles" ADD COLUMN "poste_binome_id" integer;--> statement-breakpoint
ALTER TABLE "taches" ADD COLUMN "poste_binome_id" integer;--> statement-breakpoint
ALTER TABLE "sorties_economat" ADD CONSTRAINT "sorties_economat_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sorties_economat_date_idx" ON "sorties_economat" USING btree ("date");--> statement-breakpoint
ALTER TABLE "tache_modeles" ADD CONSTRAINT "tache_modeles_poste_binome_id_postes_id_fk" FOREIGN KEY ("poste_binome_id") REFERENCES "public"."postes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "taches" ADD CONSTRAINT "taches_poste_binome_id_postes_id_fk" FOREIGN KEY ("poste_binome_id") REFERENCES "public"."postes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "taches_binome_journee_idx" ON "taches" USING btree ("poste_binome_id","journee");