"use client";

import { useState } from "react";
import { actionForcerQuantite } from "@/app/actions/preparations";
import { BoutonAction } from "@/components/ui/BoutonAction";
import { ChampNombre } from "@/components/ui/ChampNombre";
import { Badge } from "@/components/ui/primitives";
import { fmtNombre, fmtQuantite, uniteAccordee } from "@/lib/format";

export interface LigneFiche {
  articleId: number;
  nom: string;
  unite: string;
  estPiece: boolean;
  /** Besoin du service du jour. */
  aujourdHui: number;
  /** Avance pour l'ouverture du lendemain. */
  avance: number;
  avanceSupprimee: boolean;
  /** À avoir dans la journée : service du jour + avance. */
  total: number;
  /** Reste constaté au comptage du matin ; null : pas encore compté. */
  resteCompte: number | null;
  aPreparerCalcule: number;
  aPreparer: number;
  forcee: number | null;
  motifForcage: string | null;
  batchs: number | null;
  rendementBatch: number | null;
  uniteBatch: string | null;
  /** Poids de la quantité à préparer (boulettes, boules de pâte). */
  poids: { valeur: number; unite: string } | null;
  detail: { nom: string; unites: number }[];
  ingredients: { nom: string; quantite: number; unite: string }[];
}

const EPS = 1e-6;

function q(l: LigneFiche, v: number): string {
  return fmtQuantite(v, l.estPiece);
}

/** Valeur telle qu'affichée (arrondie comme fmtQuantite), pour accorder l'unité au nombre lu. */
function arrondi(l: LigneFiche, v: number): number {
  return l.estPiece ? Math.ceil(v - 1e-9) : Math.ceil(v * 10 - 1e-9) / 10;
}

function reste(l: LigneFiche): string | null {
  if (l.resteCompte === null) return null;
  return l.estPiece ? fmtNombre(l.resteCompte, 0) : fmtNombre(l.resteCompte, 2);
}

/**
 * Fiche des préparations : pour chaque préparation, à avoir dans la journée − reste compté au
 * comptage du matin = à préparer (en rouge). Le détail (service, avance, ventes, ingrédients,
 * forçage) s'ouvre en touchant la carte.
 */
export function FichePreparations({ lignes, date, peutForcer }: { lignes: LigneFiche[]; date: string; peutForcer: boolean }) {
  const [ouverte, setOuverte] = useState<number | null>(null);
  const [voirSansBesoin, setVoirSansBesoin] = useState(false);
  // Sans besoin du tout (produit pas encore à la carte, par exemple) : repliées en bas.
  const sansBesoin = lignes.filter((l) => l.total < EPS && l.forcee === null);
  const avecBesoin = lignes.filter((l) => !sansBesoin.includes(l));
  const aFaire = avecBesoin.filter((l) => l.aPreparer > EPS || l.forcee !== null);
  const couvertes = avecBesoin.filter((l) => !aFaire.includes(l));
  const basculer = (id: number) => setOuverte(ouverte === id ? null : id);

  return (
    <div className="flex flex-col gap-2">
      {aFaire.length === 0 && <p className="card p-3 text-center text-sm text-muted">Rien à préparer : le reste compté couvre la journée.</p>}
      <ul className="flex flex-col gap-2">
        {aFaire.map((l) => (
          <li key={l.articleId} className={`card p-3 ${l.forcee !== null ? "border-amber-400" : ""}`}>
            <button type="button" className="w-full text-left" onClick={() => basculer(l.articleId)} aria-expanded={ouverte === l.articleId}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-semibold leading-snug">{l.nom}</span>
                <span className="shrink-0 text-xs text-muted">
                  en {uniteAccordee(l.unite, 2)} {ouverte === l.articleId ? "▴" : "▾"}
                </span>
              </span>
              <span className="mt-2 grid grid-cols-[1fr_auto_1fr_auto_1fr] items-end gap-1 text-center">
                <span>
                  <span className="block text-[11px] text-muted">À avoir</span>
                  <span className="block text-xl font-semibold tabular-nums">{q(l, l.total)}</span>
                </span>
                <span className="pb-0.5 text-lg text-muted">−</span>
                <span>
                  <span className="block text-[11px] text-muted">Reste compté</span>
                  <span className="block text-xl tabular-nums text-muted">{reste(l) ?? "?"}</span>
                </span>
                <span className="pb-0.5 text-lg text-muted">=</span>
                <span>
                  <span className="block text-[11px] font-semibold text-brand">À préparer</span>
                  <span className="display block text-3xl font-bold leading-none tabular-nums text-brand">{q(l, l.aPreparer)}</span>
                </span>
              </span>
              {(l.batchs !== null || l.poids) && (
                <span className="mt-1 block text-right text-xs text-muted">
                  {l.poids && `≈ ${fmtNombre(l.poids.valeur, 1)} ${l.poids.unite}`}
                  {l.poids && l.batchs !== null && " · "}
                  {l.batchs !== null && `${l.batchs} batch${l.batchs > 1 ? "s" : ""} de ${fmtNombre(l.rendementBatch, 2)} ${l.uniteBatch ?? uniteAccordee(l.unite, 2)}`}
                </span>
              )}
            </button>
            {l.forcee !== null && (
              <p className="mt-2 text-xs text-amber-700">
                <Badge teinte="orange">Forcée</Badge> {l.motifForcage} — calcul : {q(l, l.aPreparerCalcule)}
              </p>
            )}
            {ouverte === l.articleId && <Detail l={l} date={date} peutForcer={peutForcer} />}
          </li>
        ))}
      </ul>

      {couvertes.length > 0 && (
        <section className="card p-3">
          <h2 className="mb-1 text-sm font-semibold">Rien à préparer : le reste compté suffit</h2>
          <ul className="divide-rows text-sm">
            {couvertes.map((l) => (
              <li key={l.articleId} className="py-1.5">
                <button type="button" className="flex w-full items-baseline justify-between gap-2 text-left" onClick={() => basculer(l.articleId)} aria-expanded={ouverte === l.articleId}>
                  <span className="min-w-0">{l.nom}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">
                    reste {reste(l)} pour {q(l, l.total)} {uniteAccordee(l.unite, arrondi(l, l.total))}
                  </span>
                </button>
                {ouverte === l.articleId && <Detail l={l} date={date} peutForcer={peutForcer} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {sansBesoin.length > 0 &&
        (voirSansBesoin ? (
          <section className="card p-3">
            <h2 className="mb-1 text-sm font-semibold text-muted">Sans besoin aujourd&apos;hui</h2>
            <ul className="divide-rows text-sm text-muted">
              {sansBesoin.map((l) => (
                <li key={l.articleId} className="py-1.5">
                  <button type="button" className="flex w-full justify-between gap-2 text-left" onClick={() => basculer(l.articleId)}>
                    <span>{l.nom}</span>
                    {reste(l) !== null && <span className="text-xs">reste {reste(l)} {uniteAccordee(l.unite, l.resteCompte ?? 0)}</span>}
                  </button>
                  {ouverte === l.articleId && <Detail l={l} date={date} peutForcer={peutForcer} />}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <button type="button" className="lien w-full justify-center text-sm text-muted" onClick={() => setVoirSansBesoin(true)}>
            {sansBesoin.length} préparation{sansBesoin.length > 1 ? "s" : ""} sans besoin aujourd&apos;hui — afficher
          </button>
        ))}
    </div>
  );
}

function Detail({ l, date, peutForcer }: { l: LigneFiche; date: string; peutForcer: boolean }) {
  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3 text-sm">
      <p className="text-xs text-muted">
        À avoir {q(l, l.total)} = service du jour {q(l, l.aujourdHui)} + avance pour demain{" "}
        {l.avanceSupprimee ? <span className="text-amber-700">0 (veille de fermeture)</span> : q(l, l.avance)}.{" "}
        {l.resteCompte === null ? "Reste pas encore compté (comptage du matin)." : `Reste ${reste(l)} compté au comptage du matin.`}
      </p>
      {l.detail.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted">Ventes prévues qui consomment cette préparation</p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            {l.detail.map((d) => (
              <li key={d.nom} className="flex justify-between">
                <span className="truncate">{d.nom}</span>
                <span className="tabular-nums text-muted">{fmtNombre(d.unites, 1)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {l.ingredients.length > 0 && l.aPreparer > EPS && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted">
            Ingrédients pour {q(l, l.aPreparer)} {uniteAccordee(l.unite, arrondi(l, l.aPreparer))}
          </p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            {l.ingredients.map((i) => (
              <li key={i.nom} className="flex justify-between">
                <span className="truncate">{i.nom}</span>
                <span className="tabular-nums text-muted">
                  {fmtNombre(i.quantite, 3)} {i.unite}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {peutForcer && <Forcage date={date} articleId={l.articleId} forcee={l.forcee} motif={l.motifForcage} unite={l.unite} />}
    </div>
  );
}

function Forcage({ date, articleId, forcee, motif, unite }: { date: string; articleId: number; forcee: number | null; motif: string | null; unite: string }) {
  const [quantite, setQuantite] = useState<number | null>(forcee);
  const [m, setM] = useState(motif ?? "");
  return (
    <div className="rounded-xl border border-dashed border-amber-400 p-2">
      <p className="mb-1 text-xs font-semibold uppercase text-amber-700">Forcer la quantité à préparer (manager)</p>
      <div className="flex items-center gap-2">
        <ChampNombre className="w-28" defaultValue={forcee} onValeur={(v) => setQuantite(v)} placeholder="quantité" />
        <span className="text-xs text-muted">{unite}</span>
        <input className="input flex-1" placeholder="Motif" value={m} onChange={(e) => setM(e.target.value)} />
      </div>
      <div className="mt-2 flex gap-2">
        <BoutonAction className="btn-brand btn-sm flex-1" action={() => actionForcerQuantite(date, articleId, quantite, m)} manquants={[...(quantite === null ? ["La quantité à préparer."] : []), ...(m.trim().length < 2 ? ["Le motif du changement (pour les propriétaires)."] : [])]}>
          Forcer
        </BoutonAction>
        {forcee !== null && (
          <BoutonAction className="btn-ghost btn-sm" action={() => actionForcerQuantite(date, articleId, null, "")}>
            Lever le forçage
          </BoutonAction>
        )}
      </div>
    </div>
  );
}
