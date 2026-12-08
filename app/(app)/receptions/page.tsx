import Link from "next/link";
import { LivraisonsAttendues } from "@/components/receptions/LivraisonsAttendues";
import { Badge, Carte, EnTete, Ligne, Vide } from "@/components/ui/primitives";
import { aLeDroit } from "@/lib/auth/droits";
import { exigerDroit } from "@/lib/auth/session";
import { dateCourte, dateLongue, instantCourt, journeeExploitation } from "@/lib/dates";
import { historiqueReceptions, livraisonsAttendues, receptionsDuJour } from "@/lib/services/receptions";

export default async function PageReceptions() {
  const s = await exigerDroit("receptions:lire");
  const peutEcrire = aLeDroit(s.poste.role, "receptions:ecrire");
  const journee = journeeExploitation();
  const [duJour, historique, attendues] = await Promise.all([receptionsDuJour(journee), historiqueReceptions(60), livraisonsAttendues(journee)]);
  const anciennes = historique.filter((h) => h.r.date !== journee);
  // Historique classé par fournisseur.
  const parFournisseur = new Map<string, typeof anciennes>();
  for (const h of anciennes) parFournisseur.set(h.fournisseur, [...(parFournisseur.get(h.fournisseur) ?? []), h]);
  return (
    <>
      <EnTete
        titre="Réceptions"
        sousTitre={`${dateLongue(journee)} · une réception par livraison`}
        action={peutEcrire ? <Link href="/receptions/nouvelle" className="btn-brand btn-sm">Nouvelle réception</Link> : undefined}
      />
      <div className="flex flex-col gap-4">
        <Carte titre="Livraisons attendues aujourd'hui">
          <LivraisonsAttendues livraisons={attendues} peutEcrire={peutEcrire} />
        </Carte>
        <Carte titre="Réceptions saisies aujourd'hui">
          {duJour.length === 0 ? (
            <Vide>Aucune réception saisie aujourd&apos;hui.</Vide>
          ) : (
            <ul className="divide-rows">
              {duJour.map((h) => (
                <li key={h.r.id}>
                  <Ligne
                    href={`/receptions/${h.r.id}`}
                    gauche={
                      <>
                        <span className="font-medium">{h.fournisseur}</span>
                        <span className="block text-xs text-muted">
                          {h.prenom ?? "—"} · {instantCourt(h.r.creeLe)}
                          {h.r.parSuppleant ? " · par suppléant" : ""}
                          {h.r.achatDirect ? " · achat direct" : ""}
                          {h.r.rectifieId ? ` · rectifie n° ${h.r.rectifieId}` : ""}
                        </span>
                      </>
                    }
                    droite={<Badge teinte={h.r.statut === "validee" ? "vert" : "orange"}>{h.r.statut === "validee" ? "validée" : "en cours"}</Badge>}
                  />
                </li>
              ))}
            </ul>
          )}
        </Carte>
        {anciennes.length > 0 && (
          <Carte titre="Historique par fournisseur">
            <div className="flex flex-col gap-3">
              {[...parFournisseur.entries()]
                .sort(([a], [b]) => a.localeCompare(b, "fr"))
                .map(([fournisseur, liste]) => (
                  <details key={fournisseur} className="rounded-xl border border-line px-3 py-2">
                    <summary className="flex cursor-pointer items-center justify-between font-medium">
                      {fournisseur} <span className="text-xs font-normal text-muted">{liste.length} réception{liste.length > 1 ? "s" : ""}</span>
                    </summary>
                    <ul className="divide-rows mt-1">
                      {liste.map((h) => (
                        <li key={h.r.id}>
                          <Ligne href={`/receptions/${h.r.id}`} gauche={<span>{dateCourte(h.r.date)} <span className="text-xs text-muted">· {h.prenom ?? "—"}</span></span>} droite={<Badge teinte={h.r.statut === "validee" ? "vert" : "orange"}>{h.r.statut === "validee" ? "validée" : "en cours"}</Badge>} />
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
            </div>
          </Carte>
        )}
      </div>
    </>
  );
}
