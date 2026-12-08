import { GestionComptes } from "@/components/comptes/GestionComptes";
import { pinDefini } from "@/lib/auth/crypto";
import { EnTete } from "@/components/ui/primitives";
import { exigerDroit } from "@/lib/auth/session";
import { Remplacements } from "@/components/comptes/Remplacements";
import { ajouterJours, journeeExploitation } from "@/lib/dates";
import { codeEnrolement, listerAppareils, listerPersonnes, listerPostes } from "@/lib/services/comptes";
import { peutFaireRemplacer, remplacementsActifs } from "@/lib/services/remplacements";

export default async function PageComptes() {
  const s = await exigerDroit("comptes:employes");
  const estProprietaire = s.poste.role === "proprietaire";
  const [postes, code, appareils, remplacements] = await Promise.all([
    listerPostes(true),
    estProprietaire ? codeEnrolement() : Promise.resolve(""),
    estProprietaire ? listerAppareils() : Promise.resolve([]),
    remplacementsActifs(),
  ]);
  const aujourdHui = journeeExploitation();
  const vues = [];
  for (const p of postes) {
    const personnes = await listerPersonnes(p.id);
    vues.push({
      id: p.id,
      nom: p.nom,
      role: p.role,
      zone: p.zone,
      actif: p.actif,
      posteSuperieurId: p.posteSuperieurId,
      voitPreparations: p.voitPreparations,
      planNettoyage: p.planNettoyage,
      pinDefini: pinDefini(p.pinHash),
      personnes: personnes.filter((x) => !x.fusionneeDans).map((x) => ({ id: x.id, prenom: x.prenom, archivee: x.archivee, derniereConnexion: x.derniereConnexion.toISOString() })),
    });
  }
  return (
    <>
      <EnTete titre="Comptes et postes" sousTitre="Un compte est attaché à un poste, pas à une personne : le prénom saisi à la connexion dit qui agit." />
      <div className="mb-4">
        <Remplacements
          postes={postes.filter((p) => p.actif && p.id !== s.poste.id && peutFaireRemplacer(s.poste.role, p.role)).map((p) => ({ id: p.id, nom: p.nom, role: p.role }))}
          remplacements={remplacements.map((r) => ({ ...r, peutArreter: !s.remplacement && peutFaireRemplacer(s.poste.role, r.role) }))}
          aujourdHui={aujourdHui}
          finParDefaut={ajouterJours(aujourdHui, 6)}
          peutCreer={!s.remplacement}
        />
      </div>
      <GestionComptes
        postes={vues}
        estProprietaire={estProprietaire}
        codeEnrolement={code}
        appareils={appareils.map((a) => ({ id: a.id, libelle: a.libelle, enroleLe: a.enroleLe.toISOString(), dernierVuLe: a.dernierVuLe.toISOString(), revoque: a.revoque }))}
        monPosteId={s.poste.id}
        estRemplacant={s.remplacement !== null}
      />
    </>
  );
}
