/**
 * Briefs : chaque repère d'un point ({previsionnel}, {ruptures}…) donne l'info du jour lue à
 * l'équipe. Et la version de test met ses modèles de tâches à jour sans recharger : modèles
 * modifiés ou ajoutés, tâches du jour pas commencées rafraîchies, tâches entamées gardées.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { instantLocal } from "@/lib/dates";
import { db, schema } from "@/lib/db";
import { synchroniserModelesTaches } from "@/lib/demo/modeles";
import { TACHES } from "@/lib/donnees-initiales/postes-taches";
import { REPERES, type Repere } from "@/lib/reperes";
import { cloturerJournee } from "@/lib/services/cloture";
import { infosDuJour } from "@/lib/services/infos-du-jour";
import { declarerPerte } from "@/lib/services/pertes";
import { signalerRupture } from "@/lib/services/ruptures";
import { noterPassage } from "@/lib/services/sanitaires";
import { genererTachesDuJour, tachesDuPoste } from "@/lib/services/taches";
import { acteurPour, baseDisponible, idArticle, maintenant, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();
// Le lundi est fermé : le dimanche 6 précède le mardi 8.
const DIMANCHE = "2026-12-06";
const MARDI = "2026-12-08";
const MERCREDI = "2026-12-09";
const TOUS = Object.keys(REPERES) as Repere[];

async function tacheDuJour(posteId: number, journee: string, titre: string) {
  const t = (await tachesDuPoste(posteId, journee)).find((x) => x.titre.startsWith(titre));
  if (!t) throw new Error(`Tâche introuvable : ${titre}`);
  return t;
}

describe.skipIf(!disponible)("briefs : infos du jour sous les points", () => {
  let manager: ActeurTest;
  let cuisine: ActeurTest;

  beforeAll(async () => {
    await reinitialiserBase();
    manager = await acteurPour("Manager", "Leïla");
    cuisine = await acteurPour("Responsable cuisine", "Driss");
    maintenant(`${MARDI}T23:30:00+01:00`);
    await cloturerJournee(manager, MARDI, { caRealise: 5000, tickets: 50, especes: 2000, carte: 3000, manquant: -20, faitMarquant: "Groupe de 12 à 20 h" });
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("chaque repère donne une phrase, sans erreur", async () => {
    maintenant(`${MERCREDI}T12:10:00+01:00`);
    await genererTachesDuJour(MERCREDI);
    const infos = await infosDuJour(TOUS, MERCREDI);
    for (const r of TOUS) {
      expect(infos[r], r).toBeTruthy();
      expect(infos[r], r).not.toContain("Info indisponible");
    }
  });

  it("la veille et le prévisionnel s'appuient sur la clôture du dernier jour ouvert", async () => {
    maintenant(`${MERCREDI}T12:10:00+01:00`);
    const i = await infosDuJour(["veille", "previsionnel"], MERCREDI);
    // Les montants sont écrits avec des espaces insécables (fmtDH) : \s les reconnaît.
    expect(i.veille).toMatch(/^Hier \(mar\. 8 déc\.\) : CA 5\s000\sDH pour .+\sDH prévus \([+−]\d+\s%\), 50 tickets, manquant de caisse -20\sDH, fait marquant : « Groupe de 12 à 20 h »\.$/);
    // Panier moyen des 4 dernières semaines : 5 000 DH pour 50 tickets.
    expect(i.previsionnel).toMatch(/\sDH prévus, environ \d+ tickets \(panier moyen 100\sDH\)\.$/);
    // Le mardi suit un lundi fermé : la veille est le dernier jour ouvert, ici sans clôture.
    expect((await infosDuJour(["veille"], MARDI)).veille).toBe("Dernier jour ouvert (dim. 6 déc.) : pas de clôture saisie.");
  });

  it("les retards excluent le brief affiché ; l'équipe pas connectée est listée", async () => {
    maintenant(`${MERCREDI}T12:20:00+01:00`);
    const brief = await tacheDuJour(manager.posteId, MERCREDI, "Brief de début de service");
    const i = await infosDuJour(["retards", "restantes", "connexions"], MERCREDI, { tacheId: brief.id });
    // Les plus anciennes d'abord ; au-delà de 6, « et N autres ».
    expect(i.retards).toMatch(/^\d+ en retard :\n• Ouverture cuisine : sécurité et matériel \(Responsable cuisine\)\n• /);
    expect(i.retards).not.toContain("Brief de début de service");
    expect(i.restantes).toMatch(/^\d+ encore à faire :\n• /);
    expect(i.connexions).toMatch(/^0 poste connecté sur \d+ aujourd'hui\. Pas encore connectés : Manager · Responsable achats · /);

    // La manager se connecte : elle sort de la liste.
    const [appareil] = await db.insert(schema.appareils).values({ jetonHash: "essai-infos-du-jour" }).returning();
    await db.insert(schema.sessions).values({ jetonHash: "session-infos-du-jour", posteId: manager.posteId, personneId: manager.personneId, appareilId: appareil.id });
    const apres = await infosDuJour(["connexions"], MERCREDI);
    expect(apres.connexions).toMatch(/^1 poste connecté sur \d+ aujourd'hui\. Pas encore connectés : Responsable achats · /);
    expect(apres.connexions).not.toContain("Manager");
  });

  it("sans comptage du matin validé, rien n'est déduit des préparations", async () => {
    maintenant(`${MERCREDI}T12:20:00+01:00`);
    const i = await infosDuJour(["preparations", "restes", "livraisons"], MERCREDI);
    // Toute la fiche, une préparation par ligne, puis l'avertissement.
    expect(i.preparations).toMatch(/^(\d+) à préparer d'après la fiche du jour :(\n• [^\n]+ : [^\n]+)+\nRestes du matin pas encore comptés : rien n'est déduit\.$/);
    expect(i.preparations).not.toContain("autres");
    expect(i.preparations).toMatch(/\n• Boulettes smash pressées : \d+ boulettes\n/);
    expect(i.restes).toBe("Comptage du matin pas encore validé : restes inconnus.");
    expect(i.livraisons).toBe("Aucune livraison attendue aujourd'hui.");
  });

  it("ruptures, produits retirés du menu, pertes et sanitaires du jour", async () => {
    // Service du mercredi à partir de 12 h 30, heure locale.
    maintenant(instantLocal(MERCREDI, "13:10").toISOString());
    const avant = await infosDuJour(["ruptures", "retires_menu", "pertes", "sanitaires"], MERCREDI);
    expect(avant.ruptures).toBe("Aucune rupture en cours.");
    expect(avant.retires_menu).toBe("Aucun produit retiré du menu.");
    expect(avant.pertes).toBe("Aucune perte déclarée aujourd'hui pour l'instant.");
    expect(avant.sanitaires).toBe("Aucun passage noté aujourd'hui.");

    const sauce = await idArticle("Sauce fromage");
    const { produits } = await signalerRupture(cuisine, cuisine.poste, sauce, null);
    expect(produits).toContain("Cheesy Fries");
    await declarerPerte(cuisine, { articleId: await idArticle("Boulettes smash pressées"), quantite: 3, motif: "rate" });
    await noterPassage(manager, instantLocal(MERCREDI, "12:40"));
    await noterPassage(manager, instantLocal(MERCREDI, "13:00"));

    const i = await infosDuJour(["ruptures", "retires_menu", "pertes", "sanitaires"], MERCREDI);
    expect(i.ruptures).toMatch(/^1 en rupture : Sauce fromage → retiré du menu : .*Cheesy Fries.* \(pas encore fait en caisse\)$/);
    expect(i.retires_menu).toMatch(/^Retirés du menu : .*Cheesy Fries.* \(Sauce fromage en rupture\) : à désactiver en caisse$/);
    expect(i.pertes).toMatch(/^1 perte.* : Boulettes smash pressées 3 .*\(raté\)$/);
    // Écarts : 12 h 30 → 12 h 40 → 13 h → maintenant (13 h 10) ; le plus long fait 20 min.
    expect(i.sanitaires).toBe("2 passages, plus long écart 20 min (objectif : un passage toutes les 15 min).");
  });

  it("fin de service : les tâches de fermeture à venir, avec leur heure et qui les fait", async () => {
    maintenant(instantLocal(MERCREDI, "22:36").toISOString());
    const brief = await tacheDuJour(manager.posteId, MERCREDI, "Brief de fin de service");
    const { fermeture } = await infosDuJour(["fermeture"], MERCREDI, { tacheId: brief.id });
    // Tâche partagée : les deux postes sont nommés. Les tâches oubliées plus tôt sont comptées à part.
    expect(fermeture).toMatch(/^\d+ à faire d'ici la fermeture :\n• 22:40 Machine à glace : relevé de température \(Responsable achats ou Manager\)\n• 22:45 /);
    expect(fermeture).toContain("\n• 22:45 Nettoyage de la plaque smash — après le soir (Grill et montage)");
    expect(fermeture).not.toContain("Brief de fin de service");
    expect(fermeture).not.toContain("Ouverture cuisine");
    expect(fermeture).toMatch(/\nEt \d+ tâches du jour en retard : voir l'écran Équipe\.$/);
  });

  it("demain : prochain jour ouvert, même après un jour fermé", async () => {
    maintenant(`${MERCREDI}T22:40:00+01:00`);
    expect((await infosDuJour(["demain"], MERCREDI)).demain).toMatch(/^Demain, jeudi 10 décembre : .+\sDH prévus, service de 12:30 à 22:30\.$/);
    maintenant(`${DIMANCHE}T21:40:00+01:00`);
    expect((await infosDuJour(["demain"], DIMANCHE)).demain).toMatch(/^Demain lundi : fermé\. Prochain service mardi 8 décembre : .+\sDH prévus, service de 12:30 à 22:30\.$/);
    expect((await infosDuJour(["livraisons_demain"], DIMANCHE)).livraisons_demain).toBe("Livraisons du mar. 8 déc. : aucune commandée.");
  });
});

describe.skipIf(!disponible)("version de test : modèles de tâches mis à jour sans recharger", () => {
  const JEUDI = "2026-12-10";
  let manager: ActeurTest;
  let achats: ActeurTest;

  beforeAll(async () => {
    await reinitialiserBase();
    manager = await acteurPour("Manager", "Leïla");
    achats = await acteurPour("Responsable achats", "Karima");
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("juste après le chargement, rien n'est à mettre à jour", async () => {
    maintenant(`${JEUDI}T09:00:00+01:00`);
    const b = await synchroniserModelesTaches();
    expect(b.modifies).toEqual([]);
    expect(b.ajoutes).toEqual([]);
  });

  it("modèle modifié ou manquant : remis d'après les données initiales, sans toucher aux tâches entamées", async () => {
    maintenant(`${JEUDI}T09:00:00+01:00`);
    await genererTachesDuJour(JEUDI);
    const modele = async (titre: string, posteId: number) =>
      (await db.select().from(schema.tacheModeles).where(and(eq(schema.tacheModeles.titre, titre), eq(schema.tacheModeles.posteId, posteId))))[0];

    // Ancienne version : brief de début à 2 points, pas encore commencé.
    const brief = await modele("Brief de début de service", manager.posteId);
    await db.update(schema.tacheModeles).set({ points: ["Ancien point 1", "Ancien point 2"] }).where(eq(schema.tacheModeles.id, brief.id));
    const tBrief = await tacheDuJour(manager.posteId, JEUDI, "Brief de début de service");
    await db.update(schema.taches).set({ points: ["Ancien point 1", "Ancien point 2"], pointsCoches: [false, false] }).where(eq(schema.taches.id, tBrief.id));

    // Ouverture de la caisse : ancienne version, déjà entamée (un point coché).
    const caisse = (await db.select().from(schema.tacheModeles).where(eq(schema.tacheModeles.posteId, achats.posteId))).find((m) => m.titre.startsWith("Ouverture de la caisse"))!;
    await db.update(schema.tacheModeles).set({ points: ["Ancien A", "Ancien B"] }).where(eq(schema.tacheModeles.id, caisse.id));
    const tCaisse = await tacheDuJour(achats.posteId, JEUDI, "Ouverture de la caisse");
    await db.update(schema.taches).set({ points: ["Ancien A", "Ancien B"], pointsCoches: [true, false] }).where(eq(schema.taches.id, tCaisse.id));

    // Brief de fin de service : absent de l'ancienne version.
    const fin = await modele("Brief de fin de service", manager.posteId);
    await db.delete(schema.taches).where(eq(schema.taches.modeleId, fin.id));
    await db.delete(schema.tacheModeles).where(eq(schema.tacheModeles.id, fin.id));

    const b = await synchroniserModelesTaches();
    expect(b.modifies.sort()).toEqual(["Brief de début de service (Manager)", "Ouverture de la caisse : fonds compté, caisse et terminal testés (Responsable achats)"]);
    expect(b.ajoutes).toEqual(["Brief de fin de service (Manager)"]);
    expect(b.tachesRafraichies).toBe(1);
    expect(b.tachesCreees).toBe(1);

    const attendu = TACHES.find((t) => t.titre === "Brief de début de service")!.points!;
    const briefApres = await tacheDuJour(manager.posteId, JEUDI, "Brief de début de service");
    expect(briefApres.points).toEqual(attendu);
    expect(briefApres.pointsCoches).toEqual(attendu.map(() => false));
    expect((await modele("Brief de début de service", manager.posteId)).points).toEqual(attendu);
    // Entamée : gardée telle quelle.
    const caisseApres = await tacheDuJour(achats.posteId, JEUDI, "Ouverture de la caisse");
    expect(caisseApres.points).toEqual(["Ancien A", "Ancien B"]);
    expect(caisseApres.pointsCoches).toEqual([true, false]);
    expect((await tacheDuJour(manager.posteId, JEUDI, "Brief de fin de service")).points.length).toBeGreaterThanOrEqual(10);

    // Une seconde fois : plus rien à faire.
    const encore = await synchroniserModelesTaches();
    expect(encore).toEqual({ modifies: [], ajoutes: [], tachesRafraichies: 0, tachesCreees: 0 });
  });
});
