import Link from "next/link";
import { FichePreparations, type LigneFiche } from "@/components/preparations/FichePreparations";
import { Badge, EnTete, Message } from "@/components/ui/primitives";
import { aLeDroit } from "@/lib/auth/droits";
import { exigerDroit } from "@/lib/auth/session";
import { dateLongue, heureLocale, instantCourt, journeeExploitation } from "@/lib/dates";
import { fmtDH } from "@/lib/format";
import { chargerMoteur } from "@/lib/services/moteur";
import { saisiesFiche } from "@/lib/services/preparations";

export default async function PagePreparations({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const s = await exigerDroit("preparations:lire");
  if (s.poste.role === "employe" && !s.poste.voitPreparations) {
    return <Message type="info">Votre poste ne voit pas la fiche des préparations.</Message>;
  }
  const { date: dateParam } = await searchParams;
  const aujourdHui = journeeExploitation();
  const { moteur, articles, parametres } = await chargerMoteur();
  const cal = moteur.calendrier;
  // La fiche d'un jour est consultable dès la veille au soir.
  let date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : aujourdHui;
  if (!cal.estOuvert(date)) date = cal.prochainJourOuvert(date);
  const prochain = cal.prochainJourOuvert(date);
  const precedent = cal.jourOuvertPrecedent(date);
  // Reste de la veille : compté au comptage du matin (premier comptage validé de la journée).
  const { saisies, restes, motifs, comptage } = await saisiesFiche(date);
  const fiche = moteur.fichePreparations(date, saisies);
  const lignes: LigneFiche[] = fiche
    .map((f) => {
      const a = articles.get(f.articleId)!;
      return {
        articleId: f.articleId,
        nom: f.nom,
        unite: f.unite,
        estPiece: f.estPiece,
        aujourdHui: f.aujourdHui,
        avance: f.avance,
        avanceSupprimee: f.avanceSupprimee,
        total: f.total,
        resteCompte: restes.get(f.articleId) ?? null,
        aPreparerCalcule: f.aPreparerCalcule,
        aPreparer: f.aPreparer,
        forcee: f.forcee,
        motifForcage: motifs.get(f.articleId) ?? null,
        batchs: f.batchs,
        rendementBatch: f.rendementBatch,
        uniteBatch: a.uniteBatch ?? null,
        poids: a.poidsUnitaire && a.unitePoids ? { valeur: f.aPreparer * a.poidsUnitaire, unite: a.unitePoids } : null,
        detail: moteur.detailVentes(f.articleId, date).filter((d) => d.unites > 0).map((d) => ({ nom: d.nom, unites: d.unites })),
        ingredients: moteur.ingredients(f.articleId, f.aPreparer).map((i) => ({ nom: i.nom, quantite: i.quantite, unite: i.unite })),
      };
    })
    .sort((x, y) => x.nom.localeCompare(y.nom, "fr"));
  // Famille comptée le matin (frais et préparations maison) : lien direct vers son comptage.
  const familleMatin = fiche.length > 0 ? articles.get(fiche[0].articleId)?.familleId ?? null : null;
  const peutCompter = aLeDroit(s.poste.role, "comptage_cuisine:ecrire");
  const jour = moteur.jour(date);
  const veille = cal.estVeilleFermeture(date);
  return (
    <>
      <EnTete
        titre="Préparations"
        sousTitre={
          <>
            {dateLongue(date)} · CA prévu {fmtDH(jour.ca)} ({jour.type === "weekend" ? "week-end" : "semaine"}) · marge {Math.round(moteur.margeGenerale * 100)} %
            {veille && <> · <Badge teinte="orange">veille de fermeture</Badge></>}
          </>
        }
        action={
          <div className="flex gap-1">
            <Link href={`/preparations?date=${precedent}`} className="btn-ghost btn-sm" aria-label="Jour précédent">‹</Link>
            {date !== aujourdHui && <Link href="/preparations" className="btn-ghost btn-sm">Auj.</Link>}
            <Link href={`/preparations?date=${prochain}`} className="btn-ghost btn-sm" aria-label="Jour suivant">›</Link>
          </div>
        }
      />
      <p className="mb-2 text-xs text-muted">À préparer = à avoir dans la journée (service et avance pour demain) − reste compté au comptage du matin.</p>
      <div className="mb-3">
        {date > aujourdHui ? (
          <Message type="info">Fiche de demain, consultable dès la veille au soir : le reste sera déduit après le comptage du matin.</Message>
        ) : comptage ? (
          <p className="text-xs text-muted">
            Restes comptés {comptage.valideLe ? `le ${instantCourt(comptage.valideLe)}` : ""}
            {comptage.prenom ? ` par ${comptage.prenom}` : ""}.
          </p>
        ) : date === aujourdHui ? (
          <Message type="attention">
            <span className="block">Comptage du matin pas encore validé : le reste de la veille n&apos;est pas déduit.</span>
            {peutCompter && familleMatin !== null && (
              <Link href={`/comptages/famille/${familleMatin}`} className="btn-brand btn-sm mt-2 w-full">
                Faire le comptage du matin
              </Link>
            )}
          </Message>
        ) : (
          <Message type="info">Aucun comptage du matin validé ce jour-là : rien n&apos;a été déduit.</Message>
        )}
      </div>
      {date === aujourdHui && heureLocale() >= "18:00" && (
        <Link href={`/preparations?date=${prochain}`} className="btn-ghost mb-3 w-full">
          Voir la fiche de {dateLongue(prochain)}
        </Link>
      )}
      <FichePreparations lignes={lignes} date={date} peutForcer={aLeDroit(s.poste.role, "preparations:forcer")} />
      <p className="mt-4 text-xs text-muted">
        Pièces arrondies à l&apos;entier supérieur, poids et volumes à une décimale vers le haut ; les calculs intermédiaires ne sont jamais arrondis. Paramètres : {parametres.nom_restaurant ?? "Easy Burger"}.
      </p>
    </>
  );
}
