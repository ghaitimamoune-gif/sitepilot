"use client";

import { useState } from "react";
import { actionImporter, actionRattacherLibelle } from "@/app/actions/import";
import { BoutonAction, type ResultatAction } from "@/components/ui/BoutonAction";
import { ChampNombre } from "@/components/ui/ChampNombre";
import { Formulaire } from "@/components/ui/Formulaire";
import { Champ } from "@/components/ui/primitives";

/** Première ligne d'un CSV : l'export détaillé a une date et un n° de ticket par ligne. */
async function natureCsv(f: File): Promise<"detaille" | "produits"> {
  try {
    const debut = (await f.slice(0, 4096).text()).toLowerCase();
    return /ticket/.test(debut) && /date/.test(debut) ? "detaille" : "produits";
  } catch {
    return "produits";
  }
}

/**
 * Un mois de ventes en CSV pèse plusieurs Mo : le fichier est compressé dans le navigateur
 * avant l'envoi (dix fois plus léger), puis décompressé par le serveur.
 */
async function envoyer(etat: ResultatAction | null, data: FormData): Promise<ResultatAction> {
  const f = data.get("fichier");
  if (f instanceof File && f.size > 512 * 1024 && typeof CompressionStream !== "undefined") {
    try {
      const gz = await new Response(f.stream().pipeThrough(new CompressionStream("gzip"))).blob();
      data.set("fichier", new File([gz], `${f.name}.gz`, { type: "application/gzip" }));
    } catch {
      // Navigateur sans compression : le fichier part tel quel.
    }
  }
  return actionImporter(etat, data);
}

export function FormulaireImport() {
  const [nature, setNature] = useState<"xlsx" | "detaille" | "produits">("xlsx");
  return (
    <Formulaire action={envoyer} bouton="Importer" className="card">
      <Champ label="Fichier de lacaisse.ma" aide="Rapport détaillé des ventes (.xlsx ou .csv, une ligne par article vendu) ou ventes par produit d'une période (.csv)">
        <input
          type="file"
          name="fichier"
          accept=".xlsx,.xls,.csv"
          className="input"
          required
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setNature(f && /\.csv$/i.test(f.name) ? await natureCsv(f) : "xlsx");
          }}
        />
      </Champ>
      {nature !== "produits" ? (
        <Champ
          label={nature === "detaille" ? "CA TTC de la période (total de la caisse)" : "CA TTC de la période (contrôle, facultatif)"}
          aide={
            nature === "detaille"
              ? "Un export CSV n'a pas de feuille SYNTHESE : saisissez le total de la caisse pour la période. Le total des lignes doit lui être égal, sinon l'import est refusé."
              : "Sert si la feuille SYNTHESE est absente. Le total des lignes doit lui être égal, sinon l'import est refusé."
          }
        >
          <ChampNombre name="totalAttendu" />
        </Champ>
      ) : (
        <>
          <Champ label="Période couverte (ex. 24-30 octobre 2026)">
            <input name="periode" className="input" required />
          </Champ>
          <Champ label="CA total de la période (DH)">
            <ChampNombre name="caPeriode" />
          </Champ>
          <Champ label="Type de journées">
            <select name="type" className="input" defaultValue="semaine">
              <option value="semaine">Semaine</option>
              <option value="weekend">Week-end</option>
            </select>
          </Champ>
          <p className="text-xs text-muted">Sans heure ni détail par jour : utilisable pour proposer des coefficients, pas pour le stock quotidien.</p>
        </>
      )}
    </Formulaire>
  );
}

export function RattacherLibelles({ inconnus, produits, peutEcrire }: { inconnus: { libelle: string; quantite: number; montant: number }[]; produits: { id: number; nom: string }[]; peutEcrire: boolean }) {
  const [choix, setChoix] = useState<Record<string, number>>({});
  if (inconnus.length === 0) return null;
  return (
    <ul className="divide-rows">
      {inconnus.map((i) => (
        <li key={i.libelle} className="py-2">
          <p className="font-medium">
            {i.libelle} <span className="text-xs text-muted">· {i.quantite} unités · {i.montant.toFixed(0)} DH</span>
          </p>
          {peutEcrire && (
            <div className="mt-1 flex gap-2">
              <select className="input flex-1" value={choix[i.libelle] ?? ""} onChange={(e) => setChoix((c) => ({ ...c, [i.libelle]: Number(e.target.value) }))}>
                <option value="">Rattacher à…</option>
                {produits.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nom}
                  </option>
                ))}
              </select>
              <BoutonAction className="btn-brand btn-sm" action={() => actionRattacherLibelle(i.libelle, choix[i.libelle])} manquants={!choix[i.libelle] ? ["Le produit auquel rattacher ce libellé."] : []}>
                OK
              </BoutonAction>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
