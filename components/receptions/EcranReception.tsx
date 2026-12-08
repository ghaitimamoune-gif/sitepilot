"use client";

import { useState } from "react";
import {
  actionAjouterArticleReception,
  actionControles,
  actionLigneDetail,
  actionRectifier,
  actionRetirerLigneReception,
  actionSaisirLigneReception,
  actionValiderReception,
} from "@/app/actions/receptions";
import { BoutonAction } from "@/components/ui/BoutonAction";
import { ChampNombre } from "@/components/ui/ChampNombre";
import { Formulaire } from "@/components/ui/Formulaire";
import { Photos, type PhotoVue } from "@/components/ui/Photos";
import { SaisieLigne } from "@/components/ui/SaisieLigne";
import { Badge, Champ, Message, type Teinte } from "@/components/ui/primitives";
import { fmtDH, fmtNombre, uniteAccordee } from "@/lib/format";
import type { ReceptionVue } from "@/lib/services/receptions";

/** « 50 tranches », « 1 tranche » : unités de comptage en toutes lettres (kg, L restent tels quels). */
const TEINTE_ETAT: Record<string, Teinte> = { conforme: "vert", ecart: "orange", non_livre: "rouge", en_plus: "bleu" };
const LIBELLE_ETAT: Record<string, string> = { conforme: "Conforme", ecart: "Écart", non_livre: "Non livré", en_plus: "En plus" };

type LigneVue = ReceptionVue["lignes"][number];

/** Quantité affichée dans l'unité du BL (seau, pack, kg pour le cheddar), avec l'équivalent en unités de comptage. */
function quantiteBL(l: LigneVue, q: number): string {
  if (l.facteur === 1) return `${fmtNombre(q, 2)} ${l.unite}`;
  return `${fmtNombre(q / l.facteur, 3)} ${l.uniteSaisie} (${fmtNombre(q, 2)} ${uniteAccordee(l.unite, q)})`;
}

/** « 1 seau de 3,6 L = 3,4 kg », ou « 1 bidon = 20 L » quand l'unité du BL est plus petite. */
function equivalence(l: LigneVue): string {
  if (l.facteur === 1) return "";
  if (l.facteur >= 1) return ` (1 ${l.uniteSaisie} = ${fmtNombre(l.facteur, 2)} ${uniteAccordee(l.unite, l.facteur)})`;
  const inverse = 1 / l.facteur;
  return ` (1 ${l.unite} = ${fmtNombre(inverse, 2)} ${uniteAccordee(l.uniteSaisie, inverse)})`;
}

/** Décimales permises pour une unité de poids ou de volume, ou un article qui ne se compte pas à la pièce. */
function saisieDecimale(l: LigneVue): boolean {
  return /^(kg|g|l|cl|ml)$/i.test(l.uniteSaisie.trim()) || (l.facteur === 1 && !l.estPiece);
}

/** Écart du prix du BL à la matrice, en part (0,06 = +6 %), ou null sans référence. */
function ecartPrix(prixComptage: number | null, l: LigneVue): number | null {
  if (prixComptage === null || !l.reference || l.reference.prix <= 0) return null;
  return (prixComptage - l.reference.prix) / l.reference.prix;
}

function LigneMatrice({ l, prixComptage, seuil }: { l: LigneVue; prixComptage: number | null; seuil: number }) {
  if (!l.reference) return <span className="text-muted">Pas encore de prix dans la matrice pour cet article.</span>;
  const ecart = ecartPrix(prixComptage, l);
  const eleve = ecart !== null && ecart > seuil;
  return (
    <span className={eleve ? "font-semibold text-red-700" : "text-muted"}>
      Matrice : {fmtDH(l.reference.prix * l.facteur, 2)} HT/{l.uniteSaisie}
      {l.reference.memeFournisseur ? "" : ` (meilleur prix : ${l.reference.fournisseur})`}
      {ecart !== null && ` · BL ${ecart >= 0 ? "+" : ""}${(ecart * 100).toFixed(1)} %`}
      {eleve && " · prix élevé, signalé à la validation"}
    </span>
  );
}

export function EcranReception({ vue, photos, catalogue, peutEcrire }: { vue: ReceptionVue; photos: PhotoVue[]; catalogue: { id: number; nom: string; unite: string }[]; peutEcrire: boolean }) {
  const { reception, fournisseur, lignes, articlesFournisseur } = vue;
  const brouillon = reception.statut === "brouillon" && peutEcrire;
  const [recherche, setRecherche] = useState("");
  const [detail, setDetail] = useState<number | null>(null);
  const [motifRectif, setMotifRectif] = useState("");
  const [rectifier, setRectifier] = useState(false);
  // Quantités enregistrées (unités de comptage), tenues à jour à chaque saisie sans recharger la page.
  const [recues, setRecues] = useState<Map<number, number>>(() => new Map(lignes.map((l) => [l.articleId, l.qteRecue])));
  const presents = new Set(lignes.map((l) => l.articleId));
  const proposes = articlesFournisseur.filter((a) => !presents.has(a.id));
  const resultats = recherche.trim().length >= 2 ? catalogue.filter((a) => !presents.has(a.id) && a.nom.toLowerCase().includes(recherche.toLowerCase())).slice(0, 8) : [];
  const recue = (l: LigneVue) => recues.get(l.articleId) ?? l.qteRecue;
  const sansQuantite = lignes.filter((l) => !(recue(l) > 0 || l.qteRefusee > 0));
  // Ce qu'il reste à faire avant de valider, affiché si l'on appuie trop tôt sur « Valider la réception ».
  const manquants = [
    ...(photos.length === 0 ? ["La photo du bon de livraison (BL) : touchez « Photographier le BL » en haut de la page."] : []),
    ...(lignes.length === 0 ? ["Au moins un article reçu : touchez un article dans « Articles que ce fournisseur livre »."] : []),
    ...(sansQuantite.length > 0
      ? [`La quantité reçue de : ${sansQuantite.map((l) => l.nom).join(", ")}. Si un article n'est pas venu, retirez sa ligne.`]
      : []),
    ...(!reception.decision ? ["La décision à l'arrivée (accepté, avec réserve ou refusé), puis appuyez sur « Enregistrer les contrôles »."] : []),
  ];
  const pret = manquants.length === 0;
  const prixEleves = lignes.filter((l) => {
    const e = ecartPrix(l.prixHt, l);
    return e !== null && e > vue.seuilPrix;
  });

  if (!brouillon) {
    const anomalies = lignes.filter((l) => l.etat && l.etat !== "conforme");
    return (
      <div className="flex flex-col gap-3">
        {reception.statut === "validee" ? (
          <Message type={anomalies.length > 0 ? "attention" : "succes"}>
            Réception validée{anomalies.length > 0 ? ` avec ${anomalies.length} anomalie(s), signalée(s) aux propriétaires et à la responsable achats.` : ", conforme à la commande."}
            {reception.rectifieId ? ` Rectifie la réception n° ${reception.rectifieId}.` : ""}
          </Message>
        ) : (
          <Message type="info">Réception en cours de saisie par la manager.</Message>
        )}
        <ul className="card divide-rows p-0 px-3">
          {lignes.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="font-medium">{l.nom}</span>
                <span className="block text-xs text-muted">
                  {l.qteCommandee !== null ? `commandé ${quantiteBL(l, l.qteCommandee)}` : "hors commande"}
                  {l.facteur !== 1 ? ` · ${fmtNombre(l.qteRecue, 2)} ${uniteAccordee(l.unite, l.qteRecue)}` : ""}
                  {l.qteRefusee > 0 ? ` · refusé ${quantiteBL(l, l.qteRefusee)} (${l.motifRefus ?? ""})` : ""}
                  {l.prixHt !== null ? ` · ${fmtDH(l.prixHt * l.facteur, 2)} HT/${l.uniteSaisie}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="display block text-lg font-bold tabular-nums">
                  {l.facteur === 1 ? (
                    <>
                      {fmtNombre(l.qteRecue, 2)} <span className="text-xs font-normal text-muted">{l.unite}</span>
                    </>
                  ) : (
                    <>
                      {fmtNombre(l.qteRecue / l.facteur, 3)} <span className="text-xs font-normal text-muted">{l.uniteSaisie}</span>
                    </>
                  )}
                </span>
                {l.etat && <Badge teinte={TEINTE_ETAT[l.etat]}>{LIBELLE_ETAT[l.etat]}</Badge>}
              </span>
            </li>
          ))}
        </ul>
        <div className="card text-sm">
          <p>
            Décision : <strong>{reception.decision === "accepte" ? "Accepté" : reception.decision === "accepte_reserve" ? "Accepté avec réserve" : reception.decision === "refuse" ? "Refusé" : "—"}</strong>
            {reception.reserve ? ` — ${reception.reserve}` : ""}
          </p>
          <p className="text-muted">
            Température {reception.temperature !== null ? `${fmtNombre(Number(reception.temperature), 1)} °C` : "—"} · DLC {reception.dlcOk ? "ok" : "—"} · emballages {reception.emballagesOk ? "ok" : "—"} · aspect {reception.aspectOk ? "ok" : "—"}
            {reception.achatDirect && reception.montantPaye !== null ? ` · payé ${fmtDH(Number(reception.montantPaye))}` : ""}
          </p>
        </div>
        <div className="card">
          <p className="label">Bon de livraison (BL)</p>
          <Photos objetType="reception" objetId={reception.id} initiales={photos} lectureSeule />
        </div>
        {peutEcrire && reception.statut === "validee" && !rectifier && (
          <button type="button" className="btn-ghost w-full" onClick={() => setRectifier(true)}>
            Réception rectificative…
          </button>
        )}
        {rectifier && (
          <div className="card flex flex-col gap-2">
            <p className="text-sm">Une réception validée ne se modifie plus. La rectificative annule celle-ci et la remplace, avec un motif visible des propriétaires.</p>
            <input className="input" placeholder="Motif de la rectification" value={motifRectif} onChange={(e) => setMotifRectif(e.target.value)} />
            <BoutonAction
              className="btn-brand w-full"
              action={() => actionRectifier(reception.id, motifRectif)}
              manquants={motifRectif.trim().length < 3 ? ["Le motif de la rectification (3 caractères au minimum)."] : []}
            >
              Créer la rectificative
            </BoutonAction>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="card">
        <h2 className="mb-1 text-base">1. Photo du bon de livraison (BL)</h2>
        <p className="mb-2 text-sm text-muted">
          Photographiez le <strong>bon de livraison ou la facture</strong>, posé à plat, lisible en entier : une photo par page. Pas la marchandise : le BL sert de preuve et au contrôle des prix.
        </p>
        <Photos objetType="reception" objetId={reception.id} initiales={photos} minimum={1} maximum={6} libelle="Photographier le BL" />
      </section>

      <section className="card">
        <h2 className="mb-1 text-base">2. Articles reçus</h2>
        <p className="mb-2 text-sm text-muted">
          Comptez à l&apos;aveugle : les quantités commandées s&apos;afficheront après la validation. Saisissez les quantités dans l&apos;unité du BL et, si le BL porte des prix, le prix HT de chaque ligne : il est contrôlé contre la matrice des prix d&apos;achat.
        </p>
        <ul className="divide-rows">
          {lignes.map((l) => {
            const ecart = ecartPrix(l.prixHt, l);
            const eleve = ecart !== null && ecart > vue.seuilPrix;
            return (
              <li key={l.id} className="py-2">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-snug">{l.nom}</p>
                    <p className="text-xs text-muted">
                      en {l.uniteSaisie}
                      {equivalence(l)}
                      {l.qteRefusee > 0 ? ` · ${quantiteBL(l, l.qteRefusee)} refusés` : ""}
                      {l.prixHt !== null ? ` · ${fmtDH(l.prixHt * l.facteur, 2)} HT/${l.uniteSaisie}` : ""}
                    </p>
                    {eleve && <Badge teinte="rouge">prix élevé +{((ecart ?? 0) * 100).toFixed(1)} %</Badge>}
                  </div>
                  <SaisieLigne
                    cle={`rec-${reception.id}-${l.articleId}`}
                    valeurInitiale={l.qteRecue > 0 ? l.qteRecue / l.facteur : null}
                    enregistrer={(v) => actionSaisirLigneReception(reception.id, l.articleId, v)}
                    onEnregistre={(v) => setRecues((m) => new Map(m).set(l.articleId, (v ?? 0) * l.facteur))}
                    className="w-32"
                    placeholder="0"
                    unite={l.uniteSaisie}
                    decimales={saisieDecimale(l)}
                  />
                </div>
                <div className="mt-1 flex gap-3 text-xs">
                  <button type="button" className="font-medium text-brand" onClick={() => setDetail(detail === l.id ? null : l.id)}>
                    Prix du BL / refus
                  </button>
                  <BoutonAction className="font-medium text-red-700" action={() => actionRetirerLigneReception(reception.id, l.articleId)}>
                    Retirer
                  </BoutonAction>
                </div>
                {detail === l.id && <DetailLigne receptionId={reception.id} ligne={l} seuil={vue.seuilPrix} onFerme={() => setDetail(null)} />}
              </li>
            );
          })}
          {lignes.length === 0 && <li className="py-3 text-center text-sm text-muted">Ajoutez les articles du BL un par un.</li>}
        </ul>
        {proposes.length > 0 && (
          <div className="mt-3">
            <p className="label">{proposes.some((a) => a.commande) ? "Articles commandés, puis ceux que ce fournisseur livre" : "Articles que ce fournisseur livre"}</p>
            <div className="flex flex-wrap gap-2">
              {proposes.map((a) => (
                <BoutonAction key={a.id} className={a.commande ? "btn-brand btn-sm" : "btn-ghost btn-sm"} action={() => actionAjouterArticleReception(reception.id, a.id)}>
                  + {a.nom}
                </BoutonAction>
              ))}
            </div>
          </div>
        )}
        <div className="mt-3">
          <input className="input" placeholder="Rechercher dans tout le catalogue" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
          {resultats.length > 0 && (
            <ul className="mt-2 divide-rows rounded-xl border border-line">
              {resultats.map((a) => (
                <li key={a.id} className="flex items-center justify-between px-3 py-1.5">
                  <span>
                    {a.nom} <span className="text-xs text-muted">({a.unite})</span>
                  </span>
                  <BoutonAction className="btn-ghost btn-sm" action={() => actionAjouterArticleReception(reception.id, a.id)} apres={() => setRecherche("")}>
                    Ajouter
                  </BoutonAction>
                </li>
              ))}
            </ul>
          )}
          <a href={`/fournisseurs/nouveau?retour=/receptions/${reception.id}`} className="lien mt-2 text-sm font-medium text-brand">
            Nouvel article ou nouveau fournisseur…
          </a>
        </div>
        {prixEleves.length > 0 && (
          <Message type="attention">
            {prixEleves.length} prix au-dessus de la matrice : {prixEleves.map((l) => l.nom).join(", ")}. Vérifiez le BL ; à la validation, l&apos;alerte part à vous, à la responsable achats et aux propriétaires.
          </Message>
        )}
      </section>

      <section className="card">
        <h2 className="mb-2 text-base">3. Contrôles à l&apos;arrivée</h2>
        <Formulaire action={actionControles} bouton="Enregistrer les contrôles" boutonClasse="btn-ghost w-full">
          <input type="hidden" name="receptionId" value={reception.id} />
          <Champ label="Température des produits frais (°C)">
            <ChampNombre name="temperature" defaultValue={reception.temperature === null ? null : Number(reception.temperature)} />
          </Champ>
          <label className="flex min-h-tap items-center gap-3"><input type="checkbox" name="dlcOk" className="h-6 w-6 accent-brand" defaultChecked={reception.dlcOk ?? false} /><span>DLC contrôlées : refus de tout produit à moins de 3 jours</span></label>
          <label className="flex min-h-tap items-center gap-3"><input type="checkbox" name="emballagesOk" className="h-6 w-6 accent-brand" defaultChecked={reception.emballagesOk ?? false} /><span>Emballages intacts et propres</span></label>
          <label className="flex min-h-tap items-center gap-3"><input type="checkbox" name="aspectOk" className="h-6 w-6 accent-brand" defaultChecked={reception.aspectOk ?? false} /><span>Aspect, odeur et couleur conformes</span></label>
          <Champ label="Décision">
            <select name="decision" className="input" defaultValue={reception.decision ?? ""} required>
              <option value="">Choisir…</option>
              <option value="accepte">Accepté</option>
              <option value="accepte_reserve">Accepté avec réserve (notée sur le bon)</option>
              <option value="refuse">Refusé</option>
            </select>
          </Champ>
          <Champ label="Réserve ou remarque">
            <input name="reserve" className="input" defaultValue={reception.reserve ?? ""} />
          </Champ>
          {reception.achatDirect && (
            <Champ label="Montant payé (DH)">
              <ChampNombre name="montantPaye" defaultValue={reception.montantPaye === null ? null : Number(reception.montantPaye)} />
            </Champ>
          )}
        </Formulaire>
      </section>

      <BoutonAction className="btn-brand w-full text-lg" action={() => actionValiderReception(reception.id)} manquants={manquants}>
        Valider la réception
      </BoutonAction>
      {!pret && (
        <p className="text-center text-xs text-muted">
          Pour valider : la photo du BL, au moins un article, toutes les quantités et la décision.
        </p>
      )}
      <p className="text-xs text-muted">{fournisseur.nom}{reception.parSuppleant ? " · réception par suppléant" : ""}</p>
    </div>
  );
}

function DetailLigne({ receptionId, ligne, seuil, onFerme }: { receptionId: number; ligne: LigneVue; seuil: number; onFerme: () => void }) {
  const [refusee, setRefusee] = useState<number | null>(ligne.qteRefusee > 0 ? ligne.qteRefusee / ligne.facteur : null);
  const [motif, setMotif] = useState(ligne.motifRefus ?? "");
  // Prix saisi par unité du BL (par kg pour le cheddar) ; la ligne le garde par unité de comptage.
  const [prix, setPrix] = useState<number | null>(ligne.prixHt === null ? null : Math.round(ligne.prixHt * ligne.facteur * 10000) / 10000);
  const [tva, setTva] = useState<number | null>(ligne.tvaPct);
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-xl border border-dashed border-line p-2 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label">Prix sur le BL, HT par {ligne.uniteSaisie}</span>
          <ChampNombre defaultValue={prix} onValeur={setPrix} />
        </label>
        <label className="block">
          <span className="label">TVA %</span>
          <ChampNombre defaultValue={tva} onValeur={setTva} />
        </label>
        <p className="col-span-2 text-xs">
          <LigneMatrice l={ligne} prixComptage={prix === null ? null : prix / ligne.facteur} seuil={seuil} />
        </p>
        <label className="block">
          <span className="label">Quantité refusée ({ligne.uniteSaisie})</span>
          <ChampNombre defaultValue={refusee} onValeur={setRefusee} />
        </label>
        <label className="block">
          <span className="label">Motif</span>
          <select className="input" value={motif} onChange={(e) => setMotif(e.target.value)}>
            <option value="">—</option>
            <option value="température">Température</option>
            <option value="aspect">Aspect</option>
            <option value="date">Date</option>
            <option value="casse">Casse</option>
          </select>
        </label>
      </div>
      <div className="flex gap-2">
        <BoutonAction className="btn-brand btn-sm flex-1" action={() => actionLigneDetail(receptionId, ligne.articleId, { qteRefusee: refusee ?? 0, motifRefus: motif || null, prixHt: prix, tvaPct: tva })} apres={onFerme}>
          Enregistrer
        </BoutonAction>
        <button type="button" className="btn-ghost btn-sm" onClick={onFerme}>
          Fermer
        </button>
      </div>
    </div>
  );
}
