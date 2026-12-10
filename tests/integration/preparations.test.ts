/**
 * Fiche des préparations : le reste de la veille est celui constaté au comptage du matin validé
 * (plus de saisie sur la fiche). À préparer = à avoir dans la journée − reste compté. Un comptage
 * en cours, celui de la veille ou un recomptage l'après-midi ne changent pas le reste ; la
 * production retenue pour le stock théorique suit la même fiche.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, schema } from "@/lib/db";
import { ouvrirComptage, saisirLigneComptage, validerComptage } from "@/lib/services/comptages";
import { mouvementsTheoriques } from "@/lib/services/consommation";
import { chargerMoteur } from "@/lib/services/moteur";
import { saisiesFiche } from "@/lib/services/preparations";
import { acteurPour, baseDisponible, idArticle, idFamille, maintenant, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();
const HIER = "2026-12-07";
const AUJOURDHUI = "2026-12-08";

async function fiche(date: string) {
  const { moteur } = await chargerMoteur();
  const { saisies } = await saisiesFiche(date);
  return new Map(moteur.fichePreparations(date, saisies).map((f) => [f.articleId, f]));
}

describe.skipIf(!disponible)("fiche des préparations : reste compté au comptage du matin", () => {
  let cuisine: ActeurTest;
  let frais: number;
  let boulettes: number;
  let cookies: number;

  beforeAll(async () => {
    await reinitialiserBase();
    cuisine = await acteurPour("Responsable cuisine", "Youssef");
    frais = await idFamille("Frais et préparations maison");
    boulettes = await idArticle("Boulettes smash pressées");
    cookies = await idArticle("Boules de pâte à cookies classic");
    // Comptage de la veille au soir : il ne compte pas comme reste du lendemain matin.
    maintenant(`${HIER}T21:00:00+01:00`);
    const veille = await ouvrirComptage(cuisine, frais);
    await saisirLigneComptage(cuisine, veille.id, boulettes, 99);
    await validerComptage(cuisine, veille.id);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("sans comptage du matin validé, rien n'est déduit", async () => {
    maintenant(`${AUJOURDHUI}T08:30:00+01:00`);
    const c = await ouvrirComptage(cuisine, frais);
    await saisirLigneComptage(cuisine, c.id, boulettes, 40); // saisi, pas encore validé
    const s = await saisiesFiche(AUJOURDHUI);
    expect(s.comptage).toBeNull();
    expect(s.restes.size).toBe(0);
    const f = (await fiche(AUJOURDHUI)).get(boulettes)!;
    expect(f.total).toBeGreaterThan(0);
    expect(f.aPreparer).toBeCloseTo(f.total, 6);
  });

  it("le comptage du matin validé donne le reste : à préparer = à avoir − reste compté", async () => {
    maintenant(`${AUJOURDHUI}T08:50:00+01:00`);
    const [c] = (await db.select().from(schema.comptages)).filter((x) => x.date === AUJOURDHUI && x.statut === "en_cours");
    await saisirLigneComptage(cuisine, c.id, cookies, 1000);
    await validerComptage(cuisine, c.id);

    const s = await saisiesFiche(AUJOURDHUI);
    expect(s.comptage).toMatchObject({ id: c.id, prenom: "Youssef" });
    expect(s.restes.get(boulettes)).toBe(40);
    const lignes = await fiche(AUJOURDHUI);
    const b = lignes.get(boulettes)!;
    expect(b.resteVeille).toBe(40);
    expect(b.aPreparer).toBeCloseTo(Math.max(0, b.total - 40), 6);
    // Reste supérieur au besoin : rien à préparer.
    expect(lignes.get(cookies)!.aPreparer).toBe(0);
  });

  it("un recomptage l'après-midi ne remplace pas le reste du matin", async () => {
    maintenant(`${AUJOURDHUI}T16:00:00+01:00`);
    const c = await ouvrirComptage(cuisine, frais);
    await saisirLigneComptage(cuisine, c.id, boulettes, 5);
    await validerComptage(cuisine, c.id);
    expect((await saisiesFiche(AUJOURDHUI)).restes.get(boulettes)).toBe(40);
  });

  it("une quantité forcée par la manager garde le reste compté pour mémoire", async () => {
    await db.insert(schema.preparationsJour).values({ date: AUJOURDHUI, articleId: boulettes, forcee: "150", motifForcage: "Match ce soir" });
    const s = await saisiesFiche(AUJOURDHUI);
    expect(s.saisies.get(boulettes)).toEqual({ resteVeille: 40, forcee: 150 });
    expect(s.motifs.get(boulettes)).toBe("Match ce soir");
    expect((await fiche(AUJOURDHUI)).get(boulettes)!.aPreparer).toBe(150);
  });

  it("la production retenue pour le stock théorique est celle de la fiche", async () => {
    await db.delete(schema.preparationsJour);
    await db.insert(schema.cloturesJournee).values({ date: AUJOURDHUI, caRealise: "10000" });
    const attendu = (await fiche(AUJOURDHUI)).get(boulettes)!.aPreparer;
    const m = await mouvementsTheoriques(AUJOURDHUI);
    expect(m?.production.get(boulettes) ?? 0).toBeCloseTo(attendu, 6);
    expect(m?.production.has(cookies)).toBe(false); // reste suffisant : rien produit
  });
});
