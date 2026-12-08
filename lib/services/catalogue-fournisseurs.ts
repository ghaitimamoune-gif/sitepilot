/**
 * Import du catalogue fournisseurs relevé sur les factures : fournisseurs réels, articles qu'ils
 * livrent (désignation, unité de commande telle que sur le BL, conditionnement) et dernier prix
 * connu. Rejouable : un fournisseur est retrouvé par son nom, un lien par article et fournisseur,
 * un prix déjà connu (même date, même montant) n'est pas ressaisi. Un champ absent du catalogue
 * garde la valeur saisie dans l'application (numéro WhatsApp ajouté depuis, par exemple).
 *
 * Les fournisseurs de départ nommés dans `remplace` (fiches d'exemple) sont archivés et leurs
 * liens désactivés : un article qu'aucun fournisseur réel ne livre apparaît « sans fournisseur ».
 * Le catalogue importé est conservé en base : la version de test le réapplique à chaque
 * rechargement de la démonstration.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { enregistrerFournisseur, enregistrerPrix, lierArticleFournisseur, prixHorsTaxe } from "./catalogue";
import { journaliser, type Acteur } from "./journal";

const prixSchema = z.object({
  montant: z.number().positive("le prix doit être positif"),
  tvaPct: z.number().min(0).max(100),
  /** Prix relevé TTC sur la facture (sinon HT). */
  ttc: z.boolean().default(false),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date au format AAAA-MM-JJ"),
});

const lienSchema = z.object({
  article: z.string().trim().min(1),
  designation: z.string().trim().nullish(),
  reference: z.string().trim().nullish(),
  /** Unité de commande telle qu'écrite sur le BL (kg, seau de 3,6 L, pack de 18…). */
  uniteCommande: z.string().trim().min(1),
  /** Nombre d'unités de comptage de l'article par unité de commande. */
  qteParUniteCommande: z.number().positive(),
  prix: prixSchema.optional(),
});

const fournisseurSchema = z.object({
  nom: z.string().trim().min(1),
  raisonSociale: z.string().trim().nullish(),
  ice: z.string().trim().nullish(),
  contact: z.string().trim().nullish(),
  whatsapp: z.string().trim().nullish(),
  // Champ absent : valeur de la fiche existante (saisie dans l'application), sinon valeur par défaut.
  joursLivraison: z.array(z.number().int().min(0).max(6)).optional(),
  heureLimite: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "heure au format HH:MM")
    .nullish(),
  delaiJours: z.number().int().min(1).optional(),
  validationRequise: z.boolean().optional(),
  achatDirect: z.boolean().optional(),
  statut: z.enum(["actif", "a_verifier"]).optional(),
  articles: z.array(lienSchema).default([]),
});

export const schemaCatalogueFournisseurs = z.object({
  source: z.string().optional(),
  remplace: z.array(z.string().trim().min(1)).default([]),
  fournisseurs: z.array(fournisseurSchema).min(1, "aucun fournisseur"),
});

export type CatalogueFournisseurs = z.infer<typeof schemaCatalogueFournisseurs>;

export interface BilanCatalogue {
  fournisseursCrees: string[];
  fournisseursMisAJour: string[];
  liens: number;
  prixAjoutes: number;
  prixDejaConnus: number;
  /** Fiches d'exemple archivées. */
  archives: string[];
  /** Articles achetés (hors préparations) qu'aucun fournisseur actif ne livre. */
  articlesSansFournisseur: string[];
}

/** Nom comparé sans casse, accents, apostrophes typographiques ni espaces superflus. */
export function cleNom(nom: string): string {
  return nom
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Valeur du catalogue si elle y figure, sinon celle de la fiche existante, sinon la valeur par défaut. */
function garder<T>(valeur: T | undefined, actuelle: T | undefined, defaut: T): T {
  if (valeur !== undefined) return valeur;
  return actuelle !== undefined ? actuelle : defaut;
}

function lireCatalogue(brut: unknown): CatalogueFournisseurs {
  const r = schemaCatalogueFournisseurs.safeParse(brut);
  if (r.success) return r.data;
  const lignes = r.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "catalogue"} : ${i.message}`);
  throw new Error(`Catalogue illisible :\n${lignes.join("\n")}`);
}

export async function importerCatalogueFournisseurs(
  acteur: Acteur,
  brut: unknown,
  options: { log?: (m: string) => void; conserver?: boolean; auteur?: string } = {},
): Promise<BilanCatalogue> {
  const log = options.log ?? (() => undefined);
  const cat = lireCatalogue(brut);

  // Tout est vérifié avant la première écriture : un article inconnu n'importe rien.
  const articles = await db
    .select({ id: schema.articles.id, nom: schema.articles.nom, nature: schema.articles.nature, statut: schema.articles.statut })
    .from(schema.articles);
  const articleParCle = new Map(articles.map((a) => [cleNom(a.nom), a]));
  const inconnus = new Set<string>();
  const doublons: string[] = [];
  const nomsFournisseurs = new Set<string>();
  for (const f of cat.fournisseurs) {
    if (nomsFournisseurs.has(cleNom(f.nom))) doublons.push(`fournisseur ${f.nom} en double`);
    nomsFournisseurs.add(cleNom(f.nom));
    const vus = new Set<number>();
    for (const l of f.articles) {
      const a = articleParCle.get(cleNom(l.article));
      if (!a) {
        inconnus.add(l.article);
        continue;
      }
      if (vus.has(a.id)) doublons.push(`${l.article} deux fois chez ${f.nom}`);
      vus.add(a.id);
    }
  }
  if (inconnus.size > 0) throw new Error(`Articles inconnus dans le catalogue : ${[...inconnus].join(", ")}. Créez-les ou corrigez leur nom, puis relancez l'import.`);
  if (doublons.length > 0) throw new Error(`Catalogue incohérent : ${doublons.join(" ; ")}.`);

  const existants = await db.select().from(schema.fournisseurs);
  const fournisseurParCle = new Map(existants.map((f) => [cleNom(f.nom), f]));
  const bilan: BilanCatalogue = { fournisseursCrees: [], fournisseursMisAJour: [], liens: 0, prixAjoutes: 0, prixDejaConnus: 0, archives: [], articlesSansFournisseur: [] };

  for (const f of cat.fournisseurs) {
    const existant = fournisseurParCle.get(cleNom(f.nom));
    const id = await enregistrerFournisseur(acteur, existant?.id ?? null, {
      nom: existant?.nom ?? f.nom,
      raisonSociale: garder(f.raisonSociale, existant?.raisonSociale, null),
      ice: garder(f.ice, existant?.ice, null),
      contact: garder(f.contact, existant?.contact, null),
      whatsapp: garder(f.whatsapp, existant?.whatsapp, null),
      joursLivraison: garder(f.joursLivraison, existant?.joursLivraison, []),
      heureLimite: garder(f.heureLimite, existant?.heureLimite, null),
      delaiJours: garder(f.delaiJours, existant?.delaiJours, 1),
      validationRequise: garder(f.validationRequise, existant?.validationRequise, false),
      achatDirect: garder(f.achatDirect, existant?.achatDirect, false),
      // Fournisseur présent sur les factures : une fiche archivée redevient active.
      statut: f.statut ?? (existant?.statut === "a_verifier" ? "a_verifier" : "actif"),
    });
    (existant ? bilan.fournisseursMisAJour : bilan.fournisseursCrees).push(f.nom);
    const liensAvant = new Map<number, typeof schema.articleFournisseurs.$inferSelect>();
    if (existant) {
      const rows = await db.select().from(schema.articleFournisseurs).where(eq(schema.articleFournisseurs.fournisseurId, existant.id));
      for (const af of rows) liensAvant.set(af.articleId, af);
    }
    let nouveauxPrix = 0;
    for (const l of f.articles) {
      const article = articleParCle.get(cleNom(l.article))!;
      const avant = liensAvant.get(article.id);
      const lienId = await lierArticleFournisseur(acteur, {
        articleId: article.id,
        fournisseurId: id,
        uniteCommande: l.uniteCommande,
        qteParUniteCommande: l.qteParUniteCommande,
        reference: garder(l.reference, avant?.reference, null),
        designation: garder(l.designation, avant?.designation, null),
        actif: true,
      });
      bilan.liens++;
      if (!l.prix) continue;
      const ht = prixHorsTaxe(l.prix.montant, l.prix.tvaPct, l.prix.ttc);
      const memeJour = await db
        .select({ prixHt: schema.prix.prixHt })
        .from(schema.prix)
        .where(and(eq(schema.prix.articleFournisseurId, lienId), eq(schema.prix.date, l.prix.date)));
      if (memeJour.some((p) => Math.abs(Number(p.prixHt) - ht) < 0.005)) {
        bilan.prixDejaConnus++;
        continue;
      }
      await enregistrerPrix(acteur, { articleFournisseurId: lienId, montant: l.prix.montant, tvaPct: l.prix.tvaPct, estTtc: l.prix.ttc, date: l.prix.date });
      bilan.prixAjoutes++;
      nouveauxPrix++;
    }
    log(`  ${f.nom} : ${f.articles.length} article(s), ${nouveauxPrix} prix ajouté(s)${existant ? " (fiche mise à jour)" : ""}`);
  }

  // Fiches d'exemple remplacées par les fournisseurs réels.
  for (const nom of cat.remplace) {
    if (nomsFournisseurs.has(cleNom(nom))) continue;
    const f = fournisseurParCle.get(cleNom(nom));
    if (!f) continue;
    await db.update(schema.articleFournisseurs).set({ actif: false }).where(eq(schema.articleFournisseurs.fournisseurId, f.id));
    if (f.statut !== "archive") {
      await db.update(schema.fournisseurs).set({ statut: "archive" }).where(eq(schema.fournisseurs.id, f.id));
      await journaliser(acteur, "fournisseur", "archiver", { entiteId: f.id, avant: { statut: f.statut }, apres: { statut: "archive", motif: "remplacé par le catalogue des factures" } });
    }
    bilan.archives.push(f.nom);
  }

  const livres = await db
    .select({ articleId: schema.articleFournisseurs.articleId })
    .from(schema.articleFournisseurs)
    .innerJoin(schema.fournisseurs, eq(schema.fournisseurs.id, schema.articleFournisseurs.fournisseurId))
    .where(and(eq(schema.articleFournisseurs.actif, true), ne(schema.fournisseurs.statut, "archive")));
  const couverts = new Set(livres.map((x) => x.articleId));
  bilan.articlesSansFournisseur = articles
    .filter((a) => a.nature !== "preparation" && a.statut !== "archive" && !couverts.has(a.id))
    .map((a) => a.nom)
    .sort((x, y) => x.localeCompare(y, "fr"));

  if (options.conserver !== false) {
    await db.insert(schema.cataloguesFournisseurs).values({ contenu: cat, bilan, importePar: options.auteur ?? null });
  }
  await journaliser(acteur, "catalogue_fournisseurs", "importer", {
    apres: { fournisseurs: cat.fournisseurs.length, liens: bilan.liens, prixAjoutes: bilan.prixAjoutes, archives: bilan.archives },
  });
  return bilan;
}

/** Dernier catalogue importé (réappliqué au rechargement de la version de test), ou null. */
export async function dernierCatalogueFournisseurs(): Promise<CatalogueFournisseurs | null> {
  const [c] = await db.select().from(schema.cataloguesFournisseurs).orderBy(desc(schema.cataloguesFournisseurs.id)).limit(1);
  return c ? lireCatalogue(c.contenu) : null;
}
