/**
 * Catalogue fournisseurs relevé sur les factures (noms et prix fictifs) : fournisseurs créés puis
 * retrouvés par leur nom, articles liés avec l'unité du BL, dernier prix enregistré en HT, fiches
 * d'exemple archivées, import rejouable sans doublon, article inconnu refusé sans rien écrire,
 * désignation du fournisseur dans le message WhatsApp, réception dans l'unité du BL.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, schema } from "@/lib/db";
import { cleNom, dernierCatalogueFournisseurs, importerCatalogueFournisseurs, type BilanCatalogue } from "@/lib/services/catalogue-fournisseurs";
import { ajouterLigneManuelle, messageWhatsApp, preparerCommande } from "@/lib/services/commandes";
import { chargerMoteur } from "@/lib/services/moteur";
import { uniteReception } from "@/lib/services/receptions";
import { acteurPour, baseDisponible, idArticle, idFournisseur, maintenant, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();

const CATALOGUE = {
  source: "Factures d'essai",
  remplace: ["Grossiste épicerie et surgelés", "Fiche qui n'existe pas"],
  fournisseurs: [
    {
      nom: "Sauces de l'Atlas",
      raisonSociale: "Sauces de l'Atlas SARL",
      ice: "000000000000001",
      contact: "Karim",
      whatsapp: "06 00 00 00 01",
      joursLivraison: [2, 4],
      heureLimite: "18:00",
      articles: [
        { article: "Mayonnaise", designation: "Mayonnaise seau 3,6 L", uniteCommande: "seau de 3,6 L", qteParUniteCommande: 3.4, prix: { montant: 180, tvaPct: 20, date: "2026-11-20" } },
        // Nom d'article écrit autrement que dans l'application : retrouvé quand même.
        { article: "cheddar EN tranches", designation: "Cheddar tranches 1 kg", uniteCommande: "kg", qteParUniteCommande: 50, prix: { montant: 120, tvaPct: 20, ttc: true, date: "2026-11-20" } },
      ],
    },
    {
      nom: "Huiles du Souss",
      joursLivraison: [3],
      articles: [{ article: "Huile de friture", uniteCommande: "L", qteParUniteCommande: 0.05, prix: { montant: 14, tvaPct: 10, date: "2026-11-25" } }],
    },
  ],
};

async function lienDe(articleId: number, fournisseurId: number) {
  const [af] = await db
    .select()
    .from(schema.articleFournisseurs)
    .where(and(eq(schema.articleFournisseurs.articleId, articleId), eq(schema.articleFournisseurs.fournisseurId, fournisseurId)));
  return af;
}

async function prixDu(lienId: number) {
  return db.select().from(schema.prix).where(eq(schema.prix.articleFournisseurId, lienId));
}

describe.skipIf(!disponible)("catalogue fournisseurs relevé sur les factures", () => {
  let owner: ActeurTest;
  let achats: ActeurTest;
  let mayo: number;
  let cheddar: number;
  let huile: number;
  let sauces: number;
  let huiles: number;
  let bilan: BilanCatalogue;

  beforeAll(async () => {
    await reinitialiserBase();
    maintenant("2026-12-08T08:00:00+01:00");
    owner = await acteurPour("Propriétaire — Amani", "Amani");
    achats = await acteurPour("Responsable achats", "Salma");
    mayo = await idArticle("Mayonnaise");
    cheddar = await idArticle("Cheddar en tranches");
    huile = await idArticle("Huile de friture");
    bilan = await importerCatalogueFournisseurs(owner, CATALOGUE, { auteur: "test" });
    sauces = await idFournisseur("Sauces de l'Atlas");
    huiles = await idFournisseur("Huiles du Souss");
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("crée les fournisseurs avec leur fiche et lie leurs articles dans l'unité du BL", async () => {
    expect(bilan.fournisseursCrees).toEqual(["Sauces de l'Atlas", "Huiles du Souss"]);
    expect(bilan.fournisseursMisAJour).toEqual([]);
    expect(bilan.liens).toBe(3);

    const [f] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, sauces));
    expect(f).toMatchObject({ raisonSociale: "Sauces de l'Atlas SARL", contact: "Karim", joursLivraison: [2, 4], heureLimite: "18:00", statut: "actif", achatDirect: false });

    const lienMayo = await lienDe(mayo, sauces);
    expect(lienMayo).toMatchObject({ uniteCommande: "seau de 3,6 L", designation: "Mayonnaise seau 3,6 L", actif: true });
    expect(Number(lienMayo.qteParUniteCommande)).toBeCloseTo(3.4, 6);
    expect(Number((await lienDe(cheddar, sauces)).qteParUniteCommande)).toBe(50);
  });

  it("enregistre le dernier prix de la facture en HT, même relevé TTC", async () => {
    expect(bilan.prixAjoutes).toBe(3);
    const [pMayo] = await prixDu((await lienDe(mayo, sauces)).id);
    expect(Number(pMayo.prixHt)).toBeCloseTo(180, 4);
    expect(pMayo.date).toBe("2026-11-20");
    const [pCheddar] = await prixDu((await lienDe(cheddar, sauces)).id);
    expect(Number(pCheddar.prixHt)).toBeCloseTo(100, 4); // 120 TTC à 20 %
    expect(Number(pCheddar.tvaPct)).toBe(20);
  });

  it("archive les fiches d'exemple remplacées et liste les articles restés sans fournisseur", async () => {
    expect(bilan.archives).toEqual(["Grossiste épicerie et surgelés"]);
    const grossiste = await idFournisseur("Grossiste épicerie et surgelés");
    const [g] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, grossiste));
    expect(g.statut).toBe("archive");
    const liensActifs = await db
      .select()
      .from(schema.articleFournisseurs)
      .where(and(eq(schema.articleFournisseurs.fournisseurId, grossiste), eq(schema.articleFournisseurs.actif, true)));
    expect(liensActifs).toHaveLength(0);

    // Livré par le grossiste d'exemple seulement : à rattacher à un fournisseur réel.
    expect(bilan.articlesSansFournisseur).toContain("Ketchup Heinz");
    // Livrés par un fournisseur du catalogue, ou par une fiche d'exemple non remplacée.
    expect(bilan.articlesSansFournisseur).not.toContain("Mayonnaise");
    expect(bilan.articlesSansFournisseur).not.toContain("Viande hachée fraîche (80/20)");
    // Les préparations ne s'achètent pas.
    expect(bilan.articlesSansFournisseur).not.toContain("Tomates en rondelles");
  });

  it("rejouer le même catalogue ne crée ni fournisseur ni prix en double", async () => {
    const encore = await importerCatalogueFournisseurs(owner, CATALOGUE, { conserver: false });
    expect(encore.fournisseursCrees).toEqual([]);
    expect(encore.fournisseursMisAJour).toEqual(["Sauces de l'Atlas", "Huiles du Souss"]);
    expect(encore.prixAjoutes).toBe(0);
    expect(encore.prixDejaConnus).toBe(3);
    const memeNom = (await db.select().from(schema.fournisseurs)).filter((f) => cleNom(f.nom) === cleNom("Sauces de l'Atlas"));
    expect(memeNom).toHaveLength(1);
    expect(await prixDu((await lienDe(mayo, sauces)).id)).toHaveLength(1);
  });

  it("retrouve un fournisseur malgré la casse et l'apostrophe, ajoute le nouveau prix et garde ce qui n'est pas précisé", async () => {
    const r = await importerCatalogueFournisseurs(
      owner,
      {
        fournisseurs: [
          {
            nom: "SAUCES DE L’ATLAS",
            articles: [{ article: "Mayonnaise", uniteCommande: "seau de 3,6 L", qteParUniteCommande: 3.4, prix: { montant: 186, tvaPct: 20, date: "2026-12-05" } }],
          },
        ],
      },
      { conserver: false },
    );
    expect(r.fournisseursCrees).toEqual([]);
    expect(r.prixAjoutes).toBe(1);
    const [f] = await db.select().from(schema.fournisseurs).where(eq(schema.fournisseurs.id, sauces));
    // Nom d'origine conservé ; fiche et désignation non précisées : inchangées.
    expect(f).toMatchObject({ nom: "Sauces de l'Atlas", raisonSociale: "Sauces de l'Atlas SARL", contact: "Karim", whatsapp: "06 00 00 00 01", joursLivraison: [2, 4], heureLimite: "18:00" });
    expect((await lienDe(mayo, sauces)).designation).toBe("Mayonnaise seau 3,6 L");
    expect(await prixDu((await lienDe(mayo, sauces)).id)).toHaveLength(2);
  });

  it("un article inconnu fait refuser tout le catalogue, sans rien écrire", async () => {
    const avant = (await db.select().from(schema.fournisseurs)).length;
    await expect(
      importerCatalogueFournisseurs(owner, {
        fournisseurs: [
          { nom: "Nouveau fournisseur", articles: [{ article: "Mayonnaise", uniteCommande: "kg", qteParUniteCommande: 1 }] },
          { nom: "Autre fournisseur", articles: [{ article: "Truffes noires", uniteCommande: "kg", qteParUniteCommande: 1 }] },
        ],
      }),
    ).rejects.toThrow(/Articles inconnus.*Truffes noires/);
    expect((await db.select().from(schema.fournisseurs)).length).toBe(avant);
  });

  it("refuse un catalogue mal rempli en expliquant le champ en cause", async () => {
    await expect(
      importerCatalogueFournisseurs(owner, { fournisseurs: [{ nom: "X", articles: [{ article: "Mayonnaise", uniteCommande: "kg", qteParUniteCommande: 1, prix: { montant: 10, tvaPct: 20, date: "05/12/2026" } }] }] }),
    ).rejects.toThrow(/date au format AAAA-MM-JJ/);
  });

  it("conserve le catalogue importé pour le réappliquer au rechargement de la démonstration", async () => {
    const lignes = await db.select().from(schema.cataloguesFournisseurs);
    expect(lignes).toHaveLength(1); // les imports « conserver: false » ne sont pas gardés
    expect(lignes[0].importePar).toBe("test");
    const dernier = await dernierCatalogueFournisseurs();
    expect(dernier?.fournisseurs.map((f) => f.nom)).toEqual(["Sauces de l'Atlas", "Huiles du Souss"]);
    expect(dernier?.remplace).toContain("Grossiste épicerie et surgelés");
  });

  it("le message WhatsApp reprend la désignation et l'unité du fournisseur", async () => {
    const id = await ajouterLigneManuelle(achats, sauces, mayo, 2);
    await preparerCommande(achats, id);
    const m = await messageWhatsApp(id, "Salma");
    expect(m.texte).toContain("Karim");
    expect(m.texte).toContain("- 2 seau de 3,6 L - Mayonnaise seau 3,6 L");
    expect(m.numero).toBe("212600000001");
  });

  it("la réception se fait dans l'unité du BL du fournisseur", async () => {
    const { articles } = await chargerMoteur();
    expect(uniteReception(articles.get(mayo), await lienDe(mayo, sauces))).toEqual({ unite: "seau de 3,6 L", facteur: 3.4 });
    expect(uniteReception(articles.get(huile), await lienDe(huile, huiles))).toEqual({ unite: "L", facteur: 0.05 });
    // Sans lien fournisseur : unité de comptage (ou poids pour le cheddar compté en tranches).
    expect(uniteReception(articles.get(cheddar))).toEqual({ unite: "kg", facteur: 50 });
  });
});
