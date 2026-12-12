/**
 * Sanitaires clients : calculs sans base de données, partagés par le serveur et l'écran
 * (l'indicateur « dernier passage il y a … » se met à jour seul sur le téléphone).
 */

export type NiveauPassage = "ferme" | "avant_service" | "ok" | "a_faire" | "retard" | "apres_service";

export interface EtatSanitaires {
  intervalleMin: number;
  /** Début et fin du service du jour (ISO), null si le restaurant est fermé. */
  debut: string | null;
  fin: string | null;
  nombre: number;
  dernier: { faitLe: string; prenom: string | null } | null;
  /** Heures des passages du jour (ISO), dans l'ordre. */
  passages: string[];
}

const MINUTE = 60_000;

/**
 * Écarts en minutes pendant le service : de l'ouverture au premier passage, entre deux passages,
 * du dernier passage à la fin du service (ou à maintenant si le service est en cours).
 */
export function ecartsPassages(etat: EtatSanitaires, maintenant: Date): number[] {
  if (!etat.debut || !etat.fin) return [];
  const debut = Date.parse(etat.debut);
  const fin = Math.min(Date.parse(etat.fin), maintenant.getTime());
  if (fin <= debut) return [];
  const points = etat.passages
    .map((p) => Date.parse(p))
    .filter((t) => t > debut && t < fin)
    .sort((a, b) => a - b);
  const res: number[] = [];
  let precedent = debut;
  for (const t of points) {
    res.push((t - precedent) / MINUTE);
    precedent = t;
  }
  res.push((fin - precedent) / MINUTE);
  return res;
}

/** Plus long écart du service (minutes entières), null avant le début du service. */
export function plusLongEcart(etat: EtatSanitaires, maintenant: Date): number | null {
  const e = ecartsPassages(etat, maintenant);
  return e.length === 0 ? null : Math.round(Math.max(...e));
}

/**
 * Où en est-on ? Pendant le service : à jour jusqu'à l'intervalle (15 min), « passage à faire »
 * jusqu'au double, « en retard » au-delà. Sans passage depuis l'ouverture, on compte depuis l'ouverture.
 */
export function niveauPassage(etat: EtatSanitaires, maintenant: Date): { niveau: NiveauPassage; depuisMin: number | null } {
  const t = maintenant.getTime();
  const dernier = etat.dernier ? Date.parse(etat.dernier.faitLe) : null;
  const depuisDernier = dernier === null ? null : Math.max(0, Math.floor((t - dernier) / MINUTE));
  if (!etat.debut || !etat.fin) return { niveau: "ferme", depuisMin: depuisDernier };
  const debut = Date.parse(etat.debut);
  if (t < debut) return { niveau: "avant_service", depuisMin: depuisDernier };
  if (t > Date.parse(etat.fin)) return { niveau: "apres_service", depuisMin: depuisDernier };
  const reference = dernier !== null && dernier > debut ? dernier : debut;
  const depuis = Math.max(0, Math.floor((t - reference) / MINUTE));
  const niveau = depuis <= etat.intervalleMin ? "ok" : depuis <= 2 * etat.intervalleMin ? "a_faire" : "retard";
  return { niveau, depuisMin: depuis };
}

/** « à l'instant », « 7 min », « 1 h 05 ». */
export function dureeCourte(min: number): string {
  if (min < 1) return "moins d'une minute";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}
