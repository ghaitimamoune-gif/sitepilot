/**
 * Comptage de fermeture et consommation théorique de la journée : la consommation d'une journée
 * est datée de 23 h 59 et souvent calculée après le comptage du soir (clôture, import des ventes
 * le lendemain). Elle est déjà incluse dans le chiffre compté le soir : elle ne doit pas être
 * retirée une seconde fois du stock théorique.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { instantLocal } from "@/lib/dates";
import { ajouterLigneComptage, ouvrirComptage, saisirLigneComptage, validerComptage } from "@/lib/services/comptages";
import { enregistrerMouvement, stockTheorique } from "@/lib/services/stock";
import { acteurPour, baseDisponible, idArticle, idFamille, maintenant, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();

describe.skipIf(!disponible)("comptage de fermeture et consommation de la journée", () => {
  let cuisine: ActeurTest;
  let cheddar: number;
  let frais: number;

  beforeAll(async () => {
    await reinitialiserBase();
    cuisine = await acteurPour("Responsable cuisine", "Youssef");
    cheddar = await idArticle("Cheddar en tranches");
    frais = await idFamille("Frais et préparations maison");
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  const consommer = (date: string, quantite: number) =>
    enregistrerMouvement(db, { articleId: cheddar, nature: "consommation", quantite: -quantite, origineType: `journee:${date}`, at: instantLocal(date, "23:59") });

  it("la consommation du jour n'est pas retirée une seconde fois après le comptage du soir", async () => {
    maintenant("2026-12-04T23:00:00+01:00");
    const c = await ouvrirComptage(cuisine, frais, true);
    await ajouterLigneComptage(c.id, cheddar);
    await saisirLigneComptage(cuisine, c.id, cheddar, 300);
    await validerComptage(cuisine, c.id);
    expect(await stockTheorique(cheddar)).toBeCloseTo(300, 6);

    // Clôture ou import plus tard : consommation du 4 décembre, datée de 23 h 59.
    maintenant("2026-12-05T11:00:00+01:00");
    await consommer("2026-12-04", 120);
    expect(await stockTheorique(cheddar)).toBeCloseTo(300, 6);

    // La consommation du lendemain, elle, compte.
    await consommer("2026-12-05", 100);
    expect(await stockTheorique(cheddar)).toBeCloseTo(200, 6);
  });

  it("après un comptage du matin, la consommation de la journée compte", async () => {
    maintenant("2026-12-06T10:00:00+01:00");
    const c = await ouvrirComptage(cuisine, frais);
    await ajouterLigneComptage(c.id, cheddar);
    await saisirLigneComptage(cuisine, c.id, cheddar, 250);
    await validerComptage(cuisine, c.id);
    await consommer("2026-12-06", 90);
    expect(await stockTheorique(cheddar)).toBeCloseTo(160, 6);
  });
});
