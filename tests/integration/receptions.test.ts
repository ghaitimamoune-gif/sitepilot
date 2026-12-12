/**
 * Réceptions : livraisons attendues du jour sur l'écran de la manager, cheddar reçu en kg comme
 * sur le BL, prix du BL contrôlés contre la matrice des prix d'achat (alerte « prix élevé »),
 * livraison non venue signalée (alerte et commande close, les articles reviennent en proposition).
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, schema } from "@/lib/db";
import { alertesOuvertes } from "@/lib/services/alertes";
import { enregistrerPrix } from "@/lib/services/catalogue";
import { ajouterLigneManuelle, confirmerEnvoi, messageWhatsApp, preparerCommande, validerCommande } from "@/lib/services/commandes";
import { chargerMoteur } from "@/lib/services/moteur";
import { enregistrerPhoto } from "@/lib/services/photos";
import {
  creerReception,
  livraisonsAttendues,
  receptionVue,
  saisirControles,
  saisirLigneReception,
  signalerNonLivraison,
  uniteReception,
  validerReception,
} from "@/lib/services/receptions";
import { quantitesEnCommande } from "@/lib/services/stock";
import { acteurPour, baseDisponible, idArticle, idFournisseur, maintenant, PHOTO, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();
const AUJOURDHUI = "2026-12-08";

describe.skipIf(!disponible)("réceptions : livraisons attendues, unités du BL, contrôle des prix", () => {
  let achats: ActeurTest;
  let manager: ActeurTest;
  let owner: ActeurTest;
  let cheddar: number;
  let tomates: number;
  let grossiste: number;
  let primeur: number;
  let commandeGrossiste: number;
  let commandePrimeur: number;

  /** Commande préparée, validée si besoin, envoyée, attendue aujourd'hui. */
  async function commandeEnvoyee(fournisseurId: number, articleId: number, qte: number): Promise<number> {
    const id = await ajouterLigneManuelle(achats, fournisseurId, articleId, qte);
    if ((await preparerCommande(achats, id)).statut === "en_attente_validation") await validerCommande(owner, "proprietaire", id, true, null);
    const m = await messageWhatsApp(id, "Salma");
    await confirmerEnvoi(achats, id, m.texte);
    await db.update(schema.commandes).set({ dateLivraison: AUJOURDHUI }).where(eq(schema.commandes.id, id));
    return id;
  }

  beforeAll(async () => {
    await reinitialiserBase();
    maintenant(`${AUJOURDHUI}T08:00:00+01:00`);
    achats = await acteurPour("Responsable achats", "Salma");
    manager = await acteurPour("Manager", "Nadia");
    owner = await acteurPour("Propriétaire — Amani", "Amani");
    cheddar = await idArticle("Cheddar en tranches");
    tomates = await idArticle("Tomates");
    grossiste = await idFournisseur("Grossiste épicerie et surgelés");
    primeur = await idFournisseur("Primeur (fruits et légumes)");
    const [af] = await db
      .select()
      .from(schema.articleFournisseurs)
      .where(and(eq(schema.articleFournisseurs.articleId, cheddar), eq(schema.articleFournisseurs.fournisseurId, grossiste)));
    // Matrice : 25 DH HT le kg (50 tranches), soit 0,50 DH la tranche.
    await enregistrerPrix(owner, { articleFournisseurId: af.id, montant: 25, tvaPct: 0, estTtc: false, date: "2026-12-01" });
    commandeGrossiste = await commandeEnvoyee(grossiste, cheddar, 2); // 2 kg = 100 tranches
    commandePrimeur = await commandeEnvoyee(primeur, tomates, 6);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("le cheddar se reçoit en kg (1 kg = 50 tranches), les tomates en kg sans conversion", async () => {
    const { articles } = await chargerMoteur();
    expect(uniteReception(articles.get(cheddar))).toEqual({ unite: "kg", facteur: 50 });
    expect(uniteReception(articles.get(tomates))).toEqual({ unite: "kg", facteur: 1 });
  });

  it("la manager voit les livraisons attendues aujourd'hui, sans les quantités", async () => {
    const attendues = await livraisonsAttendues(AUJOURDHUI);
    const g = attendues.find((l) => l.commandeId === commandeGrossiste);
    const p = attendues.find((l) => l.commandeId === commandePrimeur);
    expect(g).toMatchObject({ fournisseur: "Grossiste épicerie et surgelés", articles: ["Cheddar en tranches"], reception: null, nonLivreeSignalee: false, enRetard: false });
    expect(p).toMatchObject({ articles: ["Tomates"], reception: null });
  });

  it("le BL saisi en kg est converti en tranches ; un prix au-dessus de la matrice alerte la manager", async () => {
    const id = await creerReception(manager, { fournisseurId: grossiste, parSuppleant: false });
    // Sur le BL : 2 kg à 27 DH HT le kg (matrice : 25 DH, soit + 8 %).
    await saisirLigneReception(manager, id, cheddar, { qteRecue: 2, prixHt: 27, tvaPct: 0 }, { enUniteReception: true });
    const vue = (await receptionVue(id))!;
    expect(vue.reception.commandeId).toBe(commandeGrossiste);
    const ligne = vue.lignes.find((l) => l.articleId === cheddar)!;
    expect(ligne.qteRecue).toBeCloseTo(100, 6);
    expect(ligne.prixHt).toBeCloseTo(0.54, 6);
    expect(ligne).toMatchObject({ uniteSaisie: "kg", facteur: 50 });
    expect(ligne.reference?.prix).toBeCloseTo(0.5, 6);
    expect(ligne.reference?.memeFournisseur).toBe(true);

    await enregistrerPhoto(manager, "reception", id, PHOTO);
    await saisirControles(manager, id, { temperature: 3, dlcOk: true, emballagesOk: true, aspectOk: true, decision: "accepte" });
    const r = await validerReception(manager, id);
    expect(r.ok).toBe(true);

    const alertesManager = await alertesOuvertes({ role: "manager", posteId: manager.posteId });
    const prix = alertesManager.find((a) => a.type === "hausse_prix" && a.objetType === "reception" && a.objetId === id);
    expect(prix?.titre).toMatch(/Prix élevé.*Grossiste/);
    expect(prix?.detail).toMatch(/Cheddar en tranches/);

    const g = (await livraisonsAttendues(AUJOURDHUI)).find((l) => l.commandeId === commandeGrossiste);
    expect(g?.reception).toEqual({ id, statut: "validee" });
  });

  it("un prix conforme à la matrice ne déclenche pas d'alerte", async () => {
    maintenant(`${AUJOURDHUI}T10:00:00+01:00`);
    const avant = (await alertesOuvertes({ role: "manager", posteId: manager.posteId })).filter((a) => a.type === "hausse_prix").length;
    const id = await creerReception(manager, { fournisseurId: grossiste, parSuppleant: false });
    await saisirLigneReception(manager, id, cheddar, { qteRecue: 1, prixHt: 25.5, tvaPct: 0 }, { enUniteReception: true }); // + 2 % : sous le seuil de 3 %
    await enregistrerPhoto(manager, "reception", id, PHOTO);
    await saisirControles(manager, id, { temperature: 3, dlcOk: true, emballagesOk: true, aspectOk: true, decision: "accepte" });
    expect((await validerReception(manager, id)).ok).toBe(true);
    const apres = (await alertesOuvertes({ role: "manager", posteId: manager.posteId })).filter((a) => a.type === "hausse_prix").length;
    expect(apres).toBe(avant);
  });

  it("une livraison non venue alerte la responsable achats et repasse en proposition", async () => {
    expect((await quantitesEnCommande()).get(tomates) ?? 0).toBeGreaterThan(0);
    await signalerNonLivraison(manager, commandePrimeur, "Fournisseur injoignable");
    const [c] = await db.select().from(schema.commandes).where(eq(schema.commandes.id, commandePrimeur));
    expect(c.statut).toBe("cloturee");
    expect((await quantitesEnCommande()).get(tomates) ?? 0).toBe(0);

    const alertesAchats = await alertesOuvertes({ role: "resp_achats", posteId: achats.posteId });
    const alerte = alertesAchats.find((a) => a.type === "livraison_non_receptionnee" && a.objetId === commandePrimeur);
    expect(alerte?.detail ?? "").toMatch(/Tomates/);

    // Toujours visible sur l'écran du jour, marquée « non venue ».
    const p = (await livraisonsAttendues(AUJOURDHUI)).find((l) => l.commandeId === commandePrimeur);
    expect(p?.nonLivreeSignalee).toBe(true);
    await expect(signalerNonLivraison(manager, commandePrimeur, null)).rejects.toThrow(/plus attendue/);
  });
});
