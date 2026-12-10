/**
 * Fiche des préparations : à préparer = à avoir dans la journée (besoin du service et avance
 * pour l'ouverture du lendemain) − reste constaté au comptage du matin.
 *
 * Le reste n'est plus saisi sur la fiche : c'est la quantité comptée pour la préparation au premier
 * comptage validé de la journée (le comptage du matin du frais et des préparations maison). Tant
 * que ce comptage n'est pas validé, rien n'est déduit. La manager peut toujours forcer une quantité.
 */
import { and, asc, eq, isNotNull, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import type { ISODate } from "@/lib/dates";

export interface ComptageDesRestes {
  id: number;
  valideLe: Date | null;
  prenom: string | null;
}

export interface SaisiesFiche {
  /** Entrées du moteur : reste compté (0 sans comptage) et quantité forcée, par préparation. */
  saisies: Map<number, { resteVeille: number; forcee: number | null }>;
  /** Reste constaté au comptage, par préparation ; absente : pas encore comptée. */
  restes: Map<number, number>;
  motifs: Map<number, string | null>;
  /** Premier comptage validé de la journée qui porte des préparations, ou null. */
  comptage: ComptageDesRestes | null;
}

export async function saisiesFiche(date: ISODate): Promise<SaisiesFiche> {
  const [lignes, forcages] = await Promise.all([
    db
      .select({
        articleId: schema.comptageLignes.articleId,
        quantite: schema.comptageLignes.quantiteComptee,
        comptageId: schema.comptages.id,
        valideLe: schema.comptages.valideLe,
        prenom: schema.personnes.prenom,
      })
      .from(schema.comptageLignes)
      .innerJoin(schema.comptages, eq(schema.comptages.id, schema.comptageLignes.comptageId))
      .innerJoin(schema.articles, eq(schema.articles.id, schema.comptageLignes.articleId))
      .leftJoin(schema.personnes, eq(schema.personnes.id, schema.comptages.personneId))
      .where(
        and(
          eq(schema.comptages.date, date),
          eq(schema.comptages.fermeture, false),
          eq(schema.comptages.statut, "valide"),
          eq(schema.articles.nature, "preparation"),
          isNotNull(schema.comptageLignes.quantiteComptee),
        ),
      )
      // Le premier comptage de la journée fait foi : un recomptage l'après-midi n'est pas un reste de la veille.
      .orderBy(dsql`${schema.comptages.valideLe} asc nulls last`, asc(schema.comptages.id)),
    db.select().from(schema.preparationsJour).where(eq(schema.preparationsJour.date, date)),
  ]);

  const restes = new Map<number, number>();
  let comptage: ComptageDesRestes | null = null;
  for (const l of lignes) {
    comptage ??= { id: l.comptageId, valideLe: l.valideLe, prenom: l.prenom };
    if (!restes.has(l.articleId)) restes.set(l.articleId, Math.max(0, Number(l.quantite)));
  }

  const saisies = new Map<number, { resteVeille: number; forcee: number | null }>();
  const motifs = new Map<number, string | null>();
  for (const [articleId, reste] of restes) saisies.set(articleId, { resteVeille: reste, forcee: null });
  for (const f of forcages) {
    if (f.forcee === null) continue;
    saisies.set(f.articleId, { resteVeille: restes.get(f.articleId) ?? 0, forcee: Number(f.forcee) });
    motifs.set(f.articleId, f.motifForcage);
  }
  return { saisies, restes, motifs, comptage };
}
