/**
 * Remplacement temporaire d'un poste clé : code provisoire à 4 chiffres, valable du premier
 * au dernier jour inclus, arrêtable à tout moment ; droits de la manager limités aux
 * responsables salle, achats et cuisine.
 */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, schema } from "@/lib/db";
import { verifierPinHash } from "@/lib/auth/crypto";
import {
  arreterRemplacement,
  creerRemplacement,
  peutFaireRemplacer,
  pinPrisParRemplacement,
  remplacementPourPin,
  remplacementsActifs,
} from "@/lib/services/remplacements";
import { acteurPour, baseDisponible, maintenant, reinitialiserBase, type ActeurTest } from "./base";

const disponible = await baseDisponible();

async function poste(nom: string) {
  const [p] = await db.select().from(schema.postes).where(eq(schema.postes.nom, nom));
  return p;
}

describe.skipIf(!disponible)("remplacements temporaires", () => {
  let manager: ActeurTest;

  beforeAll(async () => {
    await reinitialiserBase();
    maintenant("2026-12-09T11:00:00+01:00");
    manager = await acteurPour("Manager", "Leila");
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("la manager fait remplacer les postes clés, pas les autres", () => {
    expect(peutFaireRemplacer("manager", "resp_cuisine")).toBe(true);
    expect(peutFaireRemplacer("manager", "resp_achats")).toBe(true);
    expect(peutFaireRemplacer("manager", "resp_salle")).toBe(true);
    expect(peutFaireRemplacer("manager", "manager")).toBe(false);
    expect(peutFaireRemplacer("manager", "employe")).toBe(false);
    expect(peutFaireRemplacer("manager", "proprietaire")).toBe(false);
    expect(peutFaireRemplacer("proprietaire", "manager")).toBe(true);
    expect(peutFaireRemplacer("proprietaire", "proprietaire")).toBe(false);
    expect(peutFaireRemplacer("resp_cuisine", "resp_salle")).toBe(false);
  });

  it("refuse un poste non autorisé, des dates passées ou trop longues", async () => {
    const managerPoste = await poste("Manager");
    const cuisine = await poste("Responsable cuisine");
    await expect(creerRemplacement(manager, "manager", { posteId: managerPoste.id, prenom: "Nadia", debut: "2026-12-09", fin: "2026-12-10" })).rejects.toThrow(/postes clés/);
    await expect(creerRemplacement(manager, "manager", { posteId: cuisine.id, prenom: "Nadia", debut: "2026-12-08", fin: "2026-12-10" })).rejects.toThrow(/aujourd'hui au plus tôt/);
    await expect(creerRemplacement(manager, "manager", { posteId: cuisine.id, prenom: "Nadia", debut: "2026-12-10", fin: "2026-12-09" })).rejects.toThrow(/précède/);
    await expect(creerRemplacement(manager, "manager", { posteId: cuisine.id, prenom: "Nadia", debut: "2026-12-09", fin: "2027-01-20" })).rejects.toThrow(/31 jours/);
    await expect(creerRemplacement(manager, "manager", { posteId: cuisine.id, prenom: "4", debut: "2026-12-09", fin: "2026-12-10" })).rejects.toThrow(/Prénom/);
  });

  it("le code marche du premier au dernier jour inclus, puis plus du tout", async () => {
    const cuisine = await poste("Responsable cuisine");
    const r = await creerRemplacement(manager, "manager", { posteId: cuisine.id, prenom: "karim", debut: "2026-12-10", fin: "2026-12-12", motif: "Congé" });
    expect(r.pin).toMatch(/^\d{4}$/);
    expect(r.prenom).toBe("Karim");
    expect(r.posteNom).toBe("Responsable cuisine");

    // Le code ne reprend aucun code de poste existant.
    const postes = await db.select().from(schema.postes).where(eq(schema.postes.actif, true));
    for (const p of postes) expect(await verifierPinHash(r.pin, p.pinHash)).toBe(false);
    expect(await pinPrisParRemplacement(r.pin)).toBe(true);

    // Pas encore commencé : visible comme « à venir », code refusé.
    expect(await remplacementPourPin(r.pin)).toBeNull();
    expect((await remplacementsActifs()).find((x) => x.id === r.id)).toMatchObject({ prenom: "Karim", enCours: false });

    maintenant("2026-12-10T09:00:00+01:00");
    expect(await remplacementPourPin(r.pin)).toEqual({ id: r.id, posteId: cuisine.id, role: "resp_cuisine" });
    maintenant("2026-12-13T02:00:00+01:00"); // nuit du 12 au 13 : encore la journée d'exploitation du 12
    expect(await remplacementPourPin(r.pin)).not.toBeNull();
    maintenant("2026-12-13T10:00:00+01:00");
    expect(await remplacementPourPin(r.pin)).toBeNull();
    expect((await remplacementsActifs()).some((x) => x.id === r.id)).toBe(false);

    // Information des propriétaires.
    const alertes = await db.select().from(schema.alertes).where(and(eq(schema.alertes.objetType, "remplacement"), eq(schema.alertes.objetId, r.id)));
    expect(alertes).toHaveLength(1);
  });

  it("l'arrêt coupe le code et ferme les sessions ouvertes avec lui", async () => {
    maintenant("2026-12-14T11:00:00+01:00");
    const achats = await poste("Responsable achats");
    const r = await creerRemplacement(manager, "manager", { posteId: achats.id, prenom: "Sara", debut: "2026-12-14", fin: "2026-12-20" });
    expect(await remplacementPourPin(r.pin)).not.toBeNull();

    const sara = await acteurPour("Responsable achats", "Sara");
    const [appareil] = await db.insert(schema.appareils).values({ jetonHash: `appareil-test-${r.id}`, libelle: "Téléphone achats" }).returning();
    await db.insert(schema.sessions).values({
      jetonHash: `session-test-${r.id}`,
      posteId: achats.id,
      personneId: sara.personneId,
      appareilId: appareil.id,
      remplacementId: r.id,
    });

    await expect(arreterRemplacement(manager, "resp_cuisine", r.id)).rejects.toThrow();
    await arreterRemplacement(manager, "manager", r.id);
    expect(await remplacementPourPin(r.pin)).toBeNull();
    const ouvertes = await db.select().from(schema.sessions).where(and(eq(schema.sessions.remplacementId, r.id), isNull(schema.sessions.fermeeLe)));
    expect(ouvertes).toHaveLength(0);
  });
});
