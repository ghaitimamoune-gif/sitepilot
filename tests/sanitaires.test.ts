import { describe, expect, it } from "vitest";
import { dureeCourte, ecartsPassages, niveauPassage, plusLongEcart, type EtatSanitaires } from "@/lib/sanitaires";
import { GROUPES_PARAMETRES, PARAMETRES_DEFAUT, PARAMETRES_INTERNES } from "@/lib/services/parametres";

const etat = (passages: string[]): EtatSanitaires => ({
  intervalleMin: 15,
  debut: "2026-12-10T12:30:00.000Z",
  fin: "2026-12-10T22:30:00.000Z",
  nombre: passages.length,
  dernier: passages.length ? { faitLe: passages.at(-1)!, prenom: "Aïcha" } : null,
  passages,
});

describe("sanitaires clients", () => {
  it("écarts : de l'ouverture au premier passage, entre passages, du dernier à maintenant", () => {
    const e = etat(["2026-12-10T12:40:00.000Z", "2026-12-10T12:52:00.000Z"]);
    expect(ecartsPassages(e, new Date("2026-12-10T13:10:00.000Z"))).toEqual([10, 12, 18]);
    expect(plusLongEcart(e, new Date("2026-12-10T13:10:00.000Z"))).toBe(18);
    // Avant le service : rien à mesurer.
    expect(plusLongEcart(e, new Date("2026-12-10T12:00:00.000Z"))).toBeNull();
    // Un passage avant l'ouverture ne compte pas dans les écarts du service.
    expect(ecartsPassages(etat(["2026-12-10T12:20:00.000Z"]), new Date("2026-12-10T12:45:00.000Z"))).toEqual([15]);
  });

  it("niveau : à jour jusqu'à 15 min, passage à faire jusqu'à 30, en retard au-delà", () => {
    const e = etat(["2026-12-10T13:00:00.000Z"]);
    expect(niveauPassage(e, new Date("2026-12-10T13:15:00.000Z"))).toEqual({ niveau: "ok", depuisMin: 15 });
    expect(niveauPassage(e, new Date("2026-12-10T13:16:00.000Z")).niveau).toBe("a_faire");
    expect(niveauPassage(e, new Date("2026-12-10T13:31:00.000Z")).niveau).toBe("retard");
    // Aucun passage : on compte depuis l'ouverture.
    expect(niveauPassage(etat([]), new Date("2026-12-10T12:50:00.000Z"))).toEqual({ niveau: "a_faire", depuisMin: 20 });
    expect(niveauPassage(etat([]), new Date("2026-12-10T23:00:00.000Z")).niveau).toBe("apres_service");
    expect(niveauPassage({ ...etat([]), debut: null, fin: null }, new Date()).niveau).toBe("ferme");
  });

  it("durées lisibles", () => {
    expect(dureeCourte(0)).toBe("moins d'une minute");
    expect(dureeCourte(7)).toBe("7 min");
    expect(dureeCourte(65)).toBe("1 h 05");
  });
});

describe("écran Paramètres", () => {
  it("chaque paramètre réglable figure dans un groupe, une seule fois", () => {
    const affiches = GROUPES_PARAMETRES.flatMap((g) => g.cles);
    expect(new Set(affiches).size).toBe(affiches.length);
    const reglables = Object.keys(PARAMETRES_DEFAUT).filter((k) => !PARAMETRES_INTERNES.includes(k as never));
    expect([...affiches].sort()).toEqual(reglables.sort());
  });
});
