/**
 * Importe le catalogue fournisseurs relevé sur les factures (fichier JSON, voir
 * lib/services/catalogue-fournisseurs.ts) dans la base DATABASE_URL. Rejouable.
 *
 *   npm run catalogue:importer -- chemin/vers/catalogue.json
 *
 * Le fichier contient des données réelles (fournisseurs, prix) : il ne se range pas dans le dépôt.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";

async function main() {
  const fichier = process.argv[2];
  if (!fichier) throw new Error("Usage : npm run catalogue:importer -- catalogue.json");
  const { db, schema, sql } = await import("../lib/db");
  const { eq } = await import("drizzle-orm");
  const { importerCatalogueFournisseurs } = await import("../lib/services/catalogue-fournisseurs");
  const json: unknown = JSON.parse(readFileSync(fichier, "utf8"));
  const [proprietaire] = await db.select({ id: schema.postes.id }).from(schema.postes).where(eq(schema.postes.role, "proprietaire")).orderBy(schema.postes.id).limit(1);
  const b = await importerCatalogueFournisseurs({ posteId: proprietaire?.id ?? null, personneId: null }, json, {
    log: (m) => console.log(m),
    auteur: "script catalogue:importer",
  });
  console.log(`\nFournisseurs créés : ${b.fournisseursCrees.length}, mis à jour : ${b.fournisseursMisAJour.length}`);
  console.log(`Articles liés : ${b.liens} ; prix ajoutés : ${b.prixAjoutes} (déjà connus : ${b.prixDejaConnus})`);
  console.log(`Fiches d'exemple archivées : ${b.archives.join(", ") || "aucune"}`);
  console.log(`Articles sans fournisseur (${b.articlesSansFournisseur.length}) : ${b.articlesSansFournisseur.join(", ") || "aucun"}`);
  await sql.end();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
