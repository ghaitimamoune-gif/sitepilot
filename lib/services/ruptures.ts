import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, schema, type Tx } from "@/lib/db";
import type { PosteMinimal } from "@/lib/auth/droits";
import { cloreAlertesParCle, creerAlerte } from "./alertes";
import { journaliser, type Acteur } from "./journal";
import { creerTachePonctuelle, creerTacheSysteme, posteDuRole } from "./taches";

type Executeur = Tx | typeof db;

const STATUTS_OUVERTS = ["a_faire", "a_refaire", "en_retard", "bloquee"] as const;

/**
 * Produits du menu touchés par la rupture d'un article : ceux qui l'utilisent directement,
 * et ceux qui utilisent une préparation maison qui le contient (sauce, pâte...), à tout niveau.
 */
export async function produitsDuMenuImpactes(articleId: number, ex: Executeur = db): Promise<string[]> {
  const [nomenclature, recettes, produits, coefficients] = await Promise.all([
    ex.select({ produitId: schema.nomenclature.produitId, articleId: schema.nomenclature.articleId }).from(schema.nomenclature),
    ex.select({ preparationId: schema.recetteLignes.preparationId, ingredientId: schema.recetteLignes.ingredientId }).from(schema.recetteLignes),
    ex
      .select({ id: schema.produitsVendus.id, nom: schema.produitsVendus.nom })
      .from(schema.produitsVendus)
      .where(eq(schema.produitsVendus.actif, true))
      .orderBy(asc(schema.produitsVendus.ordre), asc(schema.produitsVendus.nom)),
    ex.select({ produitId: schema.coefficients.produitId, mesure: schema.coefficients.valeurMesuree, perso: schema.coefficients.valeurPerso }).from(schema.coefficients),
  ]);
  // À la carte = vendu au moins un type de journée (un produit pas encore lancé a des coefficients nuls).
  const vendus = new Set(coefficients.filter((c) => Number(c.perso ?? c.mesure) > 0).map((c) => c.produitId));
  const touches = new Set([articleId]);
  for (let ajoute = true; ajoute; ) {
    ajoute = false;
    for (const r of recettes) {
      if (touches.has(r.ingredientId) && !touches.has(r.preparationId)) {
        touches.add(r.preparationId);
        ajoute = true;
      }
    }
  }
  const ids = new Set(nomenclature.filter((n) => touches.has(n.articleId)).map((n) => n.produitId));
  return produits.filter((p) => ids.has(p.id) && vendus.has(p.id)).map((p) => p.nom);
}

/**
 * Rupture : l'article passe « en rupture », une alerte part aux propriétaires, à la manager
 * et à la responsable achats, et une ligne de commande prioritaire sera proposée.
 * Si des produits du menu l'utilisent, la tâche « Retirer du menu » part tout de suite à la
 * responsable achats (elle tient la caisse et la prise de commande), partagée avec la manager :
 * structurante, elle remonte en 15 minutes si personne ne l'a faite.
 * Pour un article structurant, la tâche « Appeler les propriétaires » est ajoutée
 * à la liste de la personne qui signale, à faire immédiatement.
 */
export async function signalerRupture(acteur: Acteur, poste: PosteMinimal, articleId: number, commentaire?: string | null): Promise<{ produits: string[] }> {
  const [article] = await db.select().from(schema.articles).where(eq(schema.articles.id, articleId));
  if (!article) throw new Error("Article inconnu.");
  const [ouverte] = await db
    .select()
    .from(schema.ruptures)
    .where(and(eq(schema.ruptures.articleId, articleId), isNull(schema.ruptures.leveeLe)));
  if (ouverte) return { produits: ouverte.produits };
  const produits = await produitsDuMenuImpactes(articleId);
  const note = commentaire?.trim() || null;
  await db.transaction(async (tx) => {
    const [r] = await tx
      .insert(schema.ruptures)
      .values({ articleId, signaleeParPosteId: acteur.posteId!, signaleeParPersonneId: acteur.personneId!, commentaire: note, produits })
      .returning({ id: schema.ruptures.id });
    const menu = produits.length > 0 ? `À retirer du menu et de la caisse : ${produits.join(", ")}.` : null;
    await creerAlerte(
      {
        type: "rupture",
        niveau: "critique",
        titre: `Rupture : ${article.nom}`,
        detail: [note, menu].filter(Boolean).join(" — ") || null,
        objetType: "article",
        objetId: articleId,
        roles: ["proprietaire", "manager", "resp_achats"],
        cleUnique: `rupture:${articleId}`,
      },
      tx,
    );
    if (produits.length > 0) {
      const achats = await posteDuRole("resp_achats", tx);
      const manager = await posteDuRole("manager", tx);
      const principal = achats ?? manager;
      if (principal) {
        const tacheId = await creerTacheSysteme(
          {
            posteId: principal,
            posteBinomeId: achats && manager ? manager : null,
            titre: `Retirer du menu : ${produits.join(", ")}`,
            consigne: `Rupture : ${article.nom}${note ? ` (${note})` : ""}. Ne plus vendre ces produits le temps de la rupture. L'appli demandera de les remettre au menu quand la rupture sera terminée.`,
            points: ["Retiré de la caisse et de la prise de commande", "Équipe de salle prévenue"],
            structurante: true,
            delaiRemonteeMin: 15,
            creeParPosteId: acteur.posteId,
            creeParPersonneId: acteur.personneId,
          },
          tx,
        );
        await tx.update(schema.ruptures).set({ tacheRetraitId: tacheId }).where(eq(schema.ruptures.id, r.id));
      }
    }
    if (article.structurant) {
      await creerTachePonctuelle(
        acteur,
        poste,
        {
          posteId: poste.id,
          titre: `Appeler les propriétaires : rupture ${article.nom}`,
          consigne: "Article structurant en rupture. Appeler un propriétaire immédiatement.",
          preuve: "aucune",
          structurante: true,
          delaiRemonteeMin: 15,
        },
        tx,
      );
    }
    await journaliser(acteur, "rupture", "signaler", { entiteId: r.id, apres: { articleId, structurant: article.structurant, produits }, tx });
  });
  return { produits };
}

/**
 * Après la levée : si les produits n'étaient pas encore retirés, la tâche de retrait est annulée ;
 * s'ils l'étaient, la tâche « Remettre au menu » part aux mêmes postes.
 */
async function suiteDeLaLevee(r: typeof schema.ruptures.$inferSelect, note: string, ex: Executeur, acteur: Acteur | null): Promise<void> {
  if (!r.tacheRetraitId) return;
  const [t] = await ex.select().from(schema.taches).where(eq(schema.taches.id, r.tacheRetraitId));
  if (!t) return;
  if ((STATUTS_OUVERTS as readonly string[]).includes(t.statut)) {
    await ex.update(schema.taches).set({ statut: "annulee" }).where(eq(schema.taches.id, t.id));
    await cloreAlertesParCle(`tache:${t.id}:en_retard`, "Rupture terminée avant le retrait du menu", ex === db ? undefined : (ex as Tx));
    await cloreAlertesParCle(`tache:${t.id}:bloquee`, "Rupture terminée avant le retrait du menu", ex === db ? undefined : (ex as Tx));
    return;
  }
  if (t.statut !== "faite" && t.statut !== "verifiee") return;
  const remise = await creerTacheSysteme(
    {
      posteId: t.posteId,
      posteBinomeId: t.posteBinomeId,
      titre: `Remettre au menu : ${r.produits.join(", ")}`,
      consigne: `Rupture terminée (${note.charAt(0).toLowerCase()}${note.slice(1)}). Ces produits peuvent de nouveau être vendus.`,
      points: ["Remis en caisse et à la prise de commande", "Équipe de salle prévenue"],
      delaiRemonteeMin: 30,
      creeParPosteId: acteur?.posteId ?? null,
      creeParPersonneId: acteur?.personneId ?? null,
    },
    ex as Tx,
  );
  await ex.update(schema.ruptures).set({ tacheRemiseId: remise }).where(eq(schema.ruptures.id, r.id));
}

/** L'état se lève à la réception suivante de l'article, ou à la main (« Rupture terminée »). */
export async function leverRupture(articleId: number, tx: Executeur = db, note = "Article réceptionné", acteur: Acteur | null = null): Promise<boolean> {
  const rows = await tx
    .update(schema.ruptures)
    .set({ leveeLe: new Date(), leveeParPersonneId: acteur?.personneId ?? null })
    .where(and(eq(schema.ruptures.articleId, articleId), isNull(schema.ruptures.leveeLe)))
    .returning();
  if (rows.length === 0) return false;
  await cloreAlertesParCle(`rupture:${articleId}`, note, tx === db ? undefined : (tx as Tx));
  for (const r of rows) await suiteDeLaLevee(r, note, tx, acteur);
  return true;
}

/**
 * Fin de rupture à la main : préparation maison refaite, article trouvé en achat direct...
 * (une réception validée lève déjà la rupture toute seule).
 */
export async function terminerRupture(acteur: Acteur, ruptureId: number): Promise<void> {
  const [r] = await db.select().from(schema.ruptures).where(eq(schema.ruptures.id, ruptureId));
  if (!r) throw new Error("Rupture introuvable.");
  if (r.leveeLe) return;
  await db.transaction(async (tx) => {
    await leverRupture(r.articleId, tx, "Rupture terminée", acteur);
    await journaliser(acteur, "rupture", "lever", { entiteId: ruptureId, apres: { articleId: r.articleId }, tx });
  });
}

export interface SuiviMenu {
  statut: "a_retirer" | "retire" | "annule";
  prenom: string | null;
  faiteLe: Date | null;
}

export async function rupturesOuvertes() {
  const rows = await db
    .select({ r: schema.ruptures, article: schema.articles.nom, structurant: schema.articles.structurant, prenom: schema.personnes.prenom })
    .from(schema.ruptures)
    .innerJoin(schema.articles, eq(schema.articles.id, schema.ruptures.articleId))
    .leftJoin(schema.personnes, eq(schema.personnes.id, schema.ruptures.signaleeParPersonneId))
    .where(isNull(schema.ruptures.leveeLe))
    .orderBy(desc(schema.ruptures.signaleeLe));
  // Suivi du retrait du menu : la tâche de la responsable achats (ou de la manager) est-elle faite ?
  const ids = rows.map((x) => x.r.tacheRetraitId).filter((x): x is number => x !== null);
  const taches = ids.length
    ? await db
        .select({ id: schema.taches.id, statut: schema.taches.statut, faiteLe: schema.taches.faiteLe, prenom: schema.personnes.prenom })
        .from(schema.taches)
        .leftJoin(schema.personnes, eq(schema.personnes.id, schema.taches.faiteParPersonneId))
        .where(inArray(schema.taches.id, ids))
    : [];
  const parId = new Map(taches.map((t) => [t.id, t]));
  return rows.map((x) => {
    const t = x.r.tacheRetraitId ? parId.get(x.r.tacheRetraitId) : undefined;
    const menu: SuiviMenu | null = t
      ? {
          statut: t.statut === "faite" || t.statut === "verifiee" ? "retire" : t.statut === "annulee" ? "annule" : "a_retirer",
          prenom: t.prenom ?? null,
          faiteLe: t.faiteLe,
        }
      : null;
    return { ...x, menu };
  });
}

export async function articlesEnRupture(): Promise<Set<number>> {
  const rows = await db.select({ articleId: schema.ruptures.articleId }).from(schema.ruptures).where(isNull(schema.ruptures.leveeLe));
  return new Set(rows.map((r) => r.articleId));
}
