"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";
import { actionPassageSanitaires } from "@/app/actions/sanitaires";
import { Formulaire } from "@/components/ui/Formulaire";
import { heureLocale } from "@/lib/dates";
import { dureeCourte, niveauPassage, plusLongEcart, type EtatSanitaires } from "@/lib/sanitaires";

/** Heure courante, rafraîchie toutes les 30 s (part de l'heure du rendu serveur pour éviter un écart à l'affichage). */
function useMaintenant(rendLe: string): Date {
  const [maintenant, setMaintenant] = useState(() => new Date(rendLe));
  useEffect(() => {
    setMaintenant(new Date());
    const id = setInterval(() => setMaintenant(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return maintenant;
}

/** Sanitaires clients : dernier passage, « Passage fait » en un appui, bilan du jour. */
export function CarteSanitaires({ etat, rendLe, peutNoter }: { etat: EtatSanitaires; rendLe: string; peutNoter: boolean }) {
  const maintenant = useMaintenant(rendLe);
  const { niveau, depuisMin } = niveauPassage(etat, maintenant);
  const ecart = plusLongEcart(etat, maintenant);
  const debut = etat.debut ? heureLocale(new Date(etat.debut)) : null;
  const fin = etat.fin ? heureLocale(new Date(etat.fin)) : null;
  const dernierDansService = etat.dernier !== null && etat.debut !== null && Date.parse(etat.dernier.faitLe) > Date.parse(etat.debut);
  const qui = etat.dernier?.prenom ? ` (${etat.dernier.prenom})` : "";
  const depuis = dureeCourte(depuisMin ?? 0);

  let texte: string;
  switch (niveau) {
    case "ferme":
      texte = "Restaurant fermé aujourd'hui.";
      break;
    case "avant_service":
      texte = `Le service commence à ${debut}.`;
      break;
    case "apres_service":
      texte = `Service terminé : ${etat.nombre} passage${etat.nombre > 1 ? "s" : ""}${ecart !== null ? `, plus long écart ${ecart} min` : ""}.`;
      break;
    case "ok":
      texte = dernierDansService ? `Dernier passage il y a ${depuis}${qui}.` : `Service commencé à ${debut} : premier passage à faire.`;
      break;
    case "a_faire":
      texte = dernierDansService ? `Passage à faire : dernier il y a ${depuis}${qui}.` : `Passage à faire : aucun depuis ${debut}.`;
      break;
    case "retard":
      texte = dernierDansService ? `En retard : dernier passage il y a ${depuis}${qui}.` : `En retard : aucun passage depuis ${debut}.`;
      break;
  }

  return (
    <section className={clsx("card flex flex-col gap-2", niveau === "retard" && "border-red-300", niveau === "a_faire" && "border-amber-300")}>
      <h2 className="text-base">Sanitaires clients</h2>
      <p
        className={clsx(
          "text-sm font-semibold",
          niveau === "ok" && "text-emerald-700",
          niveau === "a_faire" && "text-amber-700",
          niveau === "retard" && "text-red-700",
          (niveau === "ferme" || niveau === "avant_service" || niveau === "apres_service") && "text-muted",
        )}
        role={niveau === "retard" ? "alert" : undefined}
      >
        {texte}
      </p>
      <p className="text-xs text-muted">
        Un passage toutes les {etat.intervalleMin} min pendant le service{debut && fin ? ` (${debut}–${fin})` : ""}, ou après chaque client.
      </p>
      {peutNoter && niveau !== "ferme" && (
        <Formulaire action={actionPassageSanitaires} bouton="Passage fait">
          {null}
        </Formulaire>
      )}
      {etat.nombre > 0 && niveau !== "apres_service" && (
        <p className="text-xs text-muted">
          Aujourd&apos;hui : {etat.nombre} passage{etat.nombre > 1 ? "s" : ""}
          {ecart !== null ? ` · plus long écart ${ecart} min` : ""}
        </p>
      )}
    </section>
  );
}
