import { describe, expect, it } from "vitest";
import { conversionCommande, uniteAccordee } from "@/lib/format";

describe("unités affichées", () => {
  it("accorde l'unité au nombre, sans toucher aux abréviations", () => {
    expect(uniteAccordee("unité", 18)).toBe("unités");
    expect(uniteAccordee("seau", 2)).toBe("seaux");
    expect(uniteAccordee("paquet de 50", 3)).toBe("paquets de 50");
    expect(uniteAccordee("tranche", 1.5)).toBe("tranche");
    expect(uniteAccordee("kg", 20)).toBe("kg");
    expect(uniteAccordee("L", 20)).toBe("L");
  });

  it("rapporte le conditionnement d'achat à l'unité de comptage", () => {
    expect(conversionCommande("seau de 3,6 L", 3.4, "kg")).toBe("seau de 3,6 L = 3,4 kg");
    expect(conversionCommande("pack de 18", 18, "unité")).toBe("pack de 18 = 18 unités");
    expect(conversionCommande("kg", 50, "tranche")).toBe("kg = 50 tranches");
    expect(conversionCommande("L", 0.05, "bidon")).toBe("L (1 bidon = 20 L)");
    expect(conversionCommande("sticker", 0.002, "rouleau de 500")).toBe("sticker (1 rouleau de 500 = 500 stickers)");
    expect(conversionCommande("kg", 1, "kg")).toBe("kg");
    expect(conversionCommande("pot de 50", 1, "paquet de 50")).toBe("pot de 50 = 1 paquet de 50");
  });
});
