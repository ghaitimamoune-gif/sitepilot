import Link from "next/link";
import { FormulaireSortie } from "@/components/economat/FormulaireSortie";
import { Carte, EnTete, Message, Vide } from "@/components/ui/primitives";
import { aLeDroit } from "@/lib/auth/droits";
import { exigerDroit } from "@/lib/auth/session";
import { dateCourte, heureLocale, journeeExploitation } from "@/lib/dates";
import { fmtNombre, uniteAccordee } from "@/lib/format";
import { articlesASortir, DESTINATIONS, sortiesRecentes, totauxParArticle } from "@/lib/services/economat";

export default async function PageEconomat({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const s = await exigerDroit("economat:lire");
  const { ok } = await searchParams;
  const peutSortir = aLeDroit(s.poste.role, "economat:sortir");
  const [articles, sorties] = await Promise.all([articlesASortir(), sortiesRecentes(7)]);
  const aujourdHui = journeeExploitation();
  const duJour = sorties.filter((x) => x.date === aujourdHui);
  const totaux = totauxParArticle(sorties);
  return (
    <>
      <EnTete titre="Économat" sousTitre="La manager a les clés : elle sort les produits et note ce qu'elle sort." />
      <div className="flex flex-col gap-4">
        {ok && <Message type="succes">Sortie notée : le stock de l&apos;économat est à jour.</Message>}
        <Message type="info">
          Nourriture (épicerie, surgelés) : rien à noter, l&apos;appli la déduit des ventes. Ici : huile de friture, emballages, entretien, consommables, tenues et petit matériel.
        </Message>
        {peutSortir && (
          <Carte titre="Noter une sortie">
            {articles.length === 0 ? (
              <Vide>Aucun article d&apos;économat à sortir.</Vide>
            ) : (
              <FormulaireSortie key={sorties[0]?.id ?? 0} articles={articles} />
            )}
          </Carte>
        )}
        <Carte titre={`Sorties d'aujourd'hui (${duJour.length})`}>
          {duJour.length === 0 ? (
            <Vide>Aucune sortie notée aujourd&apos;hui.</Vide>
          ) : (
            <ul className="divide-rows text-sm">
              {duJour.map((x) => (
                <li key={x.id} className="flex items-baseline justify-between gap-2 py-1.5">
                  <span className="min-w-0">
                    <span className="font-medium">{x.article}</span>{" "}
                    <span className="text-muted">
                      · {DESTINATIONS[x.destination].toLowerCase()} · {heureLocale(x.creeLe)}
                      {x.prenom ? ` · ${x.prenom}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {fmtNombre(x.quantite, 1)} {uniteAccordee(x.unite, x.quantite)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Carte>
        {totaux.length > 0 && (
          <Carte titre="Sorti sur 7 jours, par destination">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="py-1 font-medium">Article</th>
                    {Object.values(DESTINATIONS).map((d) => (
                      <th key={d} className="py-1 text-right font-medium">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {totaux.map((t) => (
                    <tr key={t.article} className="border-t border-line">
                      <td className="py-1.5 pr-2">
                        {t.article} <span className="text-xs text-muted">({t.unite})</span>
                      </td>
                      {(Object.keys(DESTINATIONS) as (keyof typeof DESTINATIONS)[]).map((d) => (
                        <td key={d} className="py-1.5 text-right tabular-nums">
                          {t.parDestination[d] > 0 ? fmtNombre(t.parDestination[d], 1) : "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">Depuis le {dateCourte(sorties[sorties.length - 1]?.date ?? aujourdHui)}.</p>
          </Carte>
        )}
        <Carte titre="Comptage de l'économat">
          <p className="text-sm">
            Chaque mercredi à 15 h 45, à deux : la manager et la responsable achats (l&apos;une compte, l&apos;autre saisit). L&apos;écart du comptage montre ce qui est sorti sans être noté.
          </p>
          <Link href="/comptages" className="btn-ghost btn-sm mt-2 inline-flex">
            Ouvrir les comptages
          </Link>
        </Carte>
      </div>
    </>
  );
}
