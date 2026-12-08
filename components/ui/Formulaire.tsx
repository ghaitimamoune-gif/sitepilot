"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlerteValidation, champsInvalides, lignesMessage, TITRE_MANQUANTS, TITRE_REFUS, type ContenuAlerte } from "./AlerteValidation";
import type { ResultatAction } from "./BoutonAction";

export type ActionFormulaire = (etat: ResultatAction | null, data: FormData) => Promise<ResultatAction>;

/**
 * Vérification avant envoi : si des champs obligatoires sont vides ou mal remplis, rien n'est
 * envoyé et une fenêtre liste ce qu'il manque ; en la fermant, on arrive sur le premier champ.
 */
export function useVerificationFormulaire() {
  const [alerte, setAlerte] = useState<ContenuAlerte | null>(null);
  const premier = useRef<HTMLElement | null>(null);
  const [essaye, setEssaye] = useState(false);
  const verifier = useCallback((e: FormEvent<HTMLFormElement>) => {
    const invalides = champsInvalides(e.currentTarget);
    if (invalides.length === 0) return;
    e.preventDefault();
    setEssaye(true);
    premier.current = invalides[0].element;
    setAlerte({ titre: TITRE_MANQUANTS, lignes: invalides.map((c) => c.ligne) });
  }, []);
  const fermer = useCallback(() => {
    setAlerte(null);
    const champ = premier.current;
    premier.current = null;
    if (champ) {
      champ.scrollIntoView({ block: "center", behavior: "smooth" });
      champ.focus({ preventScroll: true });
    }
  }, []);
  const refus = useCallback((erreur: string) => setAlerte({ titre: TITRE_REFUS, lignes: lignesMessage(erreur) }), []);
  return { alerte, verifier, fermer, refus, essaye };
}

/**
 * Formulaire branché sur une action serveur. Champs obligatoires vérifiés avant l'envoi,
 * refus du serveur affiché dans une fenêtre, puis rafraîchissement de la page (ou redirection)
 * en cas de succès.
 */
export function Formulaire({
  action,
  children,
  className,
  bouton = "Enregistrer",
  boutonClasse = "btn-brand w-full",
  onSucces,
}: {
  action: ActionFormulaire;
  children: ReactNode;
  className?: string;
  bouton?: ReactNode;
  boutonClasse?: string;
  onSucces?: () => void;
}) {
  const [etat, soumettre, pending] = useActionState(action, null);
  const { alerte, verifier, fermer, refus, essaye } = useVerificationFormulaire();
  const router = useRouter();
  useEffect(() => {
    if (etat?.ok) {
      onSucces?.();
      if (etat.redirection) router.push(etat.redirection);
      else router.refresh();
    } else if (etat && !etat.ok) refus(etat.erreur);
  }, [etat, router, onSucces, refus]);
  return (
    <form action={soumettre} noValidate onSubmit={verifier} className={clsx("flex flex-col gap-3", essaye && "formulaire-essaye", className)}>
      {children}
      {etat && !etat.ok && (
        <p role="alert" className="whitespace-pre-line rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100">
          {etat.erreur}
        </p>
      )}
      {etat?.ok && etat.message && <p className="text-sm text-emerald-700">{etat.message}</p>}
      <button type="submit" className={clsx(boutonClasse, pending && "pulse")} disabled={pending}>
        {pending ? "…" : bouton}
      </button>
      <AlerteValidation alerte={alerte} onFermer={fermer} />
    </form>
  );
}
