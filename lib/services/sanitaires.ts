import { asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { ajouterJours, instantLocal, jourSemaine, journeeExploitation, type ISODate } from "@/lib/dates";
import { plusLongEcart, type EtatSanitaires } from "@/lib/sanitaires";
import { chargerCalendrier } from "./calendrier";
import { chargerParametres, nombreDepuis, PARAMETRES_DEFAUT } from "./parametres";
import type { Acteur } from "./journal";

const HEURE = /^([01]?\d|2[0-3]):[0-5]\d$/;

type CleHoraire = "service_debut_semaine" | "service_fin_semaine" | "service_debut_weekend" | "service_fin_weekend" | "service_fin_dimanche";

/**
 * Horaires du service d'une journée (paramètres semaine ou week-end, avec une fin propre au dimanche,
 * où le service finit plus tôt) ; null si le restaurant est fermé.
 */
export async function serviceDuJour(journee: ISODate): Promise<{ debut: Date; fin: Date } | null> {
  const [cal, p] = await Promise.all([chargerCalendrier(), chargerParametres()]);
  if (!cal.estOuvert(journee)) return null;
  const weekend = cal.typeJournee(journee) === "weekend";
  const heure = (cle: CleHoraire) => {
    const v = (p[cle] ?? "").trim();
    return HEURE.test(v) ? v : PARAMETRES_DEFAUT[cle].valeur;
  };
  const hDebut = heure(weekend ? "service_debut_weekend" : "service_debut_semaine");
  const hFin = heure(jourSemaine(journee) === 0 ? "service_fin_dimanche" : weekend ? "service_fin_weekend" : "service_fin_semaine");
  const debut = instantLocal(journee, hDebut);
  let fin = instantLocal(journee, hFin);
  // Service qui se termine après minuit : la journée d'exploitation court jusqu'à 4 h.
  if (fin <= debut) fin = instantLocal(ajouterJours(journee, 1), hFin);
  return { debut, fin };
}

/** Passages de la journée, horaires du service et intervalle à tenir. */
export async function etatSanitaires(journee: ISODate = journeeExploitation()): Promise<EtatSanitaires> {
  const [service, p, rows] = await Promise.all([
    serviceDuJour(journee),
    chargerParametres(),
    db
      .select({ faitLe: schema.passagesSanitaires.faitLe, prenom: schema.personnes.prenom })
      .from(schema.passagesSanitaires)
      .leftJoin(schema.personnes, eq(schema.personnes.id, schema.passagesSanitaires.personneId))
      .where(eq(schema.passagesSanitaires.journee, journee))
      .orderBy(asc(schema.passagesSanitaires.faitLe)),
  ]);
  const dernier = rows.at(-1);
  return {
    intervalleMin: Math.max(1, nombreDepuis(p, "sanitaires_intervalle_min")),
    debut: service?.debut.toISOString() ?? null,
    fin: service?.fin.toISOString() ?? null,
    nombre: rows.length,
    dernier: dernier ? { faitLe: dernier.faitLe.toISOString(), prenom: dernier.prenom } : null,
    passages: rows.map((r) => r.faitLe.toISOString()),
  };
}

/** Bilan d'une journée : nombre de passages et plus long écart pendant le service (null si fermé). */
export async function bilanSanitaires(journee: ISODate, maintenant = new Date()): Promise<{ nombre: number; plusLongEcartMin: number | null; intervalleMin: number } | null> {
  const etat = await etatSanitaires(journee);
  if (!etat.debut) return null;
  return { nombre: etat.nombre, plusLongEcartMin: plusLongEcart(etat, maintenant), intervalleMin: etat.intervalleMin };
}

/** Un passage. Un double appui (moins d'une minute après le passage précédent) ne compte qu'une fois. */
export async function noterPassage(acteur: Acteur, maintenant = new Date()): Promise<{ doublon: boolean }> {
  const journee = journeeExploitation(maintenant);
  const [dernier] = await db
    .select({ faitLe: schema.passagesSanitaires.faitLe })
    .from(schema.passagesSanitaires)
    .where(eq(schema.passagesSanitaires.journee, journee))
    .orderBy(desc(schema.passagesSanitaires.faitLe))
    .limit(1);
  if (dernier && Math.abs(maintenant.getTime() - dernier.faitLe.getTime()) < 60_000) return { doublon: true };
  await db.insert(schema.passagesSanitaires).values({ journee, faitLe: maintenant, posteId: acteur.posteId!, personneId: acteur.personneId });
  return { doublon: false };
}

/** Ligne du rapport du soir. */
export async function ligneRapportSanitaires(journee: ISODate): Promise<string | null> {
  const b = await bilanSanitaires(journee);
  if (!b) return null;
  if (b.nombre === 0) return "Sanitaires clients : aucun passage noté";
  return `Sanitaires clients : ${b.nombre} passage${b.nombre > 1 ? "s" : ""}${b.plusLongEcartMin !== null ? `, plus long écart ${b.plusLongEcartMin} min (objectif ${b.intervalleMin} min)` : ""}`;
}
