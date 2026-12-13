/**
 * Version de test : met les modèles de tâches à jour d'après les données initiales, sans recharger
 * la démonstration (les essais en cours sont gardés).
 */
import { and, count, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { journeeExploitation } from "@/lib/dates";
import { TACHES } from "@/lib/donnees-initiales/postes-taches";
import { genererTachesDuJour } from "@/lib/services/taches";

/** JSON aux clés triées : jsonb ne garde pas l'ordre des clés, la comparaison doit l'ignorer. */
function canonique(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x,
  );
}

export interface BilanSynchronisation {
  modifies: string[];
  ajoutes: string[];
  tachesRafraichies: number;
  tachesCreees: number;
}

/**
 * Modèle de même titre sur le même poste : mis à jour ; absent : ajouté. Les tâches du jour tirées
 * d'un modèle modifié sont rafraîchies si elles ne sont pas commencées (aucun point coché, aucune
 * valeur, aucune photo) ; les tâches faites ou entamées restent telles quelles. Les tâches du jour
 * des nouveaux modèles sont créées.
 */
export async function synchroniserModelesTaches(log: (m: string) => void = () => undefined): Promise<BilanSynchronisation> {
  const [postes, familles] = await Promise.all([db.select().from(schema.postes), db.select().from(schema.familles)]);
  const posteId = new Map(postes.map((p) => [p.nom, p.id]));
  const familleId = new Map(familles.map((f) => [f.nom, f.id]));
  const bilan: BilanSynchronisation = { modifies: [], ajoutes: [], tachesRafraichies: 0, tachesCreees: 0 };
  const modelesModifies: number[] = [];

  for (const t of TACHES) {
    const pid = posteId.get(t.poste);
    if (!pid) throw new Error(`Poste inconnu : ${t.poste}`);
    const binome = t.binome ? posteId.get(t.binome) ?? null : null;
    if (t.binome && !binome) throw new Error(`Poste inconnu : ${t.binome}`);
    const valeurs = {
      consigne: t.consigne ?? null,
      posteBinomeId: binome,
      recurrence: t.recurrence,
      joursSemaine: t.joursSemaine ?? [],
      heureCibleSemaine: t.heureSemaine,
      heureCibleWeekend: t.heureWeekend,
      delaiRemonteeMin: t.delaiRemonteeMin ?? 30,
      points: t.points ?? [],
      preuve: t.preuve,
      photosMin: t.photosMin ?? 1,
      valeurs: t.valeurs ?? [],
      structurante: t.structurante ?? false,
      ecranLie: t.ecranLie ?? null,
      familleId: t.famille ? familleId.get(t.famille) ?? null : null,
      ordre: t.ordre,
    };
    const [existant] = await db
      .select()
      .from(schema.tacheModeles)
      .where(and(eq(schema.tacheModeles.titre, t.titre), eq(schema.tacheModeles.posteId, pid)));
    if (!existant) {
      await db.insert(schema.tacheModeles).values({ titre: t.titre, posteId: pid, ...valeurs });
      bilan.ajoutes.push(`${t.titre} (${t.poste})`);
      continue;
    }
    const avant = canonique(Object.keys(valeurs).map((k) => existant[k as keyof typeof valeurs] ?? null));
    const apres = canonique(Object.values(valeurs));
    if (avant === apres) continue;
    await db.update(schema.tacheModeles).set(valeurs).where(eq(schema.tacheModeles.id, existant.id));
    bilan.modifies.push(`${t.titre} (${t.poste})`);
    modelesModifies.push(existant.id);
  }

  const journee = journeeExploitation();
  if (modelesModifies.length > 0) {
    const taches = await db
      .select()
      .from(schema.taches)
      .where(and(eq(schema.taches.journee, journee), inArray(schema.taches.modeleId, modelesModifies), inArray(schema.taches.statut, ["a_faire", "en_retard"])));
    for (const tache of taches) {
      const entamee = tache.pointsCoches.some(Boolean) || tache.valeursSaisies.some((v) => v.valeur !== null);
      const [{ n }] = await db
        .select({ n: count() })
        .from(schema.photos)
        .where(and(eq(schema.photos.objetType, "tache"), eq(schema.photos.objetId, tache.id)));
      if (entamee || n > 0) continue;
      const [m] = await db.select().from(schema.tacheModeles).where(eq(schema.tacheModeles.id, tache.modeleId!));
      await db
        .update(schema.taches)
        .set({
          consigne: m.consigne,
          points: m.points,
          pointsCoches: m.points.map(() => false),
          preuve: m.preuve,
          photosMin: m.preuve === "photos" ? Math.max(1, m.photosMin) : 0,
          valeurs: m.valeurs,
          valeursSaisies: m.valeurs.map((v) => ({ label: v.label, valeur: null })),
          structurante: m.structurante,
          ecranLie: m.ecranLie,
          familleId: m.familleId,
          posteBinomeId: m.posteBinomeId,
        })
        .where(eq(schema.taches.id, tache.id));
      bilan.tachesRafraichies++;
    }
  }
  bilan.tachesCreees = await genererTachesDuJour(journee);

  log(`Modèles modifiés : ${bilan.modifies.length ? bilan.modifies.join(" ; ") : "aucun"}`);
  log(`Modèles ajoutés : ${bilan.ajoutes.length ? bilan.ajoutes.join(" ; ") : "aucun"}`);
  log(`Tâches du jour rafraîchies : ${bilan.tachesRafraichies} ; créées : ${bilan.tachesCreees}`);
  return bilan;
}
