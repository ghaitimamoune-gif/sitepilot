"use client";

import { actionSortieEconomat } from "@/app/actions/economat";
import { Formulaire } from "@/components/ui/Formulaire";
import { fmtNombre } from "@/lib/format";

export interface ArticleSortie {
  id: number;
  nom: string;
  unite: string;
  famille: string;
  stock: number;
}

const DESTINATIONS: [string, string][] = [
  ["cuisine", "Cuisine"],
  ["salle", "Salle"],
  ["menage", "Ménage"],
];

/** Sortie de l'économat : pour qui, puis une quantité par article sorti (les autres restent vides). */
export function FormulaireSortie({ articles }: { articles: ArticleSortie[] }) {
  const familles = [...new Set(articles.map((a) => a.famille))];
  return (
    <Formulaire action={actionSortieEconomat} bouton="Enregistrer la sortie">
      <fieldset>
        <legend className="label">Pour qui ?</legend>
        <div className="grid grid-cols-3 gap-2">
          {DESTINATIONS.map(([v, l]) => (
            <label key={v} className="flex min-h-tap cursor-pointer items-center justify-center gap-2 rounded-xl border border-line px-2 text-sm font-medium has-[:checked]:border-brand has-[:checked]:bg-brand/10">
              <input type="radio" name="destination" value={v} required className="accent-brand" aria-label="Pour qui sort la marchandise" />
              {l}
            </label>
          ))}
        </div>
      </fieldset>
      {familles.map((f) => (
        <div key={f}>
          <h3 className="mb-1 text-sm font-semibold text-muted">{f}</h3>
          <ul className="divide-rows">
            {articles
              .filter((a) => a.famille === f)
              .map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-1.5">
                  <label htmlFor={`q_${a.id}`} className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{a.nom}</span>
                    <span className="block text-xs text-muted">
                      à l&apos;économat : {fmtNombre(a.stock, 1)} {a.unite}
                    </span>
                  </label>
                  <input id={`q_${a.id}`} name={`q_${a.id}`} className="input w-20 text-right" inputMode="decimal" placeholder="0" autoComplete="off" />
                </li>
              ))}
          </ul>
        </div>
      ))}
    </Formulaire>
  );
}
