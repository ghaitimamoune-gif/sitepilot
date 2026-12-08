import { and, asc, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { hacherPin, verifierPinHash } from "@/lib/auth/crypto";
import { LIBELLE_ROLE, type Role } from "@/lib/auth/droits";
import { prenomValide, presenterPrenom } from "@/lib/auth/prenom";
import { ajouterJours, dateCourte, journeeExploitation, type ISODate } from "@/lib/dates";
import { creerAlerte } from "./alertes";
import { journaliser, type Acteur } from "./journal";

/** Postes clés que la manager peut faire remplacer ; un propriétaire peut faire remplacer tout poste sauf un propriétaire. */
export const ROLES_REMPLACABLES_PAR_MANAGER: Role[] = ["resp_salle", "resp_achats", "resp_cuisine"];
/** Durée maximale d'un remplacement, en jours. */
export const DUREE_MAX_REMPLACEMENT = 31;

export function peutFaireRemplacer(roleActeur: Role, rolePoste: Role): boolean {
  if (rolePoste === "proprietaire") return false;
  if (roleActeur === "proprietaire") return true;
  return roleActeur === "manager" && ROLES_REMPLACABLES_PAR_MANAGER.includes(rolePoste);
}

/** Code à 4 chiffres tiré au hasard, distinct des codes des postes actifs et des remplacements en cours. */
async function codeLibre(): Promise<string> {
  const [postes, actifs] = await Promise.all([
    db.select({ pinHash: schema.postes.pinHash, role: schema.postes.role }).from(schema.postes).where(eq(schema.postes.actif, true)),
    db
      .select({ pinHash: schema.remplacements.pinHash })
      .from(schema.remplacements)
      .where(and(isNull(schema.remplacements.arreteLe), gte(schema.remplacements.fin, journeeExploitation()))),
  ]);
  const hashes = [...postes.filter((p) => p.role !== "proprietaire").map((p) => p.pinHash), ...actifs.map((a) => a.pinHash)];
  for (let essai = 0; essai < 40; essai++) {
    const valeurs = new Uint32Array(1);
    crypto.getRandomValues(valeurs);
    const pin = String(valeurs[0] % 10000).padStart(4, "0");
    // Les codes trop simples (0000, 1234…) sont écartés.
    if (/^(\d)\1{3}$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) continue;
    let pris = false;
    for (const h of hashes) {
      if (await verifierPinHash(pin, h)) {
        pris = true;
        break;
      }
    }
    if (!pris) return pin;
  }
  throw new Error("Impossible de tirer un code libre, réessayez.");
}

/** Le remplacement est-il valable ce jour-là (commencé, pas fini, pas arrêté) ? */
export function remplacementValide(r: { debut: ISODate; fin: ISODate; arreteLe: Date | null }, jour: ISODate = journeeExploitation()): boolean {
  return r.arreteLe === null && r.debut <= jour && jour <= r.fin;
}

/**
 * Crée un remplacement et renvoie le code provisoire, à transmettre au remplaçant (il n'est
 * plus jamais affiché ensuite). Les propriétaires sont informés.
 */
export async function creerRemplacement(
  acteur: Acteur,
  roleActeur: Role,
  r: { posteId: number; prenom: string; debut: ISODate; fin: ISODate; motif?: string | null },
): Promise<{ id: number; pin: string; prenom: string; posteNom: string }> {
  const [poste] = await db.select().from(schema.postes).where(eq(schema.postes.id, r.posteId));
  if (!poste || !poste.actif) throw new Error("Poste introuvable.");
  if (!peutFaireRemplacer(roleActeur, poste.role)) {
    throw new Error("La manager peut faire remplacer les postes clés : responsable salle, responsable achats, responsable cuisine.");
  }
  if (!prenomValide(r.prenom)) throw new Error("Prénom du remplaçant invalide (2 à 30 lettres).");
  const aujourdHui = journeeExploitation();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.debut) || !/^\d{4}-\d{2}-\d{2}$/.test(r.fin)) throw new Error("Dates invalides.");
  if (r.debut < aujourdHui) throw new Error("Le remplacement commence aujourd'hui au plus tôt.");
  if (r.fin < r.debut) throw new Error("La date de fin précède la date de début.");
  if (r.fin > ajouterJours(r.debut, DUREE_MAX_REMPLACEMENT - 1)) throw new Error(`Un remplacement dure ${DUREE_MAX_REMPLACEMENT} jours au plus ; renouvelez-le si besoin.`);
  const pin = await codeLibre();
  const prenom = presenterPrenom(r.prenom);
  const [row] = await db
    .insert(schema.remplacements)
    .values({
      posteId: poste.id,
      prenom,
      pinHash: await hacherPin(pin),
      debut: r.debut,
      fin: r.fin,
      motif: r.motif?.trim() || null,
      creeParPosteId: acteur.posteId,
      creeParPersonneId: acteur.personneId,
    })
    .returning({ id: schema.remplacements.id });
  await journaliser(acteur, "remplacement", "creer", { entiteId: row.id, apres: { posteId: poste.id, prenom, debut: r.debut, fin: r.fin, motif: r.motif ?? null } });
  await creerAlerte({
    type: "fiche_a_verifier",
    niveau: "information",
    titre: `Remplacement : ${prenom} au poste ${poste.nom}`,
    detail: `Du ${dateCourte(r.debut)} au ${dateCourte(r.fin)}${r.motif?.trim() ? ` (${r.motif.trim()})` : ""}. Code provisoire remis par la manager ; il cesse de fonctionner après le ${dateCourte(r.fin)}.`,
    objetType: "remplacement",
    objetId: row.id,
    roles: ["proprietaire"],
  });
  return { id: row.id, pin, prenom, posteNom: poste.nom };
}

export interface RemplacementVue {
  id: number;
  posteId: number;
  posteNom: string;
  role: Role;
  prenom: string;
  debut: ISODate;
  fin: ISODate;
  motif: string | null;
  enCours: boolean;
}

/** Remplacements en cours ou à venir. */
export async function remplacementsActifs(): Promise<RemplacementVue[]> {
  const aujourdHui = journeeExploitation();
  const rows = await db
    .select({ r: schema.remplacements, posteNom: schema.postes.nom, role: schema.postes.role })
    .from(schema.remplacements)
    .innerJoin(schema.postes, eq(schema.postes.id, schema.remplacements.posteId))
    .where(and(isNull(schema.remplacements.arreteLe), gte(schema.remplacements.fin, aujourdHui)))
    .orderBy(asc(schema.remplacements.debut), desc(schema.remplacements.id));
  return rows.map(({ r, posteNom, role }) => ({
    id: r.id,
    posteId: r.posteId,
    posteNom,
    role,
    prenom: r.prenom,
    debut: r.debut,
    fin: r.fin,
    motif: r.motif,
    enCours: remplacementValide(r, aujourdHui),
  }));
}

/** Arrête un remplacement avant sa fin : le code ne marche plus, les sessions ouvertes avec lui se ferment. */
export async function arreterRemplacement(acteur: Acteur, roleActeur: Role, id: number): Promise<void> {
  const [row] = await db
    .select({ r: schema.remplacements, role: schema.postes.role })
    .from(schema.remplacements)
    .innerJoin(schema.postes, eq(schema.postes.id, schema.remplacements.posteId))
    .where(eq(schema.remplacements.id, id));
  if (!row) throw new Error("Remplacement introuvable.");
  if (!peutFaireRemplacer(roleActeur, row.role)) throw new Error("Vous ne pouvez pas arrêter ce remplacement.");
  if (row.r.arreteLe) return;
  const maintenant = new Date();
  await db.update(schema.remplacements).set({ arreteLe: maintenant }).where(eq(schema.remplacements.id, id));
  await db.update(schema.sessions).set({ fermeeLe: maintenant }).where(and(eq(schema.sessions.remplacementId, id), isNull(schema.sessions.fermeeLe)));
  await journaliser(acteur, "remplacement", "arreter", { entiteId: id });
}

/** Code saisi à la connexion : remplacement valable aujourd'hui dont le code correspond. */
export async function remplacementPourPin(pin: string): Promise<{ id: number; posteId: number; role: Role } | null> {
  if (!/^\d{4}$/.test(pin)) return null;
  const aujourdHui = journeeExploitation();
  const candidats = await db
    .select({ id: schema.remplacements.id, posteId: schema.remplacements.posteId, pinHash: schema.remplacements.pinHash, role: schema.postes.role })
    .from(schema.remplacements)
    .innerJoin(schema.postes, eq(schema.postes.id, schema.remplacements.posteId))
    .where(
      and(
        isNull(schema.remplacements.arreteLe),
        lte(schema.remplacements.debut, aujourdHui),
        gte(schema.remplacements.fin, aujourdHui),
        eq(schema.postes.actif, true),
      ),
    );
  for (const c of candidats) {
    if (await verifierPinHash(pin, c.pinHash)) return { id: c.id, posteId: c.posteId, role: c.role };
  }
  return null;
}

/** Un code de poste ne doit pas reprendre celui d'un remplacement en cours. */
export async function pinPrisParRemplacement(pin: string): Promise<boolean> {
  const actifs = await db
    .select({ pinHash: schema.remplacements.pinHash })
    .from(schema.remplacements)
    .where(and(isNull(schema.remplacements.arreteLe), gte(schema.remplacements.fin, journeeExploitation())));
  for (const a of actifs) if (await verifierPinHash(pin, a.pinHash)) return true;
  return false;
}

export function libelleRemplacement(r: { prenom: string; fin: ISODate }, posteNom: string, role: Role): string {
  return `${r.prenom} remplace ${posteNom} (${LIBELLE_ROLE[role]}) jusqu'au ${dateCourte(r.fin)}`;
}
