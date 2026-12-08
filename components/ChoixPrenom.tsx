"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { actionChoisirPrenom } from "@/app/actions/auth";
import { AlerteValidation, lignesMessage, TITRE_MANQUANTS, TITRE_REFUS, type ContenuAlerte } from "@/components/ui/AlerteValidation";

/** Première fois : on tape son prénom. Les fois suivantes, les prénoms déjà utilisés sur ce poste, en un appui. */
export function ChoixPrenom({ prenoms }: { prenoms: { id: number; prenom: string }[] }) {
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [alerte, setAlerte] = useState<ContenuAlerte | null>(null);
  const fermer = useCallback(() => setAlerte(null), []);
  const [pending, start] = useTransition();
  const router = useRouter();

  const choisir = (prenom: string) => {
    setErreur(null);
    start(async () => {
      const r = await actionChoisirPrenom(prenom);
      if (!r.ok) {
        setErreur(r.erreur);
        setAlerte({ titre: TITRE_REFUS, lignes: lignesMessage(r.erreur) });
        return;
      }
      router.push(r.redirection ?? "/");
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {prenoms.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {prenoms.map((p) => (
            <button key={p.id} type="button" disabled={pending} onClick={() => choisir(p.prenom)} className="btn-ghost display text-xl">
              {p.prenom}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (saisie.trim().length < 2) {
            setAlerte({
              titre: TITRE_MANQUANTS,
              lignes: [prenoms.length > 0 ? "Touchez votre prénom ci-dessus, ou tapez-le (2 lettres au minimum)." : "Votre prénom (2 lettres au minimum)."],
            });
            return;
          }
          choisir(saisie);
        }}
      >
        <input
          className="input flex-1"
          value={saisie}
          onChange={(e) => setSaisie(e.target.value)}
          placeholder={prenoms.length > 0 ? "Autre prénom" : "Votre prénom"}
          autoComplete="given-name"
          autoCapitalize="words"
          maxLength={30}
          autoFocus={prenoms.length === 0}
        />
        <button type="submit" className={`btn-brand ${saisie.trim().length < 2 ? "opacity-60" : ""}`} disabled={pending}>
          {pending ? "…" : "Entrer"}
        </button>
      </form>
      {erreur && (
        <p role="alert" className="text-sm text-red-600">
          {erreur}
        </p>
      )}
      <AlerteValidation alerte={alerte} onFermer={fermer} />
    </div>
  );
}
