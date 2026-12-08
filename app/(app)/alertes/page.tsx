import { ListeAlertes, type AlerteVue } from "@/components/ListeAlertes";
import { Carte, EnTete } from "@/components/ui/primitives";
import { aLeDroit } from "@/lib/auth/droits";
import { exigerDroit } from "@/lib/auth/session";
import { alertesOuvertes, alertesTraitees } from "@/lib/services/alertes";
import { serialiser } from "@/lib/vues";

export default async function PageAlertes() {
  const s = await exigerDroit("alertes:lire");
  const f = { role: s.poste.role, posteId: s.poste.id };
  const [ouvertes, traitees] = await Promise.all([alertesOuvertes(f), alertesTraitees(f, 30)]);
  return (
    <>
      <EnTete titre="Alertes" sousTitre={`${ouvertes.length} ouverte${ouvertes.length > 1 ? "s" : ""}, les critiques en tête`} />
      <div className="flex flex-col gap-4">
        <ListeAlertes alertes={serialiser(ouvertes) as unknown as AlerteVue[]} voitReceptions={aLeDroit(s.poste.role, "receptions:lire")} />
        {traitees.length > 0 && (
          <Carte titre="Historique récent">
            <ListeAlertes alertes={serialiser(traitees) as unknown as AlerteVue[]} peutTraiter={false} compact voitReceptions={aLeDroit(s.poste.role, "receptions:lire")} />
          </Carte>
        )}
      </div>
    </>
  );
}
