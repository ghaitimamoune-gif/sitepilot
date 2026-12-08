CREATE TABLE "catalogues_fournisseurs" (
	"id" serial PRIMARY KEY NOT NULL,
	"contenu" jsonb NOT NULL,
	"bilan" jsonb,
	"importe_par" text,
	"importe_le" timestamp with time zone DEFAULT now() NOT NULL
);
