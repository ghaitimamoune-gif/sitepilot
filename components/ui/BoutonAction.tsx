"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition, type ReactNode } from "react";
import { AlerteValidation, lignesMessage, TITRE_MANQUANTS, TITRE_REFUS, type ContenuAlerte } from "./AlerteValidation";

export type ResultatAction = { ok: true; message?: string; redirection?: string } | { ok: false; erreur: string };

/**
 * Bouton qui déclenche une action serveur : état d'attente, confirmation facultative,
 * rafraîchissement de la page ensuite.
 *
 * Un bouton n'est jamais grisé sans explication : tant que `manquants` n'est pas vide, il reste
 * appuyable (en plus pâle) et ouvre une fenêtre qui liste ce qu'il manque. Si le serveur refuse,
 * la même fenêtre affiche ses raisons (une par ligne).
 */
export function BoutonAction({
  action,
  children,
  className = "btn-brand",
  confirmer,
  disabled,
  apres,
  manquants,
  titreManquants = TITRE_MANQUANTS,
}: {
  action: () => Promise<ResultatAction | void>;
  children: ReactNode;
  className?: string;
  confirmer?: string;
  disabled?: boolean;
  apres?: (r: ResultatAction | void) => void;
  /** Ce qu'il reste à faire avant de pouvoir valider (une ligne par information manquante). */
  manquants?: string[];
  titreManquants?: string;
}) {
  const [pending, start] = useTransition();
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [alerte, setAlerte] = useState<ContenuAlerte | null>(null);
  const fermer = useCallback(() => setAlerte(null), []);
  const router = useRouter();
  const incomplet = (manquants?.length ?? 0) > 0;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className={clsx(className, pending && "pulse", incomplet && "opacity-60")}
        disabled={disabled || pending}
        onClick={() => {
          if (incomplet) {
            setAlerte({ titre: titreManquants, lignes: manquants! });
            return;
          }
          if (confirmer && !window.confirm(confirmer)) return;
          setErreur(null);
          setMessage(null);
          start(async () => {
            try {
              const r = await action();
              if (r && !r.ok) {
                setErreur(r.erreur);
                setAlerte({ titre: TITRE_REFUS, lignes: lignesMessage(r.erreur) });
                return;
              }
              if (r && r.ok && r.message) setMessage(r.message);
              apres?.(r);
              if (r && r.ok && r.redirection) router.push(r.redirection);
              else router.refresh();
            } catch (e) {
              const texte = e instanceof Error ? e.message : "Erreur inattendue.";
              setErreur(texte);
              setAlerte({ titre: TITRE_REFUS, lignes: lignesMessage(texte) });
            }
          });
        }}
      >
        {pending ? "…" : children}
      </button>
      {erreur && (
        <p role="alert" className="whitespace-pre-line text-sm text-red-600">
          {erreur}
        </p>
      )}
      {message && <p className="text-sm text-emerald-700">{message}</p>}
      <AlerteValidation alerte={alerte} onFermer={fermer} />
    </div>
  );
}
