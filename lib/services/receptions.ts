import { and, asc, desc, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { db, schema, type Tx } from "@/lib/db";
import { journeeExploitation, type ISODate } from "@/lib/dates";
import { creerAlerte } from "./alertes";
import { ajouterLigneManuelle } from "./commandes";
import { journaliser, type Acteur } from "./journal";
import { chargerMoteur } from "./moteur";
import { chargerParametres, nombreDepuis } from "./parametres";
import { compterPhotos } from "./photos";
import { leverRupture } from "./ruptures";
import { enregistrerMouvement } from "./stock";
import { validerTacheLiee } from "./taches";

export type EtatLigneReception = (typeof schema.etatLigneReceptionEnum.enumValues)[number];
export type DecisionReception = (typeof schema.decisionReceptionEnum.enumValues)[number];

export const LIBELLE_ETAT_LIGNE: Record<EtatLigneReception, string> = {
  conforme: "Conforme",
  ecart: "Écart",
  non_livre: "Non livré",
  en_plus: "En plus",
};

export const LIBELLE_DECISION: Record<DecisionReception, string> = {
  accepte: "Accepté",
  accepte_reserve: "Accepté avec réserve",
  refuse: "Refusé",
};

/**
 * Unité de saisie à la réception : celle du bon de livraison. Si le fournisseur livre l'article
 * dans une unité de commande (seau de 3,6 L, pack de 18, sachet de 1,5 kg, litre d'huile…), on
 * saisit dans cette unité, au prix du BL. Sinon, un article compté à la pièce mais acheté au poids
 * (le cheddar en tranches de 20 g) se réceptionne au poids : 1 kg = 50 tranches.
 * `facteur` = unités de comptage par unité de réception.
 */
export function uniteReception(
  a: { uniteComptage: string; estPiece: boolean; poidsUnitaire?: number | null; unitePoids?: string | null } | undefined,
  lien?: { uniteCommande: string; qteParUniteCommande: string | number } | null,
): { unite: string; facteur: number } {
  if (!a) return { unite: "", facteur: 1 };
  if (lien) {
    const unite = lien.uniteCommande.trim();
    const facteur = Number(lien.qteParUniteCommande) || 1;
    if (unite && !(facteur === 1 && unite === a.uniteComptage)) return { unite, facteur };
  }
  if (a.estPiece && a.poidsUnitaire && a.poidsUnitaire > 0 && a.unitePoids) return { unite: a.unitePoids, facteur: 1 / a.poidsUnitaire };
  return { unite: a.uniteComptage, facteur: 1 };
}

/** Liens actifs article-fournisseur d'un fournisseur, par article (unité du BL à la réception). */
async function liensDuFournisseur(fournisseurId: number, ex: Tx | typeof db = db) {
  const rows = await ex
    .select()
    .from(schema.articleFournisseurs)
    .where(and(eq(schema.articleFournisseurs.fournisseurId, fournisseurId), eq(schema.articleFournisseurs.actif, true)));
  return new Map(rows.map((af) => [af.articleId, af]));
}

export interface PrixReference {
  /** Prix HT par unité de comptage. */
  prix: number;
  fournisseur: string;
  date: ISODate;
  /** Vrai si le prix vient de ce même fournisseur (sinon : meilleur prix connu ailleurs). */
  memeFournisseur: boolean;
}

/**
 * Matrice des prix d'achat : pour chaque article, dernier prix connu chez ce fournisseur,
 * à défaut le plus bas des derniers prix des autres fournisseurs. Prix par unité de comptage.
 */
export async function prixReferences(fournisseurId: number, articleIds: number[], ex: Tx | typeof db = db): Promise<Map<number, PrixReference>> {
  const res = new Map<number, PrixReference>();
  if (articleIds.length === 0) return res;
  const rows = await ex
    .select({
      articleId: schema.articleFournisseurs.articleId,
      fournisseurId: schema.articleFournisseurs.fournisseurId,
      qte: schema.articleFournisseurs.qteParUniteCommande,
      prixHt: schema.prix.prixHt,
      date: schema.prix.date,
      fournisseur: schema.fournisseurs.nom,
    })
    .from(schema.prix)
    .innerJoin(schema.articleFournisseurs, eq(schema.articleFournisseurs.id, schema.prix.articleFournisseurId))
    .innerJoin(schema.fournisseurs, eq(schema.fournisseurs.id, schema.articleFournisseurs.fournisseurId))
    .where(
      and(
        inArray(schema.articleFournisseurs.articleId, articleIds),
        // Les autres fournisseurs ne comptent que s'ils livrent encore l'article (fiches d'exemple archivées exclues).
        or(eq(schema.articleFournisseurs.fournisseurId, fournisseurId), and(eq(schema.articleFournisseurs.actif, true), ne(schema.fournisseurs.statut, "archive"))),
      ),
    )
    .orderBy(desc(schema.prix.date), desc(schema.prix.id));
  const vus = new Set<string>();
  const autres = new Map<number, PrixReference>();
  for (const r of rows) {
    const cle = `${r.articleId}|${r.fournisseurId}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    const prix = Number(r.prixHt) / (Number(r.qte) || 1);
    if (r.fournisseurId === fournisseurId) {
      res.set(r.articleId, { prix, fournisseur: r.fournisseur, date: r.date, memeFournisseur: true });
    } else {
      const a = autres.get(r.articleId);
      if (!a || prix < a.prix) autres.set(r.articleId, { prix, fournisseur: r.fournisseur, date: r.date, memeFournisseur: false });
    }
  }
  for (const [id, a] of autres) if (!res.has(id)) res.set(id, a);
  return res;
}

/** Fournisseurs à proposer : ceux dont une commande est attendue viennent en tête. */
export async function fournisseursPourReception() {
  const [fournisseurs, attendues] = await Promise.all([
    db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.statut, "actif")).orderBy(asc(schema.fournisseurs.nom)),
    db
      .select({ fournisseurId: schema.commandes.fournisseurId, dateLivraison: schema.commandes.dateLivraison, id: schema.commandes.id })
      .from(schema.commandes)
      .where(inArray(schema.commandes.statut, ["envoyee", "recue_partiellement"]))
      .orderBy(asc(schema.commandes.dateLivraison)),
  ]);
  const aVerifier = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.statut, "a_verifier")).orderBy(asc(schema.fournisseurs.nom));
  const attenduParF = new Map<number, { commandeId: number; dateLivraison: ISODate }>();
  for (const a of attendues) if (!attenduParF.has(a.fournisseurId)) attenduParF.set(a.fournisseurId, { commandeId: a.id, dateLivraison: a.dateLivraison });
  const tous = [...fournisseurs, ...aVerifier];
  // Produits associés à chaque fournisseur, pour reconnaître la livraison d'un coup d'œil.
  const [afRows, charge] = await Promise.all([
    db.select({ fournisseurId: schema.articleFournisseurs.fournisseurId, articleId: schema.articleFournisseurs.articleId }).from(schema.articleFournisseurs).where(eq(schema.articleFournisseurs.actif, true)),
    chargerMoteur(),
  ]);
  const produits = (fournisseurId: number) =>
    afRows
      .filter((x) => x.fournisseurId === fournisseurId)
      .map((x) => charge.articles.get(x.articleId))
      .filter((a): a is NonNullable<typeof a> => !!a && a.statut !== "archive")
      .map((a) => a.nom)
      .sort((x, y) => x.localeCompare(y, "fr"));
  const avec = tous.filter((f) => attenduParF.has(f.id)).map((f) => ({ ...f, attendue: attenduParF.get(f.id)!, produits: produits(f.id) }));
  const sans = tous.filter((f) => !attenduParF.has(f.id)).map((f) => ({ ...f, attendue: null, produits: produits(f.id) }));
  return [...avec, ...sans];
}

export async function receptionsDuJour(date: ISODate = journeeExploitation()) {
  return db
    .select({ r: schema.receptions, fournisseur: schema.fournisseurs.nom, prenom: schema.personnes.prenom })
    .from(schema.receptions)
    .innerJoin(schema.fournisseurs, eq(schema.fournisseurs.id, schema.receptions.fournisseurId))
    .leftJoin(schema.personnes, eq(schema.personnes.id, schema.receptions.personneId))
    .where(eq(schema.receptions.date, date))
    .orderBy(desc(schema.receptions.creeLe));
}

export async function historiqueReceptions(limite = 50) {
  return db
    .select({ r: schema.receptions, fournisseur: schema.fournisseurs.nom, prenom: schema.personnes.prenom })
    .from(schema.receptions)
    .innerJoin(schema.fournisseurs, eq(schema.fournisseurs.id, schema.receptions.fournisseurId))
    .leftJoin(schema.personnes, eq(schema.personnes.id, schema.receptions.personneId))
    .orderBy(desc(schema.receptions.creeLe))
    .limit(limite);
}

/** Une réception par livraison : fournisseur et bon de livraison. */
export async function creerReception(
  acteur: Acteur,
  options: { fournisseurId: number; parSuppleant: boolean; achatDirect?: boolean },
): Promise<number> {
  const [f] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, options.fournisseurId));
  if (!f) throw new Error("Fournisseur introuvable.");
  const achatDirect = options.achatDirect ?? f.achatDirect;
  // Une réception déjà commencée aujourd'hui pour ce fournisseur est reprise, pas dupliquée
  // (sinon chaque appui sur « Réceptionner » laissait une réception inachevée de plus).
  const [enCours] = await db
    .select({ id: schema.receptions.id })
    .from(schema.receptions)
    .where(
      and(
        eq(schema.receptions.fournisseurId, f.id),
        eq(schema.receptions.date, journeeExploitation()),
        eq(schema.receptions.statut, "brouillon"),
        eq(schema.receptions.achatDirect, achatDirect),
        isNull(schema.receptions.rectifieId),
      ),
    )
    .orderBy(desc(schema.receptions.id))
    .limit(1);
  if (enCours) return enCours.id;
  // Commande attendue la plus ancienne de ce fournisseur, si elle existe.
  const [attendue] = achatDirect
    ? []
    : await db
        .select()
        .from(schema.commandes)
        .where(and(eq(schema.commandes.fournisseurId, f.id), inArray(schema.commandes.statut, ["envoyee", "recue_partiellement"])))
        .orderBy(asc(schema.commandes.dateLivraison), asc(schema.commandes.id))
        .limit(1);
  const [r] = await db
    .insert(schema.receptions)
    .values({
      fournisseurId: f.id,
      commandeId: attendue?.id ?? null,
      date: journeeExploitation(),
      posteId: acteur.posteId!,
      personneId: acteur.personneId!,
      parSuppleant: options.parSuppleant,
      achatDirect,
    })
    .returning({ id: schema.receptions.id });
  await journaliser(acteur, "reception", "creer", { entiteId: r.id, apres: { fournisseurId: f.id, commandeId: attendue?.id ?? null, parSuppleant: options.parSuppleant } });
  return r.id;
}

export interface ReceptionVue {
  reception: typeof schema.receptions.$inferSelect;
  fournisseur: typeof schema.fournisseurs.$inferSelect;
  lignes: {
    id: number;
    articleId: number;
    nom: string;
    unite: string;
    estPiece: boolean;
    qteRecue: number;
    qteRefusee: number;
    motifRefus: string | null;
    qteCommandee: number | null;
    etat: EtatLigneReception | null;
    prixHt: number | null;
    tvaPct: number | null;
    /** Unité de saisie (kg pour le cheddar) et nombre d'unités de comptage par unité de saisie. */
    uniteSaisie: string;
    facteur: number;
    /** Prix de la matrice, par unité de comptage. */
    reference: PrixReference | null;
  }[];
  /** Articles que ce fournisseur livre habituellement (proposés en premier ; ceux de la commande attendue d'abord). */
  articlesFournisseur: { id: number; nom: string; unite: string; commande: boolean }[];
  nbPhotos: number;
  /** Écart au-dessus de la matrice qui déclenche l'alerte « prix élevé ». */
  seuilPrix: number;
}

export async function receptionVue(receptionId: number): Promise<ReceptionVue | null> {
  const [r] = await db.select().from(schema.receptions).where(eq(schema.receptions.id, receptionId));
  if (!r) return null;
  const [f] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, r.fournisseurId));
  const [lignes, charge, afRows, photos, p, commandees] = await Promise.all([
    db.select().from(schema.receptionLignes).where(eq(schema.receptionLignes.receptionId, receptionId)).orderBy(asc(schema.receptionLignes.id)),
    chargerMoteur(),
    liensDuFournisseur(r.fournisseurId),
    compterPhotos("reception", [receptionId]),
    chargerParametres(),
    r.commandeId
      ? db.select({ articleId: schema.commandeLignes.articleId }).from(schema.commandeLignes).where(eq(schema.commandeLignes.commandeId, r.commandeId))
      : Promise.resolve([] as { articleId: number }[]),
  ]);
  // Pour une réception en cours, la matrice sert de contrôle des prix du BL.
  const references = r.statut === "brouillon" ? await prixReferences(r.fournisseurId, lignes.map((l) => l.articleId)) : new Map<number, PrixReference>();
  const enCommande = new Set(commandees.map((c) => c.articleId));
  return {
    reception: r,
    fournisseur: f,
    seuilPrix: nombreDepuis(p, "seuil_hausse_prix"),
    lignes: lignes.map((l) => {
      const a = charge.articles.get(l.articleId);
      const saisie = uniteReception(a, afRows.get(l.articleId));
      return {
        id: l.id,
        articleId: l.articleId,
        nom: a?.nom ?? `Article ${l.articleId}`,
        unite: a?.uniteComptage ?? "",
        estPiece: a?.estPiece ?? false,
        qteRecue: Number(l.qteRecue),
        qteRefusee: Number(l.qteRefusee),
        motifRefus: l.motifRefus,
        qteCommandee: l.qteCommandee === null ? null : Number(l.qteCommandee),
        etat: l.etat,
        prixHt: l.prixHt === null ? null : Number(l.prixHt),
        tvaPct: l.tvaPct === null ? null : Number(l.tvaPct),
        uniteSaisie: saisie.unite,
        facteur: saisie.facteur,
        reference: references.get(l.articleId) ?? null,
      };
    }),
    articlesFournisseur: [...new Set([...enCommande, ...afRows.keys()])]
      .map((id) => charge.articles.get(id))
      .filter((a): a is NonNullable<typeof a> => !!a && a.statut !== "archive")
      .map((a) => ({ id: a.id, nom: a.nom, unite: uniteReception(a, afRows.get(a.id)).unite, commande: enCommande.has(a.id) }))
      .sort((x, y) => Number(y.commande) - Number(x.commande) || x.nom.localeCompare(y.nom, "fr")),
    nbPhotos: photos.get(receptionId) ?? 0,
  };
}

async function exigerBrouillon(receptionId: number) {
  const [r] = await db.select().from(schema.receptions).where(eq(schema.receptions.id, receptionId));
  if (!r) throw new Error("Réception introuvable.");
  if (r.statut !== "brouillon") throw new Error("Une réception validée ne se modifie plus. Faites une réception rectificative.");
  return r;
}

/** Les quantités commandées ne sont jamais affichées avant la validation : on ne stocke ici que le reçu. */
export async function saisirLigneReception(
  acteur: Acteur,
  receptionId: number,
  articleId: number,
  valeurs: { qteRecue?: number | null; qteRefusee?: number | null; motifRefus?: string | null; prixHt?: number | null; tvaPct?: number | null },
  options: { enUniteReception?: boolean } = {},
): Promise<void> {
  const r = await exigerBrouillon(receptionId);
  if (options.enUniteReception) {
    // Quantités et prix saisis comme sur le BL (seau, pack, kg pour le cheddar) : conversion en unités de comptage.
    const { facteur } = uniteReception((await chargerMoteur()).articles.get(articleId), (await liensDuFournisseur(r.fournisseurId)).get(articleId));
    if (facteur !== 1) {
      valeurs = { ...valeurs };
      if (valeurs.qteRecue != null) valeurs.qteRecue = valeurs.qteRecue * facteur;
      if (valeurs.qteRefusee != null) valeurs.qteRefusee = valeurs.qteRefusee * facteur;
      if (valeurs.prixHt != null) valeurs.prixHt = valeurs.prixHt / facteur;
    }
  }
  const set: Partial<typeof schema.receptionLignes.$inferInsert> = { saisiLe: new Date() };
  if (valeurs.qteRecue !== undefined) set.qteRecue = String(Math.max(0, valeurs.qteRecue ?? 0));
  if (valeurs.qteRefusee !== undefined) set.qteRefusee = String(Math.max(0, valeurs.qteRefusee ?? 0));
  if (valeurs.motifRefus !== undefined) set.motifRefus = valeurs.motifRefus?.trim() || null;
  if (valeurs.prixHt !== undefined) set.prixHt = valeurs.prixHt === null ? null : String(valeurs.prixHt);
  if (valeurs.tvaPct !== undefined) set.tvaPct = valeurs.tvaPct === null ? null : String(valeurs.tvaPct);
  await db
    .insert(schema.receptionLignes)
    .values({ receptionId, articleId, qteRecue: set.qteRecue ?? "0", qteRefusee: set.qteRefusee ?? "0", motifRefus: set.motifRefus ?? null, prixHt: set.prixHt ?? null, tvaPct: set.tvaPct ?? null })
    .onConflictDoUpdate({ target: [schema.receptionLignes.receptionId, schema.receptionLignes.articleId], set });
  void acteur;
}

export async function retirerLigneReception(receptionId: number, articleId: number): Promise<void> {
  await exigerBrouillon(receptionId);
  await db.delete(schema.receptionLignes).where(and(eq(schema.receptionLignes.receptionId, receptionId), eq(schema.receptionLignes.articleId, articleId)));
}

export async function saisirControles(
  acteur: Acteur,
  receptionId: number,
  c: {
    temperature?: number | null;
    dlcOk?: boolean | null;
    emballagesOk?: boolean | null;
    aspectOk?: boolean | null;
    decision?: DecisionReception | null;
    reserve?: string | null;
    montantPaye?: number | null;
  },
): Promise<void> {
  await exigerBrouillon(receptionId);
  await db
    .update(schema.receptions)
    .set({
      temperature: c.temperature === undefined ? undefined : c.temperature === null ? null : String(c.temperature),
      dlcOk: c.dlcOk,
      emballagesOk: c.emballagesOk,
      aspectOk: c.aspectOk,
      decision: c.decision,
      reserve: c.reserve === undefined ? undefined : c.reserve?.trim() || null,
      montantPaye: c.montantPaye === undefined ? undefined : c.montantPaye === null ? null : String(c.montantPaye),
    })
    .where(eq(schema.receptions.id, receptionId));
  void acteur;
}

/** Le prix du BL entre dans la matrice des prix d'achat (le contrôle a lieu avant, dans validerReception). */
async function enregistrerPrixDepuisReception(
  tx: Tx,
  acteur: Acteur,
  r: typeof schema.receptions.$inferSelect,
  l: typeof schema.receptionLignes.$inferSelect,
): Promise<void> {
  if (l.prixHt === null) return;
  let [af] = await tx
    .select()
    .from(schema.articleFournisseurs)
    .where(and(eq(schema.articleFournisseurs.articleId, l.articleId), eq(schema.articleFournisseurs.fournisseurId, r.fournisseurId)));
  if (!af) {
    const [a] = await tx.select().from(schema.articles).where(eq(schema.articles.id, l.articleId));
    [af] = await tx
      .insert(schema.articleFournisseurs)
      .values({ articleId: l.articleId, fournisseurId: r.fournisseurId, uniteCommande: a?.uniteComptage ?? "unité", qteParUniteCommande: "1" })
      .returning();
  }
  // Le prix facture est saisi par unité de comptage ; le catalogue le garde par unité de commande.
  const prixUniteCommande = Number(l.prixHt) * (Number(af.qteParUniteCommande) || 1);
  l = { ...l, prixHt: String(prixUniteCommande) };
  await tx.insert(schema.prix).values({
    articleFournisseurId: af.id,
    prixHt: String(prixUniteCommande),
    tvaPct: l.tvaPct ?? "0",
    date: r.date,
    saisiParPosteId: acteur.posteId,
    saisiParPersonneId: acteur.personneId,
  });
}

/**
 * Validation : au moins un article, toutes les quantités, au moins une photo du bon.
 * Compare ensuite au commandé, met le stock à jour, signale les écarts et lève les ruptures.
 */
export async function validerReception(acteur: Acteur, receptionId: number): Promise<{ ok: true; lignes: ReceptionVue["lignes"] } | { ok: false; erreur: string }> {
  const r = await exigerBrouillon(receptionId);
  const lignes = await db.select().from(schema.receptionLignes).where(eq(schema.receptionLignes.receptionId, receptionId));
  const charge = await chargerMoteur();
  // Tout ce qui manque, en une seule fois, pour que l'employé complète sans essais successifs.
  const aCompleter: string[] = [];
  const nbPhotos = (await compterPhotos("reception", [receptionId])).get(receptionId) ?? 0;
  if (nbPhotos === 0) aCompleter.push("La photo du bon de livraison (le papier du livreur, pas la marchandise).");
  if (lignes.length === 0) aCompleter.push("Au moins un article reçu : ajoutez les articles livrés.");
  for (const l of lignes.filter((x) => Number(x.qteRecue) <= 0 && Number(x.qteRefusee) <= 0)) {
    aCompleter.push(`Quantité reçue de ${charge.articles.get(l.articleId)?.nom ?? `l'article ${l.articleId}`} (retirez la ligne s'il n'a pas été livré).`);
  }
  if (!r.decision) aCompleter.push("La décision : accepté, avec réserve ou refusé.");
  if (aCompleter.length > 0) return { ok: false, erreur: aCompleter.join("\n") };
  const [fournisseur] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, r.fournisseurId));
  const commandeLignes = r.commandeId
    ? await db.select().from(schema.commandeLignes).where(eq(schema.commandeLignes.commandeId, r.commandeId))
    : [];
  const anomalies: string[] = [];
  const manquants: { articleId: number; nom: string; manque: number; unite: string }[] = [];
  const maintenant = new Date();
  const seuilPrix = nombreDepuis(await chargerParametres(), "seuil_hausse_prix");
  // Contrôle des prix du BL contre la matrice, avant d'y ajouter les prix de cette livraison.
  const references = await prixReferences(
    r.fournisseurId,
    lignes.filter((l) => l.prixHt !== null).map((l) => l.articleId),
  );
  const prixEleves: string[] = [];
  const liens = await liensDuFournisseur(r.fournisseurId);
  for (const l of lignes) {
    if (l.prixHt === null) continue;
    const ref = references.get(l.articleId);
    const prix = Number(l.prixHt);
    if (!ref || ref.prix <= 0 || prix <= ref.prix * (1 + seuilPrix)) continue;
    const a = charge.articles.get(l.articleId);
    const { unite, facteur } = uniteReception(a, liens.get(l.articleId));
    prixEleves.push(
      `${a?.nom ?? l.articleId} : ${(prix * facteur).toFixed(2)} DH HT/${unite} sur le BL, matrice ${(ref.prix * facteur).toFixed(2)} DH (${ref.memeFournisseur ? "dernier prix de ce fournisseur" : `meilleur prix : ${ref.fournisseur}`}, ${ref.date}), +${(((prix - ref.prix) / ref.prix) * 100).toFixed(1)} %`,
    );
  }
  await db.transaction(async (tx) => {
    // Réception rectificative : on annule d'abord les mouvements de la réception d'origine.
    if (r.rectifieId) {
      const origine = await tx.select().from(schema.receptionLignes).where(eq(schema.receptionLignes.receptionId, r.rectifieId));
      for (const o of origine) {
        const net = Number(o.qteRecue) - Number(o.qteRefusee);
        if (net === 0) continue;
        await enregistrerMouvement(tx, {
          articleId: o.articleId,
          nature: "correction",
          quantite: -net,
          origineType: "reception_rectificative",
          origineId: receptionId,
          posteId: acteur.posteId,
          personneId: acteur.personneId,
          note: `Annule la réception n° ${r.rectifieId}`,
          at: maintenant,
        });
      }
    }
    const vus = new Set<number>();
    for (const l of lignes) {
      vus.add(l.articleId);
      const a = charge.articles.get(l.articleId);
      const nom = a?.nom ?? `Article ${l.articleId}`;
      const unite = a?.uniteComptage ?? "";
      const recue = Number(l.qteRecue);
      const refusee = Number(l.qteRefusee);
      const entree = Math.max(0, recue - refusee);
      const cl = commandeLignes.find((c) => c.articleId === l.articleId);
      let etat: EtatLigneReception;
      let qteCommandee: number | null = null;
      if (cl) {
        qteCommandee = Number(cl.qteComptage) - Number(cl.qteRecue);
        etat = Math.abs(recue - qteCommandee) < 1e-6 ? "conforme" : "ecart";
        await tx
          .update(schema.commandeLignes)
          .set({ qteRecue: String(Number(cl.qteRecue) + recue) })
          .where(eq(schema.commandeLignes.id, cl.id));
        if (recue < qteCommandee - 1e-6) {
          anomalies.push(`${nom} : reçu ${recue} ${unite} sur ${qteCommandee} commandés`);
          manquants.push({ articleId: l.articleId, nom, manque: qteCommandee - recue, unite });
        } else if (recue > qteCommandee + 1e-6) {
          anomalies.push(`${nom} : reçu ${recue} ${unite} pour ${qteCommandee} commandés`);
        }
      } else {
        etat = r.commandeId ? "en_plus" : "conforme";
        if (r.commandeId) anomalies.push(`${nom} : en plus (${recue} ${unite}), absent de la commande`);
      }
      if (refusee > 0) anomalies.push(`${nom} : ${refusee} ${unite} refusés (${l.motifRefus ?? "sans motif"})`);
      await tx
        .update(schema.receptionLignes)
        .set({ etat, qteCommandee: qteCommandee === null ? null : String(qteCommandee) })
        .where(eq(schema.receptionLignes.id, l.id));
      if (entree > 0) {
        await enregistrerMouvement(tx, {
          articleId: l.articleId,
          nature: "reception",
          quantite: entree,
          origineType: "reception",
          origineId: receptionId,
          posteId: acteur.posteId,
          personneId: acteur.personneId,
          note: fournisseur?.nom ?? null,
          at: maintenant,
        });
        await leverRupture(l.articleId, tx, "Article réceptionné", acteur);
      }
      await enregistrerPrixDepuisReception(tx, acteur, r, l);
    }
    // Articles commandés, absents de la réception : non livrés.
    for (const cl of commandeLignes) {
      if (vus.has(cl.articleId)) continue;
      const restant = Number(cl.qteComptage) - Number(cl.qteRecue);
      if (restant <= 1e-6) continue;
      const a = charge.articles.get(cl.articleId);
      const nom = a?.nom ?? `Article ${cl.articleId}`;
      await tx.insert(schema.receptionLignes).values({
        receptionId,
        articleId: cl.articleId,
        qteRecue: "0",
        qteRefusee: "0",
        qteCommandee: String(restant),
        etat: "non_livre",
      });
      anomalies.push(`${nom} : non livré (${restant} ${a?.uniteComptage ?? ""} commandés)`);
      manquants.push({ articleId: cl.articleId, nom, manque: restant, unite: a?.uniteComptage ?? "" });
    }
    // État de la commande.
    if (r.commandeId) {
      const lignesMaj = await tx.select().from(schema.commandeLignes).where(eq(schema.commandeLignes.commandeId, r.commandeId));
      const complete = lignesMaj.every((c) => Number(c.qteRecue) >= Number(c.qteComptage) - 1e-6);
      await tx
        .update(schema.commandes)
        .set({ statut: complete ? "recue" : "recue_partiellement", modifieLe: maintenant })
        .where(eq(schema.commandes.id, r.commandeId));
    }
    await tx.update(schema.receptions).set({ statut: "validee", valideeLe: maintenant }).where(eq(schema.receptions.id, receptionId));
    // Les manques reviennent dans les lignes à commander, à confirmer par la responsable achats.
    for (const m of manquants) {
      const [af] = await tx
        .select()
        .from(schema.articleFournisseurs)
        .where(and(eq(schema.articleFournisseurs.articleId, m.articleId), eq(schema.articleFournisseurs.fournisseurId, r.fournisseurId)));
      const qteUnite = Number(af?.qteParUniteCommande ?? 1) || 1;
      await ajouterLigneManuelle(acteur, r.fournisseurId, m.articleId, Math.ceil(m.manque / qteUnite - 1e-9), "reception", tx);
    }
    if (anomalies.length > 0) {
      await creerAlerte(
        {
          type: "ecart_reception",
          niveau: "avertissement",
          titre: `Écart de réception : ${fournisseur?.nom ?? ""}`,
          detail: anomalies.join(" ; "),
          objetType: "reception",
          objetId: receptionId,
          roles: ["proprietaire", "resp_achats"],
        },
        tx,
      );
    }
    if (prixEleves.length > 0) {
      await creerAlerte(
        {
          type: "hausse_prix",
          niveau: "avertissement",
          titre: `Prix élevé${prixEleves.length > 1 ? "s" : ""} sur le BL : ${fournisseur?.nom ?? ""}`,
          detail: prixEleves.join(" ; "),
          objetType: "reception",
          objetId: receptionId,
          roles: ["manager", "proprietaire", "resp_achats"],
        },
        tx,
      );
    }
    if (r.decision === "refuse") {
      await creerAlerte(
        {
          type: "ecart_reception",
          niveau: "avertissement",
          titre: `Livraison refusée : ${fournisseur?.nom ?? ""}`,
          detail: r.reserve ?? null,
          objetType: "reception",
          objetId: receptionId,
          roles: ["proprietaire", "resp_achats"],
        },
        tx,
      );
    }
    await journaliser(acteur, "reception", "valider", { entiteId: receptionId, apres: { lignes: lignes.length, anomalies }, tx });
  });
  await validerTacheLiee(acteur, "reception");
  const vue = await receptionVue(receptionId);
  return { ok: true, lignes: vue?.lignes ?? [] };
}

/** Une erreur se corrige par une réception rectificative, avec un motif, visible des propriétaires. */
export async function creerRectificative(acteur: Acteur, originaleId: number, motif: string): Promise<number> {
  const [o] = await db.select().from(schema.receptions).where(eq(schema.receptions.id, originaleId));
  if (!o || o.statut !== "validee") throw new Error("Seule une réception validée se rectifie.");
  if (!motif.trim()) throw new Error("Le motif est obligatoire.");
  const lignes = await db.select().from(schema.receptionLignes).where(eq(schema.receptionLignes.receptionId, originaleId));
  const id = await db.transaction(async (tx) => {
    const [r] = await tx
      .insert(schema.receptions)
      .values({
        fournisseurId: o.fournisseurId,
        commandeId: null,
        date: journeeExploitation(),
        posteId: acteur.posteId!,
        personneId: acteur.personneId!,
        parSuppleant: false,
        achatDirect: o.achatDirect,
        rectifieId: originaleId,
        motifRectification: motif.trim(),
        temperature: o.temperature,
        dlcOk: o.dlcOk,
        emballagesOk: o.emballagesOk,
        aspectOk: o.aspectOk,
        decision: o.decision,
      })
      .returning({ id: schema.receptions.id });
    for (const l of lignes) {
      if (l.etat === "non_livre") continue;
      await tx.insert(schema.receptionLignes).values({ receptionId: r.id, articleId: l.articleId, qteRecue: l.qteRecue, qteRefusee: l.qteRefusee, motifRefus: l.motifRefus });
    }
    await creerAlerte(
      {
        type: "ecart_reception",
        niveau: "information",
        titre: `Réception rectificative n° ${r.id}`,
        detail: `Corrige la réception n° ${originaleId} : ${motif.trim()}`,
        objetType: "reception",
        objetId: r.id,
        roles: ["proprietaire"],
      },
      tx,
    );
    await journaliser(acteur, "reception", "rectifier", { entiteId: r.id, apres: { originaleId, motif }, tx });
    return r.id;
  });
  return id;
}

/** Commandes envoyées pour aujourd'hui sans réception à l'heure limite : alerte à la manager, puis aux propriétaires. */
export async function alerterLivraisonsNonReceptionnees(maintenant = new Date()): Promise<number> {
  const p = await chargerParametres();
  const heureLimite = p.heure_limite_reception ?? "12:00";
  const aujourdHui = journeeExploitation(maintenant);
  const { heureLocale } = await import("@/lib/dates");
  const h = heureLocale(maintenant);
  if (h < heureLimite) return 0;
  const attendues = await db
    .select({ c: schema.commandes, fournisseur: schema.fournisseurs.nom })
    .from(schema.commandes)
    .innerJoin(schema.fournisseurs, eq(schema.fournisseurs.id, schema.commandes.fournisseurId))
    .where(and(eq(schema.commandes.statut, "envoyee"), eq(schema.commandes.dateLivraison, aujourdHui)));
  let n = 0;
  for (const { c, fournisseur } of attendues) {
    const [rec] = await db
      .select({ id: schema.receptions.id })
      .from(schema.receptions)
      .where(and(eq(schema.receptions.commandeId, c.id), isNull(schema.receptions.rectifieId)))
      .limit(1);
    if (rec) continue;
    const tardif = h >= ajouterHeure(heureLimite, 2);
    await creerAlerte({
      type: "livraison_non_receptionnee",
      niveau: "avertissement",
      titre: `Livraison non réceptionnée : ${fournisseur}`,
      detail: `Commande n° ${c.id} attendue aujourd'hui, aucune réception saisie à ${h}.`,
      objetType: "commande",
      objetId: c.id,
      roles: tardif ? ["manager", "proprietaire"] : ["manager"],
      cleUnique: `livraison_non_rec:${c.id}:${tardif ? "proprietaires" : "manager"}`,
    });
    n++;
  }
  return n;
}

function ajouterHeure(hhmm: string, heures: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.min(23, h + heures);
  return `${String(t).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export interface LivraisonAttendue {
  commandeId: number;
  fournisseurId: number;
  fournisseur: string;
  dateLivraison: ISODate;
  enRetard: boolean;
  statut: (typeof schema.statutCommandeEnum.enumValues)[number];
  /** Noms des articles commandés, sans les quantités (réception à l'aveugle). */
  articles: string[];
  reception: { id: number; statut: "brouillon" | "validee" } | null;
  nonLivreeSignalee: boolean;
}

/**
 * Livraisons que la manager doit recevoir dans la journée : commandes envoyées pour aujourd'hui,
 * et celles des jours précédents toujours pas (ou pas entièrement) livrées.
 */
export async function livraisonsAttendues(date: ISODate = journeeExploitation()): Promise<LivraisonAttendue[]> {
  const commandes = await db
    .select({ c: schema.commandes, fournisseur: schema.fournisseurs.nom })
    .from(schema.commandes)
    .innerJoin(schema.fournisseurs, eq(schema.fournisseurs.id, schema.commandes.fournisseurId))
    .where(
      or(
        // Close aujourd'hui : livraison signalée « non venue », ou reçue puis soldée (affichée pour mémoire).
        and(eq(schema.commandes.dateLivraison, date), inArray(schema.commandes.statut, ["envoyee", "recue_partiellement", "recue", "cloturee"])),
        and(lt(schema.commandes.dateLivraison, date), inArray(schema.commandes.statut, ["envoyee", "recue_partiellement"])),
      ),
    )
    .orderBy(asc(schema.commandes.dateLivraison), asc(schema.fournisseurs.nom));
  if (commandes.length === 0) return [];
  const ids = commandes.map((x) => x.c.id);
  const [lignes, receptions, signalees, charge] = await Promise.all([
    db.select({ commandeId: schema.commandeLignes.commandeId, articleId: schema.commandeLignes.articleId }).from(schema.commandeLignes).where(inArray(schema.commandeLignes.commandeId, ids)),
    db
      .select({ id: schema.receptions.id, commandeId: schema.receptions.commandeId, statut: schema.receptions.statut })
      .from(schema.receptions)
      .where(and(inArray(schema.receptions.commandeId, ids), isNull(schema.receptions.rectifieId)))
      .orderBy(desc(schema.receptions.id)),
    db
      .select({ cle: schema.alertes.cleUnique })
      .from(schema.alertes)
      .where(inArray(schema.alertes.cleUnique, ids.map((id) => `non_livree:${id}`))),
    chargerMoteur(),
  ]);
  const signalee = new Set(signalees.map((s) => s.cle));
  const vues = commandes.map(({ c, fournisseur }) => {
    const rec = receptions.find((r) => r.commandeId === c.id);
    return {
      commandeId: c.id,
      fournisseurId: c.fournisseurId,
      fournisseur,
      dateLivraison: c.dateLivraison,
      enRetard: c.dateLivraison < date,
      statut: c.statut,
      articles: lignes
        .filter((l) => l.commandeId === c.id)
        .map((l) => charge.articles.get(l.articleId)?.nom ?? `Article ${l.articleId}`)
        .sort((x, y) => x.localeCompare(y, "fr")),
      reception: rec ? { id: rec.id, statut: rec.statut } : null,
      nonLivreeSignalee: signalee.has(`non_livree:${c.id}`),
    };
  });
  // Une commande close sans réception ni signalement (annulée) n'est plus attendue.
  return vues.filter((v) => v.statut !== "cloturee" || v.nonLivreeSignalee || v.reception !== null);
}

/**
 * Livraison qui n'est pas venue : alerte immédiate à la responsable achats et aux propriétaires.
 * La commande est close : elle ne compte plus comme « en commande », et le calcul du jour
 * repropose ce qui manque pour que la responsable achats recommande, chez ce fournisseur ou un autre.
 */
export async function signalerNonLivraison(acteur: Acteur, commandeId: number, motif: string | null): Promise<void> {
  const [c] = await db.select().from(schema.commandes).where(eq(schema.commandes.id, commandeId));
  if (!c || !["envoyee", "recue_partiellement"].includes(c.statut)) throw new Error("Cette commande n'est plus attendue.");
  const [enCours] = await db
    .select({ id: schema.receptions.id })
    .from(schema.receptions)
    .where(and(eq(schema.receptions.commandeId, commandeId), eq(schema.receptions.statut, "brouillon")))
    .limit(1);
  if (enCours) throw new Error("Une réception est en cours pour cette commande : terminez-la, les articles non livrés y seront signalés.");
  const [f] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, c.fournisseurId));
  const charge = await chargerMoteur();
  const lignes = await db.select().from(schema.commandeLignes).where(eq(schema.commandeLignes.commandeId, commandeId));
  const manquants = lignes.filter((l) => Number(l.qteComptage) - Number(l.qteRecue) > 1e-6);
  const critique = manquants.some((l) => {
    const a = charge.articles.get(l.articleId);
    return a?.structurant || a?.critique;
  });
  const detail = manquants
    .map((l) => {
      const a = charge.articles.get(l.articleId);
      return `${a?.nom ?? l.articleId} (${Number(l.qteComptage) - Number(l.qteRecue)} ${a?.uniteComptage ?? ""})`;
    })
    .join(", ");
  await db.transaction(async (tx) => {
    await tx.update(schema.commandes).set({ statut: "cloturee", modifieLe: new Date() }).where(eq(schema.commandes.id, commandeId));
    await creerAlerte(
      {
        type: "livraison_non_receptionnee",
        niveau: critique ? "critique" : "avertissement",
        titre: `Livraison non venue : ${f?.nom ?? ""}`,
        detail: `Commande n° ${commandeId} attendue le ${c.dateLivraison}, non livrée${motif?.trim() ? ` (${motif.trim()})` : ""}. Manque : ${detail || "—"}. À recommander : le calcul du jour repropose ces articles.`,
        objetType: "commande",
        objetId: commandeId,
        roles: ["resp_achats", "proprietaire", "manager"],
        cleUnique: `non_livree:${commandeId}`,
      },
      tx,
    );
    await journaliser(acteur, "commande", "non_livree", { entiteId: commandeId, avant: { statut: c.statut }, apres: { motif: motif?.trim() || null }, tx });
  });
}
