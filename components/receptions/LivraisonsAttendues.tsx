"use client";

import Link from "next/link";
import { useState } from "react";
import { actionCreerReception, actionSignalerNonLivraison } from "@/app/actions/receptions";
import { BoutonAction } from "@/components/ui/BoutonAction";
import { Badge, Vide } from "@/components/ui/primitives";
import { dateCourte } from "@/lib/dates";

export interface LivraisonAttendueVue {
  commandeId: number;
  fournisseurId: number;
  fournisseur: string;
  dateLivraison: string;
  enRetard: boolean;
  statut: string;
  articles: string[];
  reception: { id: number; statut: "brouillon" | "validee" } | null;
  nonLivreeSignalee: boolean;
}

/**
 * Livraisons attendues dans la journée, fournisseur par fournisseur, avec les articles commandés
 * (sans les quantités : la réception se compte à l'aveugle). Une livraison qui ne vient pas se signale
 * d'un geste : alerte immédiate à la responsable achats et aux propriétaires.
 */
export function LivraisonsAttendues({ livraisons, peutEcrire }: { livraisons: LivraisonAttendueVue[]; peutEcrire: boolean }) {
  if (livraisons.length === 0) return <Vide>Aucune commande n&apos;est attendue aujourd&apos;hui.</Vide>;
  return (
    <ul className="flex flex-col gap-2">
      {livraisons.map((l) => (
        <Livraison key={l.commandeId} l={l} peutEcrire={peutEcrire} />
      ))}
    </ul>
  );
}

function Livraison({ l, peutEcrire }: { l: LivraisonAttendueVue; peutEcrire: boolean }) {
  const [nonVenue, setNonVenue] = useState(false);
  const [motif, setMotif] = useState("");
  const recue = l.statut === "recue" || l.reception?.statut === "validee";
  const partielle = l.statut === "recue_partiellement";
  return (
    <li className="rounded-xl border border-line p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{l.fournisseur}</p>
          <p className="text-xs text-muted">
            Commande n° {l.commandeId}
            {l.enRetard ? ` · attendue le ${dateCourte(l.dateLivraison)}, en retard` : ""}
          </p>
        </div>
        {l.nonLivreeSignalee ? (
          <Badge teinte="rouge">non venue, signalée</Badge>
        ) : recue && !partielle ? (
          <Badge teinte="vert">reçue</Badge>
        ) : partielle ? (
          <Badge teinte="orange">reçue en partie</Badge>
        ) : l.reception?.statut === "brouillon" ? (
          <Badge teinte="orange">réception en cours</Badge>
        ) : (
          <Badge teinte={l.enRetard ? "rouge" : "bleu"}>attendue</Badge>
        )}
      </div>
      {l.articles.length > 0 && <p className="mt-1 text-sm">{l.articles.join(" · ")}</p>}
      {peutEcrire && !l.nonLivreeSignalee && !(recue && !partielle) && (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex gap-2">
            {l.reception?.statut === "brouillon" ? (
              <Link href={`/receptions/${l.reception.id}`} className="btn-brand btn-sm flex-1">
                Reprendre la réception
              </Link>
            ) : (
              <div className="flex-1">
                <BoutonAction className="btn-brand btn-sm w-full" action={() => actionCreerReception(l.fournisseurId)}>
                  Réceptionner
                </BoutonAction>
              </div>
            )}
            {!l.reception && (
              <button type="button" className="btn-ghost btn-sm" onClick={() => setNonVenue((v) => !v)}>
                Non venue
              </button>
            )}
          </div>
          {nonVenue && (
            <div className="flex flex-col gap-2 rounded-xl border border-dashed border-red-300 p-2">
              <p className="text-xs">
                La responsable achats et les propriétaires sont alertés tout de suite ; les articles manquants reviennent dans les propositions de commande. Un article manquant dans une livraison reçue se signale, lui, dans la réception.
              </p>
              <input className="input" placeholder="Motif (facultatif) : fournisseur injoignable, rupture…" value={motif} onChange={(e) => setMotif(e.target.value)} />
              <BoutonAction className="btn-danger btn-sm w-full" confirmer="Confirmer : cette livraison n'est pas venue ?" action={() => actionSignalerNonLivraison(l.commandeId, motif)}>
                Signaler la livraison non venue
              </BoutonAction>
            </div>
          )}
        </div>
      )}
      {l.reception && (
        <Link href={`/receptions/${l.reception.id}`} className="lien mt-1 block text-xs text-brand">
          Voir la réception n° {l.reception.id}
        </Link>
      )}
    </li>
  );
}
