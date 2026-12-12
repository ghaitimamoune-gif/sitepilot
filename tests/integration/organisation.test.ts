/**
 * Organisation de la salle et de l'économat :
 * - tâches partagées (machine à glace, comptages de l'économat) : sur deux profils, l'une ou l'autre les fait ;
 * - tâches de salle chez la manager ; caisse chez la responsable achats ;
 * - économat tenu par la manager : comptage à deux, sorties notées qui font baisser le stock ;
 * - rupture d'un élément du menu : « Retirer du menu » puis « Remettre au menu » ;
 * - commandes d'emballages habituelles validées par la manager, les autres par un propriétaire.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { aLeDroit, peutNoterPassage } from "@/lib/auth/droits";
import { db, schema } from "@/lib/db";
import { ouvrirComptage, saisirLigneComptage, validerComptage } from "@/lib/services/comptages";
import { ajouterLigneManuelle, modifierLigne, niveauValidation, preparerCommande, validerCommande } from "@/lib/services/commandes";
import { enregistrerPrix } from "@/lib/services/catalogue";
import { articlesASortir, enregistrerSortie } from "@/lib/services/economat";
import { leverRupture, produitsDuMenuImpactes, rupturesOuvertes, signalerRupture, terminerRupture } from "@/lib/services/ruptures";
import { bilanSanitaires, etatSanitaires, ligneRapportSanitaires, noterPassage, serviceDuJour } from "@/lib/services/sanitaires";
import { niveauPassage } from "@/lib/sanitaires";
import { stocksTheoriques } from "@/lib/services/stock";
import {
  cocherPoint,
  creerTachePonctuelle,
  genererTachesDuJour,
  remonterTachesEnRetard,
  tache,
  tachesDeLEquipe,
  tachesDuPoste,
  tachesRemonteesPour,
  terminerTache,
} from "@/lib/services/taches";
import { acteurPour, baseDisponible, idArticle, idFamille, idFournisseur, maintenant, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();
const MARDI = "2026-12-08";
const MERCREDI = "2026-12-09";

async function titres(posteId: number, journee: string): Promise<string[]> {
  return (await tachesDuPoste(posteId, journee)).map((t) => t.titre);
}

async function faire(acteur: ActeurTest, tacheId: number) {
  const t = (await tache(tacheId))!;
  for (let i = 0; i < t.points.length; i++) await cocherPoint(acteur, tacheId, i, true);
  return terminerTache(acteur, tacheId);
}

describe.skipIf(!disponible)("organisation : salle, machine à glace, économat, ruptures, validation", () => {
  let owner: ActeurTest;
  let manager: ActeurTest;
  let achats: ActeurTest;
  let cuisine: ActeurTest;
  let plonge: ActeurTest;

  beforeAll(async () => {
    await reinitialiserBase();
    owner = await acteurPour("Propriétaire — Mamoune", "Mamoune");
    manager = await acteurPour("Manager", "Nadia");
    achats = await acteurPour("Responsable achats", "Salma");
    cuisine = await acteurPour("Responsable cuisine", "Youssef");
    plonge = await acteurPour("Plonge et desserts", "Omar");
    maintenant(`${MARDI}T10:00:00+01:00`);
    await genererTachesDuJour(MARDI);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("la machine à glace est chez la manager et la responsable achats, plus en cuisine", async () => {
    const pourAchats = await titres(achats.posteId, MARDI);
    const pourManager = await titres(manager.posteId, MARDI);
    for (const t of ["Machine à glace : relevé de température", "Machine à glace : cycle de nettoyage du soir", "Machine à glace : démontage et nettoyage complet"]) {
      expect(pourAchats).toContain(t);
      expect(pourManager).toContain(t);
    }
    const cuisineEtPlonge = [...(await titres(cuisine.posteId, MARDI)), ...(await titres(plonge.posteId, MARDI))];
    expect(cuisineEtPlonge.some((t) => /soft serve|machine à glace/i.test(t))).toBe(false);
    const releve = (await tachesDuPoste(cuisine.posteId, MARDI)).find((t) => t.titre.startsWith("Relevé final des températures"))!;
    expect(releve.valeurs.some((v) => /soft|glace/i.test(v.label))).toBe(false);
  });

  it("une tâche partagée se fait une fois, par l'une ou l'autre", async () => {
    const cycle = (await tachesDuPoste(achats.posteId, MARDI)).find((t) => t.titre === "Machine à glace : cycle de nettoyage du soir")!;
    await db.insert(schema.photos).values({ objetType: "tache", objetId: cycle.id, chemin: "test.jpg", posteId: manager.posteId, personneId: manager.personneId });
    expect(await faire(manager, cycle.id)).toEqual({ ok: true });
    const apres = (await tache(cycle.id))!;
    expect(apres.statut).toBe("faite");
    expect(apres.faiteParPersonneId).toBe(manager.personneId);
    // La même tâche est cochée des deux côtés, et n'est pas en double dans la vue « équipe » de la manager.
    expect((await tachesDuPoste(achats.posteId, MARDI)).find((t) => t.id === cycle.id)?.statut).toBe("faite");
    const equipe = await tachesDeLEquipe(manager.poste, MARDI);
    expect(equipe.taches.some((t) => t.id === cycle.id)).toBe(false);
    // Un poste qui n'est pas dans le binôme ne peut pas la faire.
    const temp = (await tachesDuPoste(achats.posteId, MARDI)).find((t) => t.titre === "Machine à glace : relevé de température")!;
    await expect(terminerTache(cuisine, temp.id)).rejects.toThrow(/votre poste/);
  });

  it("la manager a les tâches de salle, la responsable achats la caisse", async () => {
    const pourManager = await titres(manager.posteId, MARDI);
    expect(pourManager).toEqual(expect.arrayContaining(["Ouverture salle : propreté, ambiance, consommables", "Fermeture salle : contrôle final"]));
    // Les sanitaires clients se notent à chaque passage, pas à heure fixe.
    expect(pourManager.some((t) => t.startsWith("Sanitaires clients"))).toBe(false);
    const ouverture = (await tachesDuPoste(manager.posteId, MARDI)).find((t) => t.titre.startsWith("Ouverture salle"))!;
    expect(ouverture.preuve).toBe("photos");
    expect(await titres(achats.posteId, MARDI)).toContain("Ouverture de la caisse : fonds compté, caisse et terminal testés");
  });

  it("pas de responsable salle : le serveur et le ménage dépendent de la manager, leurs retards remontent à elle", async () => {
    expect(await db.select().from(schema.postes).where(eq(schema.postes.nom, "Responsable salle"))).toEqual([]);
    const serveur = await acteurPour("Serveur", "Karim");
    const menage = await acteurPour("Ménage et débarrassage", "Aïcha");
    const [fiche] = await db.select().from(schema.postes).where(eq(schema.postes.id, menage.posteId));
    expect(fiche.posteSuperieurId).toBe(manager.posteId);
    const id = await creerTachePonctuelle(manager, manager.poste, { posteId: serveur.posteId, titre: "Recharger les serviettes", heure: "08:30", preuve: "aucune", delaiRemonteeMin: 15 });
    await remonterTachesEnRetard(new Date());
    expect((await tache(id))?.statut).toBe("en_retard");
    expect((await tachesRemonteesPour("manager", MARDI)).map((t) => t.id)).toContain(id);
    expect((await tachesDeLEquipe(manager.poste, MARDI)).postes.map((p) => p.id)).toEqual(expect.arrayContaining([serveur.posteId, menage.posteId]));
  });

  it("l'économat se compte à deux : la tâche partagée se coche quand l'une valide le comptage", async () => {
    expect(aLeDroit("manager", "comptage_reserve:ecrire")).toBe(true);
    expect(aLeDroit("resp_cuisine", "comptage_reserve:ecrire")).toBe(false);
    const [epicerie] = await db.select().from(schema.familles).where(eq(schema.familles.nom, "Épicerie et crémerie"));
    expect(epicerie.roleCompteur).toBe("resp_achats");
    maintenant(`${MERCREDI}T15:50:00+01:00`);
    await genererTachesDuJour(MERCREDI);
    expect(await titres(cuisine.posteId, MERCREDI)).not.toContain("Comptage hebdomadaire : épicerie et crémerie");
    const tacheEmb = (await tachesDuPoste(achats.posteId, MERCREDI)).find((t) => t.titre === "Comptage hebdomadaire : emballages et stickers")!;
    expect(tacheEmb.posteId).toBe(manager.posteId);
    expect(tacheEmb.posteBinomeId).toBe(achats.posteId);
    // La manager ouvre le comptage, la responsable achats saisit et valide dans le même comptage.
    const famille = await idFamille("Emballages et stickers");
    const c = await ouvrirComptage(manager, famille);
    expect((await ouvrirComptage(achats, famille)).id).toBe(c.id);
    const boite = await idArticle("Boîte burger");
    await saisirLigneComptage(manager, c.id, boite, 40);
    await saisirLigneComptage(achats, c.id, await idArticle("Barquette frites"), 30);
    await validerComptage(achats, c.id);
    expect((await tache(tacheEmb.id))?.statut).toBe("faite");
    expect((await stocksTheoriques([boite])).get(boite)).toBeCloseTo(40, 6);
  });

  it("une sortie de l'économat fait baisser le stock ; la nourriture n'est pas à saisir", async () => {
    // Après le comptage : seuls les mouvements postérieurs au dernier comptage comptent.
    maintenant(`${MERCREDI}T16:30:00+01:00`);
    const boite = await idArticle("Boîte burger");
    const liste = await articlesASortir();
    expect(liste.some((a) => a.id === boite)).toBe(true);
    expect(liste.some((a) => a.nom === "Mayonnaise")).toBe(false);
    // L'huile n'est pas déduite des ventes : sa sortie se note, et l'économat seul se compte.
    expect(liste.some((a) => a.nom === "Huile de friture")).toBe(true);
    const [huile] = await db.select().from(schema.tacheModeles).where(eq(schema.tacheModeles.titre, "Comptage hebdomadaire : huile de friture"));
    expect(huile.consigne).toMatch(/l'économat seulement/);
    await enregistrerSortie(manager, "salle", [{ articleId: boite, quantite: 5 }]);
    expect((await stocksTheoriques([boite])).get(boite)).toBeCloseTo(35, 6);
    const [s] = await db.select().from(schema.sortiesEconomat).where(eq(schema.sortiesEconomat.articleId, boite));
    expect(s.destination).toBe("salle");
    await expect(enregistrerSortie(manager, "cuisine", [{ articleId: await idArticle("Mayonnaise"), quantite: 1 }])).rejects.toThrow(/nourriture/);
    await expect(enregistrerSortie(manager, "cuisine", [{ articleId: boite, quantite: 0 }])).rejects.toThrow(/quantité/);
  });

  it("une rupture liste les produits du menu à retirer, y compris par une préparation maison", async () => {
    expect(await produitsDuMenuImpactes(await idArticle("Sauce fromage"))).toContain("Cheesy Fries");
    // Pas encore à la carte (jamais vendu) : pas à retirer.
    expect(await produitsDuMenuImpactes(await idArticle("Sauce fromage"))).not.toContain("Cheesy Overload");
    // La mayonnaise entre dans la Sauce Easy : les produits à la Sauce Easy sont touchés.
    expect(await produitsDuMenuImpactes(await idArticle("Mayonnaise"))).toContain("Loaded Beef Fries");
    // Les emballages ne retirent rien du menu.
    expect(await produitsDuMenuImpactes(await idArticle("Sac papier"))).toEqual([]);
  });

  it("rupture : « Retirer du menu » chez la responsable achats et la manager, puis « Remettre au menu »", async () => {
    maintenant(`${MERCREDI}T19:00:00+01:00`);
    const sauce = await idArticle("Sauce fromage");
    const { produits } = await signalerRupture(cuisine, cuisine.poste, sauce, "Plus de sauce fromage");
    expect(produits).toContain("Cheesy Fries");
    const [alerte] = await db.select().from(schema.alertes).where(eq(schema.alertes.cleUnique, `rupture:${sauce}`));
    expect(alerte.roles).toEqual(expect.arrayContaining(["proprietaire", "manager", "resp_achats"]));
    expect(alerte.detail).toContain("À retirer du menu");
    const [r] = await rupturesOuvertes();
    expect(r.menu?.statut).toBe("a_retirer");
    const retrait = (await tache(r.r.tacheRetraitId!))!;
    expect(retrait.titre).toContain("Retirer du menu");
    expect(retrait.posteId).toBe(achats.posteId);
    expect(retrait.posteBinomeId).toBe(manager.posteId);
    expect(retrait.structurante).toBe(true);
    expect(await faire(achats, retrait.id)).toEqual({ ok: true });
    expect((await rupturesOuvertes())[0].menu?.statut).toBe("retire");
    // Rupture terminée à la main : la tâche « Remettre au menu » part aux mêmes postes.
    await terminerRupture(manager, r.r.id);
    const [levee] = await db.select().from(schema.ruptures).where(eq(schema.ruptures.id, r.r.id));
    expect(levee.leveeLe).not.toBeNull();
    const remise = (await tache(levee.tacheRemiseId!))!;
    expect(remise.titre).toContain("Remettre au menu");
    expect(remise.posteBinomeId).toBe(manager.posteId);
    const [alerteApres] = await db.select().from(schema.alertes).where(eq(schema.alertes.id, alerte.id));
    expect(alerteApres.traiteeLe).not.toBeNull();
  });

  it("une rupture levée avant le retrait annule la tâche ; une préparation maison peut être en rupture", async () => {
    const sauceEasy = await idArticle("Sauce Easy");
    const { produits } = await signalerRupture(cuisine, cuisine.poste, sauceEasy, null);
    expect(produits.length).toBeGreaterThan(0);
    const [r] = await db.select().from(schema.ruptures).where(and(eq(schema.ruptures.articleId, sauceEasy)));
    await leverRupture(sauceEasy, db, "Sauce refaite", manager);
    expect((await tache(r.tacheRetraitId!))?.statut).toBe("annulee");
    const [apres] = await db.select().from(schema.ruptures).where(eq(schema.ruptures.id, r.id));
    expect(apres.tacheRemiseId).toBeNull();
  });

  it("commande d'emballages habituelle : la manager valide ; grosse commande ou nouveau fournisseur : un propriétaire", async () => {
    const emballages = await idFournisseur("Emballages et stickers");
    const boite = await idArticle("Boîte burger");
    const [af] = await db
      .select()
      .from(schema.articleFournisseurs)
      .where(and(eq(schema.articleFournisseurs.articleId, boite), eq(schema.articleFournisseurs.fournisseurId, emballages)));
    await enregistrerPrix(owner, { articleFournisseurId: af.id, montant: 450, tvaPct: 0, estTtc: false, date: "2026-11-01" });
    // Fiche de départ « à vérifier » : nouveau fournisseur, un propriétaire valide.
    const id = await ajouterLigneManuelle(achats, emballages, boite, 2);
    expect((await niveauValidation(id)).role).toBe("proprietaire");
    // Fiche vérifiée : renouvellement habituel sous le seuil (900 DH) → la manager.
    await db.update(schema.fournisseurs).set({ statut: "actif" }).where(eq(schema.fournisseurs.id, emballages));
    const { statut, validation } = await preparerCommande(achats, id);
    expect(statut).toBe("en_attente_validation");
    expect(validation?.role).toBe("manager");
    const [alerte] = await db.select().from(schema.alertes).where(eq(schema.alertes.cleUnique, `commande_valider:${id}`));
    expect(alerte.roles).toEqual(["manager"]);
    await validerCommande(manager, "manager", id, true, null);
    const [c] = await db.select().from(schema.commandes).where(eq(schema.commandes.id, id));
    expect(c.statut).toBe("prete");
    expect(c.valideeParPersonneId).toBe(manager.personneId);
    // Modifiée après validation : elle repasse en brouillon, à soumettre de nouveau.
    const [ligne] = await db.select().from(schema.commandeLignes).where(eq(schema.commandeLignes.commandeId, id));
    await modifierLigne(achats, ligne.id, 20);
    const [c2] = await db.select().from(schema.commandes).where(eq(schema.commandes.id, id));
    expect(c2.statut).toBe("brouillon");
    // 20 cartons à 450 DH = 9 000 DH, au-delà du seuil de 5 000 DH : un propriétaire.
    const deux = await preparerCommande(achats, id);
    expect(deux.validation?.role).toBe("proprietaire");
    expect(deux.validation?.motif).toMatch(/Grosse commande/);
    await expect(validerCommande(manager, "manager", id, true, null)).rejects.toThrow(/propriétaire/);
    await validerCommande(owner, "proprietaire", id, true, null);
    // Une commande qui contient de la nourriture reste aux propriétaires.
    const melange = await ajouterLigneManuelle(achats, emballages, await idArticle("Mayonnaise"), 1);
    expect((await niveauValidation(melange)).role).toBe("proprietaire");
  });

  it("sanitaires clients : un passage par appui, l'indicateur suit l'intervalle de 15 min pendant le service", async () => {
    const JEUDI = "2026-12-10";
    const menage = await acteurPour("Ménage et débarrassage", "Aïcha");
    const grill = await acteurPour("Grill et montage", "Hamza");
    expect(peutNoterPassage(menage.poste)).toBe(true);
    expect(peutNoterPassage(manager.poste)).toBe(true);
    expect(peutNoterPassage(grill.poste)).toBe(false);
    const service = (await serviceDuJour(JEUDI))!;
    expect(service.debut.toISOString()).toBe("2026-12-10T12:30:00.000Z");
    expect(service.fin.toISOString()).toBe("2026-12-10T22:30:00.000Z");
    // Samedi et dimanche : début à 13:30 ; le dimanche, le service finit plus tôt.
    const samedi = (await serviceDuJour("2026-12-12"))!;
    expect([samedi.debut.toISOString(), samedi.fin.toISOString()]).toEqual(["2026-12-12T13:30:00.000Z", "2026-12-12T22:45:00.000Z"]);
    const dimanche = (await serviceDuJour("2026-12-13"))!;
    expect([dimanche.debut.toISOString(), dimanche.fin.toISOString()]).toEqual(["2026-12-13T13:30:00.000Z", "2026-12-13T21:30:00.000Z"]);
    // Lundi : fermé, rien à suivre.
    expect(await serviceDuJour("2026-12-07")).toBeNull();
    expect(await bilanSanitaires("2026-12-07")).toBeNull();

    maintenant(`${JEUDI}T12:00:00Z`);
    expect(niveauPassage(await etatSanitaires(JEUDI), new Date()).niveau).toBe("avant_service");
    maintenant(`${JEUDI}T12:40:00Z`);
    expect(await noterPassage(menage)).toEqual({ doublon: false });
    maintenant(`${JEUDI}T12:40:30Z`);
    expect(await noterPassage(manager)).toEqual({ doublon: true });
    const etat = await etatSanitaires(JEUDI);
    expect(etat.nombre).toBe(1);
    expect(etat.dernier?.prenom).toBe("Aïcha");
    expect(niveauPassage(etat, new Date(`${JEUDI}T12:50:00Z`))).toEqual({ niveau: "ok", depuisMin: 10 });
    expect(niveauPassage(etat, new Date(`${JEUDI}T13:00:00Z`)).niveau).toBe("a_faire");
    expect(niveauPassage(etat, new Date(`${JEUDI}T13:15:00Z`))).toEqual({ niveau: "retard", depuisMin: 35 });
    maintenant(`${JEUDI}T13:15:00Z`);
    expect(await noterPassage(manager)).toEqual({ doublon: false });
    // Après le service : bilan, avec le plus long écart (du dernier passage à la fin du service).
    maintenant(`${JEUDI}T23:00:00Z`);
    expect(niveauPassage(await etatSanitaires(JEUDI), new Date()).niveau).toBe("apres_service");
    expect(await bilanSanitaires(JEUDI)).toEqual({ nombre: 2, plusLongEcartMin: 555, intervalleMin: 15 });
    expect(await ligneRapportSanitaires(JEUDI)).toBe("Sanitaires clients : 2 passages, plus long écart 555 min (objectif 15 min)");
  });
});
