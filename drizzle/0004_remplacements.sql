CREATE TABLE "remplacements" (
	"id" serial PRIMARY KEY NOT NULL,
	"poste_id" integer NOT NULL,
	"prenom" text NOT NULL,
	"pin_hash" text NOT NULL,
	"debut" date NOT NULL,
	"fin" date NOT NULL,
	"motif" text,
	"cree_par_poste_id" integer,
	"cree_par_personne_id" integer,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	"arrete_le" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "remplacement_id" integer;--> statement-breakpoint
ALTER TABLE "remplacements" ADD CONSTRAINT "remplacements_poste_id_postes_id_fk" FOREIGN KEY ("poste_id") REFERENCES "public"."postes"("id") ON DELETE no action ON UPDATE no action;