import { and, desc, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { ajouterJours, journeeExploitation, type ISODate } from "@/lib/dates";
import { journaliser, type Acteur } from "./journal";
import { chargerMoteur } from "./moteur";
import { enregistrerMouvement, stocksTheoriques } from "./stock";

/**
 * Économat : la manager en a les clés. Elle sort les produits pour la cuisine, la salle et le ménage.
 *
 * - Nourriture (articles liés aux ventes) : rien à saisir, l'appli déduit déjà la consommation des ventes.
 * - Emballages, entretien, consommables, tenues, petit matériel : elle note la sortie. Le stock de
 *   l'économat baisse aussitôt, la responsable achats voit ce qu'il reste et les propositions de
 *   commande suivent, sans attendre le comptage de la semaine. Au comptage, l'écart montre ce qui
 *   est parti sans sortie notée.
 */
export const DESTINATIONS = { cuisine: "Cuisine", salle: "Salle", menage: "Ménage" } as const;
export type Destination = keyof typeof DESTINATIONS;

export function estDestination(v: string): v is Destination {
  return v in DESTINATIONS;
}

export interface ArticleEconomat {
  id: number;
  nom: string;
  unite: string;
  famille: string;
  stock: number;
}

/** Articles qui se sortent de l'économat avec une saisie : hors ventes, rangés dans une famille de la réserve. */
export async function articlesASortir(): Promise<ArticleEconomat[]> {
  const [{ articles, familles }, stocks] = await Promise.all([chargerMoteur(), stocksTheoriques()]);
  const reserve = new Map(familles.filter((f) => f.roleCompteur === "resp_achats").map((f) => [f.id, f]));
  return [...articles.values()]
    .filter((a) => a.statut !== "archive" && !a.lieAuxVentes && a.nature !== "preparation" && a.familleId !== null && reserve.has(a.familleId))
    .map((a) => ({ id: a.id, nom: a.nom, unite: a.uniteComptage, famille: a.familleNom ?? "", stock: stocks.get(a.id) ?? 0 }))
    .sort((x, y) => {
      const fx = reserve.get(articles.get(x.id)!.familleId!)!.ordre;
      const fy = reserve.get(articles.get(y.id)!.familleId!)!.ordre;
      return fx - fy || x.nom.localeCompare(y.nom, "fr");
    });
}

export interface LigneSortie {
  articleId: number;
  quantite: number;
}

/** Enregistre une sortie (plusieurs articles pour une même destination). Renvoie le nombre de lignes. */
export async function enregistrerSortie(acteur: Acteur, destination: Destination, lignes: LigneSortie[]): Promise<number> {
  const utiles = lignes.filter((l) => Number.isFinite(l.quantite) && l.quantite > 0);
  if (utiles.length === 0) throw new Error("Indiquez au moins une quantité sortie.");
  const autorises = new Map((await articlesASortir()).map((a) => [a.id, a]));
  for (const l of utiles) {
    if (!autorises.has(l.articleId)) throw new Error("Cet article ne se sort pas de l'économat avec une saisie (la nourriture est déduite des ventes).");
  }
  const date = journeeExploitation();
  const maintenant = new Date();
  await db.transaction(async (tx) => {
    for (const l of utiles) {
      const [sortie] = await tx
        .insert(schema.sortiesEconomat)
        .values({ articleId: l.articleId, quantite: String(l.quantite), destination, date, posteId: acteur.posteId!, personneId: acteur.personneId!, creeLe: maintenant })
        .returning({ id: schema.sortiesEconomat.id });
      // La sortie vaut consommation : le stock de l'économat baisse tout de suite.
      await enregistrerMouvement(tx, {
        articleId: l.articleId,
        nature: "consommation",
        quantite: -l.quantite,
        origineType: "sortie_economat",
        origineId: sortie.id,
        posteId: acteur.posteId,
        personneId: acteur.personneId,
        note: `Sortie de l'économat : ${DESTINATIONS[destination].toLowerCase()}`,
        at: maintenant,
      });
    }
  });
  await journaliser(acteur, "economat", "sortie", { apres: { destination, lignes: utiles } });
  return utiles.length;
}

export interface SortieVue {
  id: number;
  date: ISODate;
  creeLe: Date;
  article: string;
  unite: string;
  quantite: number;
  destination: Destination;
  prenom: string | null;
}

/** Sorties des derniers jours, les plus récentes en premier. */
export async function sortiesRecentes(jours = 7, fin: ISODate = journeeExploitation()): Promise<SortieVue[]> {
  const rows = await db
    .select({ s: schema.sortiesEconomat, article: schema.articles.nom, unite: schema.articles.uniteComptage, prenom: schema.personnes.prenom })
    .from(schema.sortiesEconomat)
    .innerJoin(schema.articles, eq(schema.articles.id, schema.sortiesEconomat.articleId))
    .leftJoin(schema.personnes, eq(schema.personnes.id, schema.sortiesEconomat.personneId))
    .where(and(gte(schema.sortiesEconomat.date, ajouterJours(fin, -(jours - 1))), lte(schema.sortiesEconomat.date, fin)))
    .orderBy(desc(schema.sortiesEconomat.creeLe), desc(schema.sortiesEconomat.id));
  return rows.map((r) => ({
    id: r.s.id,
    date: r.s.date,
    creeLe: r.s.creeLe,
    article: r.article,
    unite: r.unite,
    quantite: Number(r.s.quantite),
    destination: (estDestination(r.s.destination) ? r.s.destination : "cuisine") as Destination,
    prenom: r.prenom,
  }));
}

/** Total sorti par article et par destination sur la période (pour voir qui consomme quoi). */
export function totauxParArticle(sorties: SortieVue[]): { article: string; unite: string; parDestination: Record<Destination, number> }[] {
  const m = new Map<string, { article: string; unite: string; parDestination: Record<Destination, number> }>();
  for (const s of sorties) {
    const e = m.get(s.article) ?? { article: s.article, unite: s.unite, parDestination: { cuisine: 0, salle: 0, menage: 0 } };
    e.parDestination[s.destination] += s.quantite;
    m.set(s.article, e);
  }
  return [...m.values()].sort((x, y) => x.article.localeCompare(y.article, "fr"));
}
