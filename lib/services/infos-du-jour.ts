/**
 * Infos du jour lues pendant les briefs : chaque repère d'un point de tâche (voir lib/reperes.ts)
 * est remplacé par une phrase courte calculée à partir des données de l'appli. Les listes longues
 * sont écrites un élément par ligne (« • »), lisibles sur un téléphone.
 */
import { and, eq, gt, gte, inArray, lt, lte, ne } from "drizzle-orm";
import { sql as dsql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/lib/db";
import { ajouterJours, dateCourte, dateLongue, finJourneeExploitation, heureLocale, nomJour, type ISODate } from "@/lib/dates";
import { arrondiQuantite, fmtDH, fmtQuantite, pluriel, uniteAccordee } from "@/lib/format";
import type { Repere } from "@/lib/reperes";
import { chargerCalendrier } from "./calendrier";
import { clotureDuJour } from "./cloture";
import { listerCommandes } from "./commandes";
import { chargerMoteur, estUnitePiece } from "./moteur";
import { LIBELLE_MOTIF, pertesEntre, totalPertesDuJour } from "./pertes";
import { saisiesFiche } from "./preparations";
import { chargerPrevisionniste } from "./previsions";
import { livraisonsAttendues } from "./receptions";
import { rupturesOuvertes } from "./ruptures";
import { bilanSanitaires, serviceDuJour } from "./sanitaires";

export type InfosDuJour = Partial<Record<Repere, string>>;

interface Contexte {
  journee: ISODate;
  maintenant: Date;
  /** Tâche affichée (le brief lui-même), exclue des listes de tâches. */
  tacheId: number | null;
}

/** Au-delà de `limite` éléments : les premiers, puis « et N autres ». */
function tronquer(items: string[], limite: number): string[] {
  const n = items.length - limite;
  return n > 0 ? [...items.slice(0, limite), `et ${n} ${pluriel(n, "autre")}`] : items;
}

/** Liste à la suite d'un intitulé « … : » : un élément sur la même ligne, sinon un par ligne. */
function liste(items: string[], limite = 8): string {
  if (items.length === 1) return ` ${items[0]}`;
  return tronquer(items, limite)
    .map((x) => `\n• ${x}`)
    .join("");
}

/** Noms courts (postes, fournisseurs) sur une ligne. */
function enLigne(items: string[], limite = 8): string {
  return tronquer(items, limite).join(" · ");
}

/** « 2 boules » : l'unité s'accorde au nombre affiché (arrondi), pas à la valeur calculée. */
function quantite(n: number, estPiece: boolean, unite: string): string {
  return `${fmtQuantite(n, estPiece)} ${uniteAccordee(unite, arrondiQuantite(n, estPiece))}`;
}

/** Panier moyen des 4 dernières semaines (clôtures avec un nombre de tickets), ou null. */
async function panierMoyen(journee: ISODate): Promise<number | null> {
  const c = schema.cloturesJournee;
  const [r] = await db
    .select({ ca: dsql<string>`coalesce(sum(${c.caRealise}), 0)`, tickets: dsql<string>`coalesce(sum(${c.tickets}), 0)` })
    .from(c)
    .where(and(gte(c.date, ajouterJours(journee, -28)), lt(c.date, journee), gt(c.tickets, 0), gt(c.caRealise, "0")));
  const ca = Number(r?.ca ?? 0);
  const tickets = Number(r?.tickets ?? 0);
  return ca > 0 && tickets > 0 ? ca / tickets : null;
}

async function previsionnel({ journee }: Contexte): Promise<string> {
  const [{ pour }, panier] = await Promise.all([chargerPrevisionniste(), panierMoyen(journee)]);
  const p = pour(journee);
  const tickets = panier ? Math.round(p.ca / panier) : null;
  return `${fmtDH(p.ca)} prévus${tickets ? `, environ ${tickets} tickets (panier moyen ${fmtDH(panier)})` : ""}${p.origine === "saisi" ? ", chiffre fixé par un propriétaire" : ""}.`;
}

async function veille({ journee }: Contexte): Promise<string> {
  const cal = await chargerCalendrier();
  const v = cal.jourOuvertPrecedent(journee);
  const [c, { pour }] = await Promise.all([clotureDuJour(v), chargerPrevisionniste()]);
  const jour = v === ajouterJours(journee, -1) ? `Hier (${dateCourte(v)})` : `Dernier jour ouvert (${dateCourte(v)})`;
  if (!c) return `${jour} : pas de clôture saisie.`;
  const ca = Number(c.caRealise);
  const prevu = pour(v).ca;
  const ecart = prevu > 0 ? Math.round(((ca - prevu) / prevu) * 100) : null;
  const parts = [`CA ${fmtDH(ca)}${ecart !== null ? ` pour ${fmtDH(prevu)} prévus (${ecart >= 0 ? "+" : "−"}${Math.abs(ecart)} %)` : ""}`];
  if (c.tickets) parts.push(`${c.tickets} tickets`);
  const manquant = c.manquant === null ? null : Number(c.manquant);
  if (manquant !== null && Math.abs(manquant) >= 1) parts.push(`manquant de caisse ${fmtDH(manquant)}`);
  if (c.faitMarquant?.trim()) parts.push(`fait marquant : « ${c.faitMarquant.trim()} »`);
  return `${jour} : ${parts.join(", ")}.`;
}

async function ruptures(): Promise<string> {
  const r = await rupturesOuvertes();
  if (r.length === 0) return "Aucune rupture en cours.";
  return `${r.length} en rupture :${liste(
    r.map((x) => {
      const menu = x.r.produits.length
        ? ` → retiré du menu : ${x.r.produits.join(", ")}${x.menu?.statut === "a_retirer" ? " (pas encore fait en caisse)" : ""}`
        : "";
      return `${x.article}${menu}`;
    }),
  )}`;
}

async function retiresMenu(): Promise<string> {
  const r = (await rupturesOuvertes()).filter((x) => x.r.produits.length > 0);
  if (r.length === 0) return "Aucun produit retiré du menu.";
  return `Retirés du menu :${liste(
    r.map((x) => {
      const etat = x.menu?.statut === "a_retirer" ? " : à désactiver en caisse" : x.menu?.statut === "retire" ? " : désactivé en caisse" : "";
      return `${x.r.produits.join(", ")} (${x.article} en rupture)${etat}`;
    }),
  )}`;
}

async function fiche(journee: ISODate) {
  const [{ moteur }, s] = await Promise.all([chargerMoteur(), saisiesFiche(journee)]);
  return { lignes: moteur.fichePreparations(journee, s.saisies), restes: s.restes, compte: s.comptage !== null };
}

async function preparations({ journee }: Contexte): Promise<string> {
  const { lignes, compte } = await fiche(journee);
  const aFaire = lignes.filter((l) => l.aPreparer > 0).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  const sansComptage = compte ? "" : " Restes du matin pas encore comptés : rien n'est déduit.";
  if (aFaire.length === 0) return compte ? "Rien à préparer : le reste compté couvre la journée." : `Rien à préparer d'après la fiche.${sansComptage}`;
  // Toute la fiche : c'est ce que la cuisine répartit entre les postes.
  const lignes_ = aFaire.map((l) => `${l.nom} : ${quantite(l.aPreparer, l.estPiece, l.unite)}`);
  return `${aFaire.length} à préparer d'après la fiche du jour :${liste(lignes_, 30)}${sansComptage ? `\n${sansComptage.trim()}` : ""}`;
}

async function restes({ journee }: Contexte): Promise<string> {
  const { lignes, restes, compte } = await fiche(journee);
  if (!compte) return "Comptage du matin pas encore validé : restes inconnus.";
  const r = lignes
    .filter((l) => (restes.get(l.articleId) ?? 0) > 0)
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr"))
    .map((l) => `${l.nom} : ${quantite(restes.get(l.articleId) ?? 0, l.estPiece, l.unite)}`);
  return r.length === 0 ? "Aucun reste compté ce matin." : `Restes comptés ce matin :${liste(r, 30)}`;
}

async function livraisons({ journee }: Contexte): Promise<string> {
  const l = await livraisonsAttendues(journee);
  if (l.length === 0) return "Aucune livraison attendue aujourd'hui.";
  const aRecevoir = l.filter((x) => x.reception?.statut !== "validee" && !x.nonLivreeSignalee);
  if (aRecevoir.length === 0) return "Toutes les livraisons attendues sont reçues.";
  return `${aRecevoir.length} à recevoir :${liste(aRecevoir.map((x) => `${x.fournisseur}${x.enRetard ? ", en retard" : ""}${x.reception?.statut === "brouillon" ? ", réception en cours" : ""}`))}`;
}

async function connexions({ journee, maintenant }: Contexte): Promise<string> {
  const debut = finJourneeExploitation(ajouterJours(journee, -1));
  const [postes, sessions] = await Promise.all([
    db
      .select({ id: schema.postes.id, nom: schema.postes.nom })
      .from(schema.postes)
      .where(and(eq(schema.postes.actif, true), ne(schema.postes.role, "proprietaire")))
      .orderBy(schema.postes.ordre),
    db
      .selectDistinct({ posteId: schema.sessions.posteId })
      .from(schema.sessions)
      .where(and(gte(schema.sessions.creeLe, debut), lte(schema.sessions.creeLe, maintenant))),
  ]);
  const connectes = new Set(sessions.map((s) => s.posteId));
  const absents = postes.filter((p) => !connectes.has(p.id));
  if (absents.length === 0) return `Les ${postes.length} postes se sont connectés aujourd'hui.`;
  const n = postes.length - absents.length;
  return `${n} ${pluriel(n, "poste connecté", "postes connectés")} sur ${postes.length} aujourd'hui. Pas encore connectés : ${enLigne(absents.map((p) => p.nom), 12)}.`;
}

const STATUTS_OUVERTS = ["a_faire", "a_refaire", "en_retard", "bloquee"] as const;

const binome = alias(schema.postes, "binome");

async function tachesOuvertes({ journee, tacheId }: Contexte) {
  const rows = await db
    .select({
      id: schema.taches.id,
      titre: schema.taches.titre,
      statut: schema.taches.statut,
      echeance: schema.taches.echeance,
      poste: schema.postes.nom,
      binome: binome.nom,
    })
    .from(schema.taches)
    .innerJoin(schema.postes, eq(schema.postes.id, schema.taches.posteId))
    .leftJoin(binome, eq(binome.id, schema.taches.posteBinomeId))
    .where(and(eq(schema.taches.journee, journee), inArray(schema.taches.statut, [...STATUTS_OUVERTS])))
    .orderBy(schema.taches.echeance, schema.taches.id);
  return rows.filter((r) => r.id !== tacheId);
}

type TacheOuverte = Awaited<ReturnType<typeof tachesOuvertes>>[number];

/** « Titre (Poste) », « Titre (Poste ou Binôme) » pour une tâche partagée. */
function tacheEtPoste(r: TacheOuverte, suite = ""): string {
  return `${r.titre} (${r.poste}${r.binome ? ` ou ${r.binome}` : ""}${suite})`;
}

function estEnRetard(r: TacheOuverte, maintenant: Date): boolean {
  return r.statut === "en_retard" || r.statut === "bloquee" || r.echeance <= maintenant;
}

async function retards(ctx: Contexte): Promise<string> {
  const t = (await tachesOuvertes(ctx)).filter((r) => estEnRetard(r, ctx.maintenant));
  if (t.length === 0) return "Aucune tâche en retard.";
  return `${t.length} en retard :${liste(t.map((r) => tacheEtPoste(r, r.statut === "bloquee" ? ", bloquée" : "")))}`;
}

async function restantes(ctx: Contexte): Promise<string> {
  const t = await tachesOuvertes(ctx);
  if (t.length === 0) return "Toutes les tâches du jour sont faites.";
  return `${t.length} encore à faire :${liste(t.map((r) => tacheEtPoste(r)), 10)}`;
}

/** Fin de service : les tâches de fermeture à venir, avec leur heure, pour dire qui fait quoi. */
async function fermeture(ctx: Contexte): Promise<string> {
  const t = await tachesOuvertes(ctx);
  const aVenir = t.filter((r) => !estEnRetard(r, ctx.maintenant));
  const enRetard = t.length - aVenir.length;
  const suite = enRetard > 0 ? `\nEt ${enRetard} ${pluriel(enRetard, "tâche")} du jour en retard : voir l'écran Équipe.` : "";
  if (aVenir.length === 0) return enRetard > 0 ? suite.trim() : "Toutes les tâches du jour sont faites.";
  return `${aVenir.length} à faire d'ici la fermeture :${liste(
    aVenir.map((r) => `${heureLocale(r.echeance)} ${tacheEtPoste(r)}`),
    15,
  )}${suite}`;
}

async function pertes({ journee }: Contexte): Promise<string> {
  const [p, total] = await Promise.all([pertesEntre(journee, journee), totalPertesDuJour(journee)]);
  if (p.length === 0) return "Aucune perte déclarée aujourd'hui pour l'instant.";
  const lignes = p.map((x) => {
    const q = Number(x.p.quantite);
    return `${x.article} ${quantite(q, estUnitePiece(x.unite), x.unite)} (${LIBELLE_MOTIF[x.p.motif].toLowerCase()})`;
  });
  return `${p.length} ${pluriel(p.length, "perte")}${total > 0 ? `, ${fmtDH(total)}` : ""} :${liste(lignes)}`;
}

async function sanitaires({ journee, maintenant }: Contexte): Promise<string> {
  const b = await bilanSanitaires(journee, maintenant);
  if (!b) return "Restaurant fermé ce jour-là.";
  if (b.nombre === 0) return "Aucun passage noté aujourd'hui.";
  const ecart = b.plusLongEcartMin !== null ? `, plus long écart ${b.plusLongEcartMin} min` : "";
  return `${b.nombre} ${pluriel(b.nombre, "passage")}${ecart} (objectif : un passage toutes les ${b.intervalleMin} min).`;
}

const ETAT_A_ENVOYER: Record<string, string> = {
  brouillon: "à vérifier et envoyer",
  en_attente_validation: "en attente de validation",
  prete: "validée, à envoyer",
};

/**
 * Prochain jour ouvert : livraisons déjà commandées, livraisons toujours pas reçues, et commandes
 * pas encore envoyées pour une livraison ce jour-là ou avant (les plus lointaines attendent).
 */
async function livraisonsDemain({ journee }: Contexte): Promise<string> {
  const cal = await chargerCalendrier();
  const d = cal.prochainJourOuvert(journee);
  const [l, nonEnvoyees] = await Promise.all([livraisonsAttendues(d), listerCommandes(["brouillon", "en_attente_validation", "prete"])]);
  const prevues = l.filter((x) => x.dateLivraison === d);
  const nonRecues = l.filter((x) => x.dateLivraison < d && x.reception?.statut !== "validee" && !x.nonLivreeSignalee);
  const aEnvoyer = nonEnvoyees.filter((x) => x.c.dateLivraison <= d && x.nbLignes > 0);
  const lignes = [`Livraisons du ${dateCourte(d)} : ${prevues.length ? enLigne(prevues.map((x) => x.fournisseur)) : "aucune commandée"}.`];
  if (nonRecues.length) lignes.push(`Toujours pas reçues : ${enLigne(nonRecues.map((x) => x.fournisseur))}.`);
  if (aEnvoyer.length) lignes.push(`Commandes à envoyer pour cette livraison :${liste(aEnvoyer.map((x) => `${x.fournisseur} : ${ETAT_A_ENVOYER[x.c.statut] ?? x.c.statut}`))}`);
  return lignes.join("\n");
}

async function demain({ journee }: Contexte): Promise<string> {
  const [cal, { pour }] = await Promise.all([chargerCalendrier(), chargerPrevisionniste()]);
  const lendemain = ajouterJours(journee, 1);
  const d = cal.prochainJourOuvert(journee);
  const service = await serviceDuJour(d);
  const detail = `${fmtDH(pour(d).ca)} prévus${service ? `, service de ${heureLocale(service.debut)} à ${heureLocale(service.fin)}` : ""}`;
  if (d === lendemain) return `Demain, ${dateLongue(d)} : ${detail}.`;
  return `Demain ${nomJour(lendemain)} : fermé. Prochain service ${dateLongue(d)} : ${detail}.`;
}

const CALCULS: Record<Repere, (ctx: Contexte) => Promise<string>> = {
  connexions,
  previsionnel,
  veille,
  ruptures,
  retires_menu: retiresMenu,
  preparations,
  restes,
  livraisons,
  retards,
  restantes,
  pertes,
  sanitaires,
  livraisons_demain: livraisonsDemain,
  demain,
  fermeture,
};

/**
 * Calcule les infos demandées pour une journée. Une info qui ne peut pas être calculée est
 * remplacée par « Info indisponible » : la tâche reste lisible.
 */
export async function infosDuJour(
  reperes: readonly Repere[],
  journee: ISODate,
  options: { maintenant?: Date; tacheId?: number | null } = {},
): Promise<InfosDuJour> {
  const ctx: Contexte = { journee, maintenant: options.maintenant ?? new Date(), tacheId: options.tacheId ?? null };
  const uniques = [...new Set(reperes)];
  const valeurs = await Promise.all(
    uniques.map(async (r) => {
      try {
        return await CALCULS[r](ctx);
      } catch (e) {
        console.error(`Info du jour « ${r} » :`, e);
        return "Info indisponible.";
      }
    }),
  );
  return Object.fromEntries(uniques.map((r, i) => [r, valeurs[i]]));
}
