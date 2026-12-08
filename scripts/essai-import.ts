/** Essai à blanc de l'import des ventes (sans base) : npx tsx scripts/essai-import.ts fichier [fichier…] */
import { readFileSync } from "node:fs";
import { LIBELLES_RETIRES, PRODUITS } from "@/lib/donnees-initiales/moteur";
import { analyserRapportDetaille, construireCorrespondance } from "@/lib/import/caisse";
import { lireRapportDetaille } from "@/lib/import/classeur";

async function main() {
  const corr = construireCorrespondance(PRODUITS.map((p, i) => ({ id: i + 1, nom: p.nom, libellesCaisse: p.libellesCaisse ?? [p.nom] })));
  for (const f of process.argv.slice(2)) {
    const lu = await lireRapportDetaille(readFileSync(f));
    const a = analyserRapportDetaille(lu.lignes, lu.totalSynthese, corr, LIBELLES_RETIRES);
    const statuts = new Map<string, number>();
    for (const l of a.lignes) statuts.set(l.statut, (statuts.get(l.statut) ?? 0) + 1);
    console.log(`${f.split("/").pop()} : feuille ${lu.feuille}, ${lu.lignes.length} lignes, total ${a.total} DH, SYNTHESE ${lu.totalSynthese}, ok=${a.ok} ${a.erreur ?? ""}`);
    console.log("  statuts", Object.fromEntries(statuts), "ignorées", a.nbIgnorees);
    console.log("  inconnus", Object.fromEntries(a.inconnus));
    console.log("  jours", [...a.parJour.entries()].map(([d, t]) => `${d}:${t}/${a.ticketsParJour.get(d)}t`).join(" "));
    const sansHeure = a.lignes.filter((l) => !l.heure).length;
    console.log("  lignes sans heure", sansHeure, "exemple", a.lignes[0]);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
