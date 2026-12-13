import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "@/lib/db";
import { chargerDemo, viderBase } from "@/lib/demo/charger";
import { appliquerPrenoms, CLE_PRENOMS_DEMO, enregistrerPrenoms, lirePrenomsJson, PRENOMS_DEMO, prenomsEnregistres } from "@/lib/demo/prenoms";
import { GROUPES_PARAMETRES } from "@/lib/services/parametres";
import { acteurPour, baseDisponible, reinitialiserBase } from "./base";

const disponible = await baseDisponible();

// Prénoms d'essai inventés : le dépôt est public, les vrais prénoms de l'équipe n'y figurent pas.
async function personnesDu(nomPoste: string) {
  const [p] = await db.select().from(schema.postes).where(eq(schema.postes.nom, nomPoste));
  return db
    .select({ id: schema.personnes.id, prenom: schema.personnes.prenom, archivee: schema.personnes.archivee })
    .from(schema.personnes)
    .where(eq(schema.personnes.posteId, p.id))
    .orderBy(schema.personnes.id);
}

describe.skipIf(!disponible)("version de test : vrais prénoms de l'équipe", () => {
  beforeAll(async () => {
    await reinitialiserBase();
    for (const [poste, prenom] of Object.entries(PRENOMS_DEMO)) await acteurPour(poste, prenom);
  });

  it("vérifie le JSON : poste connu, prénom valable, présenté comme à la connexion", () => {
    const postes = ["Manager", "Serveur"];
    expect(lirePrenomsJson('{"Manager":"  leïla "}', postes)).toEqual({ Manager: "Leïla" });
    expect(() => lirePrenomsJson('{"Gérant":"Leïla"}', postes)).toThrow("Poste inconnu : Gérant");
    expect(() => lirePrenomsJson('{"Manager":"L"}', postes)).toThrow("Prénom invalide pour Manager");
    expect(() => lirePrenomsJson('{"Manager":3}', postes)).toThrow("Prénom invalide pour Manager");
    expect(() => lirePrenomsJson("[]", postes)).toThrow("JSON attendu");
    expect(() => lirePrenomsJson("pas du json", postes)).toThrow("JSON attendu");
    expect(() => lirePrenomsJson("{}", postes)).toThrow("Aucun prénom");
  });

  it("renomme sur place : même personne, donc l'historique et la session ouverte suivent", async () => {
    const [nadia] = await personnesDu("Manager");
    const log: string[] = [];
    await appliquerPrenoms({ Manager: "Leïla" }, {}, (m) => log.push(m));
    expect(await personnesDu("Manager")).toEqual([{ id: nadia.id, prenom: "Leïla", archivee: false }]);
    expect(log.join("\n")).toContain("Nadia → Leïla");
    // Rejouer ne change rien.
    await appliquerPrenoms({ Manager: "Leïla" }, { Manager: "Leïla" }, () => undefined);
    expect(await personnesDu("Manager")).toEqual([{ id: nadia.id, prenom: "Leïla", archivee: false }]);
  });

  it("garde un prénom déjà tapé à la connexion et archive le prénom fictif (plus proposé)", async () => {
    await acteurPour("Responsable achats", "Karima");
    await appliquerPrenoms({ "Responsable achats": "Karima" }, {}, () => undefined);
    expect((await personnesDu("Responsable achats")).map((p) => [p.prenom, p.archivee])).toEqual([
      ["Salma", true],
      ["Karima", false],
    ]);
  });

  it("change un vrai prénom déjà donné ; ajoute le prénom sur un poste sans personne", async () => {
    await appliquerPrenoms({ "Responsable cuisine": "Omar" }, {}, () => undefined);
    const [omar] = await personnesDu("Responsable cuisine");
    await appliquerPrenoms({ "Responsable cuisine": "Driss" }, { "Responsable cuisine": "Omar" }, () => undefined);
    expect(await personnesDu("Responsable cuisine")).toEqual([{ id: omar.id, prenom: "Driss", archivee: false }]);
    await appliquerPrenoms({ Serveur: "Rachid" }, {}, () => undefined);
    expect((await personnesDu("Serveur")).map((p) => p.prenom)).toEqual(["Rachid"]);
  });

  it("garde les prénoms dans un paramètre absent de la page Paramètres", async () => {
    expect(await prenomsEnregistres()).toEqual({});
    await enregistrerPrenoms({ Manager: "Leïla" });
    await enregistrerPrenoms({ Manager: "Leïla", "Responsable achats": "Karima" });
    expect(await prenomsEnregistres()).toEqual({ Manager: "Leïla", "Responsable achats": "Karima" });
    expect(GROUPES_PARAMETRES.flatMap((g) => g.cles)).not.toContain(CLE_PRENOMS_DEMO);
    await db.update(schema.parametres).set({ valeur: "illisible" }).where(eq(schema.parametres.cle, CLE_PRENOMS_DEMO));
    expect(await prenomsEnregistres()).toEqual({});
  });

  it("rechargement : la démonstration reprend les vrais prénoms, historique compris", async () => {
    await viderBase();
    await chargerDemo();
    await appliquerPrenoms({ Manager: "Leïla", "Responsable cuisine": "Driss" }, {}, () => undefined);
    const [leila] = await personnesDu("Manager");
    expect((await personnesDu("Manager")).map((p) => p.prenom)).toEqual(["Leïla"]);
    expect((await personnesDu("Responsable cuisine")).map((p) => p.prenom)).toEqual(["Driss"]);
    expect((await personnesDu("Responsable achats")).map((p) => p.prenom)).toEqual(["Salma"]);
    // Les sorties d'économat de la démonstration, notées par la manager, portent son vrai prénom.
    const sorties = await db.select({ personneId: schema.sortiesEconomat.personneId }).from(schema.sortiesEconomat);
    expect(sorties.length).toBeGreaterThan(0);
    expect(sorties.every((s) => s.personneId === leila.id)).toBe(true);
  });
});
