"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { actionArreterRemplacement, actionCreerRemplacement } from "@/app/actions/comptes";
import { AlerteValidation } from "@/components/ui/AlerteValidation";
import { BoutonAction } from "@/components/ui/BoutonAction";
import { useVerificationFormulaire } from "@/components/ui/Formulaire";
import { Badge, Carte, Champ } from "@/components/ui/primitives";
import { LIBELLE_ROLE, type Role } from "@/lib/auth/droits";

export interface PosteRemplacable {
  id: number;
  nom: string;
  role: Role;
}

export interface RemplacementLigne {
  id: number;
  posteNom: string;
  role: Role;
  prenom: string;
  debut: string;
  fin: string;
  motif: string | null;
  enCours: boolean;
  peutArreter: boolean;
}

function dateFr(iso: string): string {
  const [a, m, j] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j)).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * Remplacement temporaire d'un poste clé (responsable salle, achats, cuisine) : la manager
 * choisit le poste, le prénom du remplaçant et les dates ; l'appli tire un code provisoire
 * à 4 chiffres, affiché une seule fois, qui cesse de marcher après la date de fin.
 */
export function Remplacements({
  postes,
  remplacements,
  aujourdHui,
  finParDefaut,
  peutCreer,
}: {
  postes: PosteRemplacable[];
  remplacements: RemplacementLigne[];
  aujourdHui: string;
  finParDefaut: string;
  peutCreer: boolean;
}) {
  const [etat, soumettre, pending] = useActionState(actionCreerRemplacement, null);
  const [formulaire, setFormulaire] = useState(0);
  const [codeMasque, setCodeMasque] = useState(false);
  const [copie, setCopie] = useState(false);
  const router = useRouter();
  const verification = useVerificationFormulaire();
  const { refus } = verification;

  useEffect(() => {
    if (etat?.ok) {
      setCodeMasque(false);
      setFormulaire((n) => n + 1);
      router.refresh();
    } else if (etat && !etat.ok) refus(etat.erreur);
  }, [etat, router, refus]);

  const message = etat?.ok
    ? `Bonjour ${etat.prenom}, pour ton remplacement au poste ${etat.poste} du ${dateFr(etat.debut)} au ${dateFr(etat.fin)} : sur le téléphone du poste, ouvre Easy Burger Ops et tape le code ${etat.pin}, puis touche ton prénom. Ce code est personnel, ne le partage pas.`
    : "";

  return (
    <Carte titre="Remplacements temporaires">
      <p className="mb-3 text-sm text-muted">
        Quelqu&apos;un remplace un responsable (salle, achats, cuisine) ? Créez-lui un code provisoire : il ouvre le poste remplacé, avec ses tâches et ses écrans, jusqu&apos;à la date de fin.
      </p>

      {etat?.ok && !codeMasque && (
        <div className="mb-3 rounded-xl border-2 border-brand bg-brand/5 p-3">
          <p className="text-sm">
            Code provisoire de <strong>{etat.prenom}</strong> ({etat.poste}, du {dateFr(etat.debut)} au {dateFr(etat.fin)} inclus) :
          </p>
          <p className="display my-1 text-center text-4xl font-bold tracking-[0.3em]">{etat.pin}</p>
          <p className="text-xs text-muted">
            Notez-le ou envoyez-le maintenant : il ne sera plus affiché. {etat.prenom} se connecte sur le téléphone du poste (ou sur son téléphone après l&apos;avoir enrôlé avec le QR code ci-dessous).
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <a className="btn-brand" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
              WhatsApp
            </a>
            <button
              type="button"
              className="btn-ghost"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message);
                  setCopie(true);
                  setTimeout(() => setCopie(false), 2000);
                } catch {
                  setCopie(false);
                }
              }}
            >
              {copie ? "Copié ✓" : "Copier"}
            </button>
          </div>
          <button type="button" className="mt-2 w-full text-xs text-muted underline" onClick={() => setCodeMasque(true)}>
            C&apos;est noté, masquer le code
          </button>
        </div>
      )}

      {remplacements.length > 0 && (
        <ul className="divide-rows mb-3 text-sm">
          {remplacements.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="font-semibold">{r.prenom}</span> remplace <span className="font-semibold">{r.posteNom}</span>
                <span className="block text-xs text-muted">
                  {LIBELLE_ROLE[r.role]} · du {dateFr(r.debut)} au {dateFr(r.fin)} inclus{r.motif ? ` · ${r.motif}` : ""}
                </span>
                <Badge teinte={r.enCours ? "vert" : "neutre"} className="mt-1">
                  {r.enCours ? "en cours" : "à venir"}
                </Badge>
              </span>
              {r.peutArreter && (
                <BoutonAction
                  className="btn-ghost btn-sm text-red-700"
                  action={() => actionArreterRemplacement(r.id)}
                  confirmer={`Arrêter le remplacement de ${r.prenom} ? Le code ne fonctionnera plus et sa session sera fermée.`}
                >
                  Arrêter
                </BoutonAction>
              )}
            </li>
          ))}
        </ul>
      )}

      {peutCreer && postes.length > 0 ? (
        <form
          key={formulaire}
          action={soumettre}
          noValidate
          onSubmit={verification.verifier}
          className={`flex flex-col gap-3 ${verification.essaye ? "formulaire-essaye" : ""}`}
        >
          <Champ label="Poste remplacé">
            <select name="posteId" className="input" required defaultValue="">
              <option value="" disabled>
                Choisir le poste…
              </option>
              {postes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom} ({LIBELLE_ROLE[p.role]})
                </option>
              ))}
            </select>
          </Champ>
          <Champ label="Prénom du remplaçant">
            <input name="prenom" className="input" autoComplete="off" required maxLength={30} />
          </Champ>
          <div className="grid grid-cols-2 gap-2">
            <Champ label="Du">
              <input type="date" name="debut" className="input" min={aujourdHui} defaultValue={aujourdHui} required />
            </Champ>
            <Champ label="Au (inclus)">
              <input type="date" name="fin" className="input" min={aujourdHui} defaultValue={finParDefaut} required />
            </Champ>
          </div>
          <Champ label="Motif (facultatif)">
            <input name="motif" className="input" placeholder="Congé, maladie…" maxLength={80} />
          </Champ>
          {etat && !etat.ok && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100">
              {etat.erreur}
            </p>
          )}
          <button type="submit" className={`btn-brand w-full ${pending ? "pulse" : ""}`} disabled={pending}>
            {pending ? "…" : "Créer le remplacement et le code"}
          </button>
          <AlerteValidation alerte={verification.alerte} onFermer={verification.fermer} />
        </form>
      ) : (
        !peutCreer && <p className="text-xs text-muted">Un remplaçant ne peut pas organiser d&apos;autre remplacement.</p>
      )}
    </Carte>
  );
}
