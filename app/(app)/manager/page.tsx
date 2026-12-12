import Link from "next/link";
import { ListeAlertes, type AlerteVue } from "@/components/ListeAlertes";
import { LivraisonsAttendues } from "@/components/receptions/LivraisonsAttendues";
import { CarteSanitaires } from "@/components/salle/CarteSanitaires";
import { CarteTache } from "@/components/taches/CarteTache";
import { Badge, Carte, EnTete, Ligne, Vide } from "@/components/ui/primitives";
import { aLeDroit, peutNoterPassage } from "@/lib/auth/droits";
import { exigerDroit } from "@/lib/auth/session";
import { dateCourte, dateLongue, instantCourt, journeeExploitation } from "@/lib/dates";
import { fmtDH } from "@/lib/format";
import { alertesOuvertes } from "@/lib/services/alertes";
import { clotureDuJour } from "@/lib/services/cloture";
import { listerCommandes, peutValiderCommande } from "@/lib/services/commandes";
import { sortiesRecentes } from "@/lib/services/economat";
import { livraisonsAttendues, receptionsDuJour } from "@/lib/services/receptions";
import { remplacementsActifs } from "@/lib/services/remplacements";
import { etatSanitaires } from "@/lib/services/sanitaires";
import { genererTachesDuJour, partenaireDe, partenairesDesTaches, tachesDuPoste, tachesRemonteesPour } from "@/lib/services/taches";
import { serialiser } from "@/lib/vues";

export default async function PageManager() {
  const s = await exigerDroit("cloture:ecrire");
  const journee = journeeExploitation();
  await genererTachesDuJour(journee);
  const gereComptes = aLeDroit(s.poste.role, "comptes:employes");
  const [taches, receptions, remontees, alertes, cloture, attendues, remplacements, enAttente, sorties, sanitaires] = await Promise.all([
    tachesDuPoste(s.poste.id, journee),
    receptionsDuJour(journee),
    tachesRemonteesPour("manager", journee),
    alertesOuvertes({ role: s.poste.role, posteId: s.poste.id }),
    clotureDuJour(journee),
    livraisonsAttendues(journee),
    gereComptes ? remplacementsActifs() : Promise.resolve([]),
    listerCommandes(["en_attente_validation"]),
    aLeDroit(s.poste.role, "economat:lire") ? sortiesRecentes(1) : Promise.resolve([]),
    etatSanitaires(journee),
  ]);
  const restantes = taches.filter((t) => ["a_faire", "a_refaire", "en_retard", "bloquee"].includes(t.statut));
  const noms = await partenairesDesTaches(taches, s.poste.id);
  const aValider = enAttente.filter((c) => peutValiderCommande(s.poste.role, c.c));
  return (
    <>
      <EnTete titre="Exploitation" sousTitre={dateLongue(journee)} action={<Link href="/taches/nouvelle" className="btn-ghost btn-sm">+ Tâche</Link>} />
      <div className="flex flex-col gap-4">
        {alertes.length > 0 && (
          <Carte titre={`Alertes (${alertes.length})`} action={<Link href="/alertes" className="lien text-sm text-brand">Toutes</Link>}>
            <ListeAlertes alertes={serialiser(alertes.slice(0, 4)) as unknown as AlerteVue[]} compact />
          </Carte>
        )}
        {remontees.length > 0 && (
          <Carte titre="Remontées jusqu'à vous" className="border-red-300" action={<Link href="/equipe" className="lien text-sm text-brand">Équipe</Link>}>
            <div className="flex flex-col gap-2">
              {remontees.slice(0, 5).map((t) => (
                <CarteTache key={t.id} t={t} />
              ))}
            </div>
          </Carte>
        )}
        <CarteSanitaires etat={sanitaires} rendLe={new Date().toISOString()} peutNoter={peutNoterPassage(s.poste)} />
        <Carte titre={`Mes tâches (${restantes.length} restantes)`} action={<Link href="/taches" className="lien text-sm text-brand">Toutes</Link>}>
          {restantes.length === 0 ? (
            <Vide>Tout est fait.</Vide>
          ) : (
            <div className="flex flex-col gap-2">
              {restantes.slice(0, 4).map((t) => (
                <CarteTache key={t.id} t={t} avec={partenaireDe(t, s.poste.id, noms)} />
              ))}
            </div>
          )}
        </Carte>
        {aValider.length > 0 && (
          <Carte titre={`Commandes à valider (${aValider.length})`} className="border-sky-300" action={<Link href="/commandes" className="lien text-sm text-brand">Commandes</Link>}>
            <ul className="divide-rows">
              {aValider.map((c) => (
                <li key={c.c.id}>
                  <Ligne href={`/commandes/${c.c.id}`} gauche={<span className="font-medium">{c.fournisseur}</span>} droite={<span className="text-sm">{fmtDH(c.c.montantEstime)}</span>} />
                </li>
              ))}
            </ul>
          </Carte>
        )}
        {aLeDroit(s.poste.role, "economat:sortir") && (
          <Carte titre="Économat" action={<Link href="/economat" className="btn-brand btn-sm">Noter une sortie</Link>}>
            <p className="text-sm text-muted">
              {sorties.length === 0
                ? "Aucune sortie notée aujourd'hui. Emballages, entretien, consommables : notez ce que vous sortez."
                : `${sorties.length} sortie${sorties.length > 1 ? "s" : ""} notée${sorties.length > 1 ? "s" : ""} aujourd'hui.`}
            </p>
          </Carte>
        )}
        <Carte titre={`Livraisons attendues aujourd'hui (${attendues.length})`} action={<Link href="/receptions" className="lien text-sm text-brand">Réceptions</Link>}>
          <LivraisonsAttendues livraisons={attendues} peutEcrire={aLeDroit(s.poste.role, "receptions:ecrire")} />
        </Carte>
        <Carte titre="Réceptions du jour" action={<Link href="/receptions/nouvelle" className="btn-brand btn-sm">Nouvelle</Link>}>
          {receptions.length === 0 ? (
            <Vide>Aucune livraison saisie. Les livraisons arrivent le matin, avant le service.</Vide>
          ) : (
            <ul className="divide-rows">
              {receptions.map((r) => (
                <li key={r.r.id}>
                  <Ligne href={`/receptions/${r.r.id}`} gauche={<span>{r.fournisseur} <span className="text-xs text-muted">· {instantCourt(r.r.creeLe)}</span></span>} droite={<Badge teinte={r.r.statut === "validee" ? "vert" : "orange"}>{r.r.statut === "validee" ? "validée" : "en cours"}</Badge>} />
                </li>
              ))}
            </ul>
          )}
        </Carte>
        <Carte titre="Clôture de journée" action={<Link href="/cloture" className="btn-ghost btn-sm">Ouvrir</Link>}>
          {cloture ? (
            <p className="text-sm">
              CA réalisé {fmtDH(cloture.caRealise)} ({cloture.source === "import" ? "import caisse" : "saisi"}). Rapport {cloture.rapport ? "composé" : "à composer"}.
            </p>
          ) : (
            <p className="text-sm text-muted">Après le service : CA, nombre de tickets, espèces, carte, manquant, fait marquant, puis envoi du rapport.</p>
          )}
        </Carte>
        {gereComptes && !s.remplacement && (
          <Carte titre="Remplacement d'un responsable" action={<Link href="/comptes" className="btn-ghost btn-sm">{remplacements.length ? "Gérer" : "Créer"}</Link>}>
            {remplacements.length ? (
              <ul className="text-sm">
                {remplacements.map((r) => (
                  <li key={r.id}>
                    <span className="font-semibold">{r.prenom}</span> remplace {r.posteNom} jusqu&apos;au {dateCourte(r.fin)}
                    {!r.enCours && <span className="text-muted"> (à partir du {dateCourte(r.debut)})</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Un responsable achats ou cuisine absent ? Créez un code provisoire pour la personne qui le remplace.</p>
            )}
          </Carte>
        )}
      </div>
    </>
  );
}
