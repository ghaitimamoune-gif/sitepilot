"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface ContenuAlerte {
  titre: string;
  /** Une ligne par information manquante ou par problème. */
  lignes: string[];
}

export const TITRE_MANQUANTS = "Il manque des informations pour valider";
export const TITRE_REFUS = "Ça n'a pas pu être validé";

/**
 * Fenêtre qui s'ouvre quand « Valider » ne passe pas : elle dit ce qui manque, ligne par ligne,
 * au lieu d'un bouton grisé ou d'un message discret en bas de page.
 */
export function AlerteValidation({ alerte, onFermer }: { alerte: ContenuAlerte | null; onFermer: () => void }) {
  const bouton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!alerte) return;
    bouton.current?.focus();
    const touche = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFermer();
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, [alerte, onFermer]);
  if (!alerte || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onFermer}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="alerte-validation-titre"
        aria-describedby="alerte-validation-detail"
        className="w-full max-w-md rounded-2xl border-2 border-red-300 bg-card p-4 shadow-xl dark:border-red-800"
        onClick={(e) => e.stopPropagation()}
      >
        <p id="alerte-validation-titre" className="flex items-start gap-2 text-base font-semibold text-red-700 dark:text-red-300">
          <span aria-hidden="true">⚠️</span>
          <span>{alerte.titre}</span>
        </p>
        <div id="alerte-validation-detail" className="mt-2 text-sm">
          {alerte.lignes.length === 1 ? (
            <p>{alerte.lignes[0]}</p>
          ) : (
            <ul className="list-disc space-y-1.5 pl-5">
              {alerte.lignes.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
        </div>
        <button ref={bouton} type="button" className="btn-brand mt-4 w-full" onClick={onFermer}>
          J&apos;ai compris
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Message d'erreur du serveur découpé en lignes (une par information manquante). */
export function lignesMessage(message: string): string[] {
  const lignes = message
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lignes.length > 0 ? lignes : ["Erreur inattendue, réessayez."];
}

type Champ = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function libelleDuChamp(el: Champ): string {
  const label = el.closest("label");
  const titre = label?.querySelector(".label")?.textContent?.trim();
  if (titre) return titre;
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const lie = el.labels?.[0]?.textContent?.trim();
  if (lie) return lie;
  const indication = "placeholder" in el ? el.placeholder?.trim() : "";
  return indication || el.name || "Un champ";
}

function dateFr(iso: string): string {
  const [a, m, j] = iso.split("-").map(Number);
  if (!a || !m || !j) return iso;
  return new Date(Date.UTC(a, m - 1, j)).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
}

function raison(el: Champ): string {
  const v = el.validity;
  if (v.valueMissing) {
    if (el instanceof HTMLSelectElement) return "à choisir";
    if (el instanceof HTMLInputElement && el.type === "checkbox") return "à cocher";
    if (el instanceof HTMLInputElement && el.type === "radio") return "à choisir";
    if (el instanceof HTMLInputElement && el.type === "file") return "fichier à joindre";
    return "à remplir";
  }
  if (el instanceof HTMLInputElement) {
    if (v.rangeUnderflow) return el.type === "date" ? `pas avant le ${dateFr(el.min)}` : `${el.min} au minimum`;
    if (v.rangeOverflow) return el.type === "date" ? `pas après le ${dateFr(el.max)}` : `${el.max} au maximum`;
    if (v.tooShort) return `${el.minLength} caractères au minimum`;
    if (v.patternMismatch || v.typeMismatch || v.badInput) return el.inputMode === "decimal" || el.inputMode === "numeric" ? "nombre attendu (chiffres seulement)" : "format incorrect";
  }
  if (v.tooLong) return "trop long";
  return el.validationMessage || "à corriger";
}

/** Champs obligatoires vides ou mal remplis d'un formulaire, avec leur libellé et la raison. */
export function champsInvalides(form: HTMLFormElement): { element: Champ; ligne: string }[] {
  const res: { element: Champ; ligne: string }[] = [];
  const groupesVus = new Set<string>();
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
    if (!el.willValidate || el.validity.valid) continue;
    // Boutons radio : une seule ligne pour tout le groupe.
    if (el instanceof HTMLInputElement && el.type === "radio") {
      if (groupesVus.has(el.name)) continue;
      groupesVus.add(el.name);
    }
    res.push({ element: el, ligne: `${libelleDuChamp(el)} : ${raison(el)}` });
  }
  return res;
}
