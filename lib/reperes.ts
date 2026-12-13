/**
 * Repères des points de tâche : écrit dans le texte d'un point (« … {previsionnel} »), un repère
 * est remplacé à l'affichage par l'info du jour calculée par l'appli (prévisionnel, ruptures,
 * livraisons…), lue à l'équipe pendant les briefs. Module pur, utilisable côté client.
 */
export const REPERES = {
  connexions: "postes pas encore connectés aujourd'hui",
  previsionnel: "CA prévu du jour et tickets attendus",
  veille: "chiffres, manquant et fait marquant du dernier jour ouvert",
  ruptures: "ruptures en cours et produits retirés du menu",
  retires_menu: "produits retirés du menu, à désactiver en caisse",
  preparations: "préparations à faire d'après la fiche du jour",
  restes: "restes comptés au comptage du matin, à utiliser d'abord",
  livraisons: "livraisons du jour pas encore reçues",
  retards: "tâches de l'équipe en retard",
  restantes: "tâches du jour pas encore faites",
  fermeture: "tâches de fermeture encore à venir, avec leur heure et leur poste",
  pertes: "pertes déclarées aujourd'hui",
  sanitaires: "passages aux sanitaires clients du jour",
  livraisons_demain: "livraisons attendues au prochain jour ouvert, commandes pas encore envoyées",
  demain: "prochain jour ouvert et son prévisionnel",
} as const;

export type Repere = keyof typeof REPERES;

const MOTIF = /\{([a-z_]+)\}/g;

function estRepere(nom: string): nom is Repere {
  return Object.prototype.hasOwnProperty.call(REPERES, nom);
}

/** Repères connus présents dans un texte, sans doublon, dans l'ordre d'apparition. */
export function reperesDe(texte: string): Repere[] {
  const res: Repere[] = [];
  for (const m of texte.matchAll(MOTIF)) if (estRepere(m[1]) && !res.includes(m[1])) res.push(m[1]);
  return res;
}

/** Repères inconnus (fautes de frappe) : laissés tels quels à l'affichage. */
export function reperesInconnus(texte: string): string[] {
  return [...texte.matchAll(MOTIF)].map((m) => m[1]).filter((n) => !estRepere(n));
}

/**
 * Texte affiché : repères connus retirés, espaces remis en ordre. L'espace avant « : » et « ; »
 * reste (typographie française) ; celui laissé avant une virgule ou un point est retiré.
 */
export function sansReperes(texte: string): string {
  return texte
    .replace(MOTIF, (tout, nom: string) => (estRepere(nom) ? "" : tout))
    .replace(/\s+([,.])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
