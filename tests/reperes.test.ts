/**
 * Repères des points de tâche ({previsionnel}, {ruptures}…) : retirés du texte affiché, remplacés
 * par l'info du jour dans l'encadré bleu. Les tâches de départ n'utilisent que des repères connus.
 */
import { describe, expect, it } from "vitest";
import { TACHES } from "@/lib/donnees-initiales/postes-taches";
import { reperesDe, reperesInconnus, sansReperes } from "@/lib/reperes";

describe("repères des points de tâche", () => {
  it("trouve les repères connus, sans doublon, dans l'ordre", () => {
    expect(reperesDe("CA {previsionnel} et {ruptures}, puis {previsionnel}")).toEqual(["previsionnel", "ruptures"]);
    expect(reperesDe("Livraisons {livraisons_demain}")).toEqual(["livraisons_demain"]);
    expect(reperesDe("Rien à lire")).toEqual([]);
    expect(reperesDe("Faute de frappe {previsonel}")).toEqual([]);
  });

  it("signale les repères inconnus", () => {
    expect(reperesInconnus("Faute {previsonel} et {ruptures}")).toEqual(["previsonel"]);
    expect(reperesInconnus("Tout va bien {pertes}")).toEqual([]);
  });

  it("retire les repères du texte affiché sans toucher à la typographie", () => {
    expect(sansReperes("Prévisionnel du jour : CA et tickets attendus {previsionnel}")).toBe("Prévisionnel du jour : CA et tickets attendus");
    expect(sansReperes("Ruptures {ruptures}, à dire à l'équipe")).toBe("Ruptures, à dire à l'équipe");
    expect(sansReperes("Équipe {connexions} : qui manque")).toBe("Équipe : qui manque");
    // Un repère inconnu reste visible : la faute se voit et se corrige dans Paramètres.
    expect(sansReperes("Faute {previsonel} gardée")).toBe("Faute {previsonel} gardée");
  });

  it("les tâches de départ n'utilisent que des repères connus, et seulement dans les points", () => {
    for (const t of TACHES) {
      for (const p of t.points ?? []) {
        expect(reperesInconnus(p), `${t.titre} : ${p}`).toEqual([]);
        expect(sansReperes(p).length, `${t.titre} : ${p}`).toBeGreaterThan(3);
      }
      expect(reperesDe(`${t.titre} ${t.consigne ?? ""}`), t.titre).toEqual([]);
    }
  });

  it("chaque point des briefs dit qui parle ou vérifie", () => {
    for (const titre of ["Brief de début de service", "Brief de fin de service"]) {
      const t = TACHES.find((x) => x.titre === titre);
      expect(t, titre).toBeDefined();
      expect(t!.poste).toBe("Manager");
      expect(t!.points!.length).toBeGreaterThanOrEqual(10);
      for (const p of t!.points!) expect(p, `${titre} : ${p}`).toMatch(/^(Manager|Resp\. cuisine|Resp\. achats) — /);
      // Au moins une info du jour à lire.
      expect(t!.points!.flatMap(reperesDe).length).toBeGreaterThan(3);
    }
  });
});
