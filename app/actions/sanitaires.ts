"use server";

import { revalidatePath } from "next/cache";
import type { ResultatAction } from "@/components/ui/BoutonAction";
import { peutNoterPassage } from "@/lib/auth/droits";
import { acteur, sessionCourante } from "@/lib/auth/session";
import { noterPassage } from "@/lib/services/sanitaires";

/** « Passage fait » aux sanitaires clients. */
export async function actionPassageSanitaires(_etat: ResultatAction | null, _data: FormData): Promise<ResultatAction> {
  try {
    const s = await sessionCourante();
    if (!s) return { ok: false, erreur: "Session expirée, reconnectez-vous." };
    if (!peutNoterPassage(s.poste)) return { ok: false, erreur: "Les passages aux sanitaires sont notés par la manager et l'équipe de salle." };
    const { doublon } = await noterPassage(acteur(s));
    revalidatePath("/manager");
    revalidatePath("/taches");
    return { ok: true, message: doublon ? "Passage déjà noté à l'instant." : "Passage noté." };
  } catch (e) {
    return { ok: false, erreur: e instanceof Error ? e.message : "Erreur." };
  }
}
