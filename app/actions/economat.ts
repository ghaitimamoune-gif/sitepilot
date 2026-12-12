"use server";

import type { ResultatAction } from "@/components/ui/BoutonAction";
import { acteur, actionAvecDroit } from "@/lib/auth/session";
import { parseNombre } from "@/lib/format";
import { DESTINATIONS, enregistrerSortie, estDestination } from "@/lib/services/economat";

/** Sortie de l'économat : une destination, une quantité par article (champs « q_<articleId> »). */
export async function actionSortieEconomat(_etat: ResultatAction | null, data: FormData): Promise<ResultatAction> {
  try {
    const s = await actionAvecDroit("economat:sortir");
    const destination = String(data.get("destination") ?? "");
    if (!estDestination(destination)) return { ok: false, erreur: "Choisissez pour qui sort la marchandise : cuisine, salle ou ménage." };
    const lignes: { articleId: number; quantite: number }[] = [];
    for (const [cle, valeur] of data.entries()) {
      if (!cle.startsWith("q_") || typeof valeur !== "string" || !valeur.trim()) continue;
      const quantite = parseNombre(valeur);
      if (quantite === null || quantite < 0) return { ok: false, erreur: `Quantité illisible : « ${valeur} ».` };
      if (quantite > 0) lignes.push({ articleId: Number(cle.slice(2)), quantite });
    }
    if (lignes.length === 0) return { ok: false, erreur: "Indiquez au moins une quantité sortie." };
    const n = await enregistrerSortie(acteur(s), destination, lignes);
    return { ok: true, message: `Sortie notée pour ${DESTINATIONS[destination].toLowerCase()} : ${n} article${n > 1 ? "s" : ""}.`, redirection: `/economat?ok=${Date.now()}` };
  } catch (e) {
    return { ok: false, erreur: e instanceof Error ? e.message : "Erreur." };
  }
}
