CREATE TABLE "passages_sanitaires" (
	"id" serial PRIMARY KEY NOT NULL,
	"journee" date NOT NULL,
	"fait_le" timestamp with time zone DEFAULT now() NOT NULL,
	"poste_id" integer NOT NULL,
	"personne_id" integer
);
--> statement-breakpoint
CREATE INDEX "passages_sanitaires_journee_idx" ON "passages_sanitaires" USING btree ("journee","fait_le");