/**
 * Prénoms des personnes de la démonstration. Le dépôt est public : il ne contient que des prénoms
 * fictifs. Les vrais prénoms de l'équipe sont donnés à la version de test en ligne par
 * /api/demo?action=prenoms, gardés en base (paramètre hors page Paramètres) et réappliqués à
 * chaque rechargement.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { normaliserPrenom, prenomValide, presenterPrenom } from "@/lib/auth/prenom";

/** Prénoms fictifs, par poste, des personnes qui agissent dans la démonstration. */
export const PRENOMS_DEMO: Readonly<Record<string, string>> = {
  "Propriétaire — Mamoune": "Mamoune",
  Manager: "Nadia",
  "Responsable achats": "Salma",
  "Responsable cuisine": "Youssef",
  "Grill et montage": "Hamza",
  "Ménage et débarrassage": "Aïcha",
};

/** Paramètre qui garde les vrais prénoms (absent de la page Paramètres). */
export const CLE_PRENOMS_DEMO = "prenoms_demo";

export type PrenomsParPoste = Record<string, string>;

/**
 * Lit et vérifie un JSON { "Nom du poste": "Prénom" } : chaque poste doit exister et chaque prénom
 * être valable. Les prénoms sont présentés comme à la connexion (« samira » → « Samira »).
 */
export function lirePrenomsJson(texte: string, postesConnus: Iterable<string>): PrenomsParPoste {
  let donnees: unknown;
  try {
    donnees = JSON.parse(texte);
  } catch {
    throw new Error('JSON attendu : { "Nom du poste": "Prénom" }');
  }
  if (!donnees || typeof donnees !== "object" || Array.isArray(donnees)) throw new Error('JSON attendu : { "Nom du poste": "Prénom" }');
  const connus = new Set(postesConnus);
  const res: PrenomsParPoste = {};
  for (const [poste, prenom] of Object.entries(donnees)) {
    if (!connus.has(poste)) throw new Error(`Poste inconnu : ${poste}`);
    if (typeof prenom !== "string" || !prenomValide(prenom)) throw new Error(`Prénom invalide pour ${poste}`);
    res[poste] = presenterPrenom(prenom);
  }
  if (Object.keys(res).length === 0) throw new Error("Aucun prénom donné.");
  return res;
}

/** Vrais prénoms enregistrés pour la version de test ({} s'il n'y en a pas ou s'ils sont illisibles). */
export async function prenomsEnregistres(): Promise<PrenomsParPoste> {
  const [l] = await db.select().from(schema.parametres).where(eq(schema.parametres.cle, CLE_PRENOMS_DEMO));
  if (!l) return {};
  try {
    const v: unknown = JSON.parse(l.valeur);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

export async function enregistrerPrenoms(prenoms: PrenomsParPoste): Promise<void> {
  const valeur = JSON.stringify(prenoms);
  await db
    .insert(schema.parametres)
    .values({ cle: CLE_PRENOMS_DEMO, valeur, libelle: "Prénoms de la version de test (hors dépôt)", modifiePar: "Version de test (/api/demo)" })
    .onConflictDoUpdate({ target: schema.parametres.cle, set: { valeur } });
}

/**
 * Donne les vrais prénoms aux personnes de la démonstration, sur place : l'historique (réceptions,
 * comptages, tâches…) et les sessions ouvertes suivent, rien n'est rechargé. Pour chaque poste, la
 * personne renommée est celle qui porte l'ancien vrai prénom, sinon le prénom fictif ; si le vrai
 * prénom existe déjà sur le poste, il est gardé et le prénom fictif archivé (plus proposé à la
 * connexion). Sans personne à renommer, le prénom est ajouté.
 */
export async function appliquerPrenoms(prenoms: PrenomsParPoste, anciens: PrenomsParPoste, log: (m: string) => void): Promise<void> {
  for (const [nomPoste, prenom] of Object.entries(prenoms)) {
    const [p] = await db.select().from(schema.postes).where(eq(schema.postes.nom, nomPoste));
    if (!p) {
      log(`  ${nomPoste} : poste introuvable, ignoré`);
      continue;
    }
    const personnes = await db.select().from(schema.personnes).where(eq(schema.personnes.posteId, p.id));
    const parNorm = (x: string | undefined) => (x ? personnes.find((q) => q.prenomNorm === normaliserPrenom(x)) : undefined);
    const cible = parNorm(prenom);
    const source = [anciens[nomPoste], PRENOMS_DEMO[nomPoste]].map(parNorm).find((q) => q && q.id !== cible?.id);
    if (cible) {
      await db.update(schema.personnes).set({ prenom, archivee: false, fusionneeDans: null }).where(eq(schema.personnes.id, cible.id));
      if (source && !source.archivee) {
        await db.update(schema.personnes).set({ archivee: true }).where(eq(schema.personnes.id, source.id));
        log(`  ${nomPoste} : ${prenom} existait déjà ; ${source.prenom} archivé`);
      } else log(`  ${nomPoste} : ${prenom} (déjà en place)`);
    } else if (source) {
      await db.update(schema.personnes).set({ prenom, prenomNorm: normaliserPrenom(prenom), archivee: false }).where(eq(schema.personnes.id, source.id));
      log(`  ${nomPoste} : ${source.prenom} → ${prenom}`);
    } else {
      await db.insert(schema.personnes).values({ posteId: p.id, prenom, prenomNorm: normaliserPrenom(prenom) });
      log(`  ${nomPoste} : ${prenom} ajouté`);
    }
  }
}
