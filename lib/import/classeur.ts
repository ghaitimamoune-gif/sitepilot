import { gunzipSync } from "node:zlib";
import ExcelJS from "exceljs";
import { normaliserLibelle, nombre, type LigneBrute } from "./caisse";

export interface ClasseurLu {
  lignes: LigneBrute[];
  totalSynthese: number | null;
  feuille: string | null;
}

function texteCellule(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if (v instanceof Date) return v.toISOString();
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return String(v.result ?? "");
    if ("hyperlink" in v) return String((v as { text?: string }).text ?? "");
  }
  return String(v);
}

function valeurCellule(v: ExcelJS.CellValue): string | number | Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "object" && "result" in v) {
    const r = v.result;
    if (r instanceof Date || typeof r === "number" || typeof r === "string") return r;
    return null;
  }
  return texteCellule(v);
}

/**
 * Repère les colonnes utiles dans la ligne d'en-tête. L'export lacaisse.ma a plusieurs colonnes
 * proches : « Num ticket » et « Titre ticket », « Prix achat », « Prix catalogue » et « Prix de vente »,
 * « Type » et « Type de vente ». On prend toujours la plus précise.
 */
export function reperesColonnes(entetes: string[]): Record<keyof LigneBrute, number> | null {
  const norm = entetes.map((e) => normaliserLibelle(e));
  const trouver = (...tests: ((c: string) => boolean)[]): number => {
    for (const t of tests) {
      const i = norm.findIndex((c) => !!c && t(c));
      if (i >= 0) return i;
    }
    return -1;
  };
  const produit = trouver((c) => c === "produit", (c) => c === "article", (c) => c.startsWith("produit") && !c.includes("sous"));
  const quantite = trouver((c) => c.startsWith("quantit"), (c) => c === "qte" || c === "qte.");
  if (produit < 0 || quantite < 0) return null;
  return {
    date: trouver((c) => c === "date", (c) => c.startsWith("date")),
    heure: trouver((c) => c === "heure", (c) => c.startsWith("heure")),
    ticket: trouver(
      (c) => /^(num|n°|no|numero)\.? ?ticket/.test(c),
      (c) => c === "ticket",
      (c) => c.includes("ticket") && !c.includes("titre"),
    ),
    categorie: trouver((c) => c.startsWith("categ")),
    produit,
    quantite,
    prix: trouver(
      (c) => c === "prix de vente",
      (c) => c.startsWith("prix de vente"),
      (c) => c === "montant" || c === "total" || c.startsWith("montant ttc") || c.startsWith("total ttc"),
      (c) => c.includes("prix") && !c.includes("achat") && !c.includes("catalogue"),
    ),
    typeVente: trouver((c) => c === "type de vente", (c) => c.startsWith("type de vente"), (c) => c === "canal de vente"),
  };
}

/** Découpe un CSV (guillemets doubles, séparateur virgule, point-virgule ou tabulation). */
export function lireCsv(texte: string): string[][] {
  const t = texte.replace(/^\uFEFF/, "");
  const premiere = t.slice(0, Math.max(0, t.search(/\r?\n/)) || t.length);
  const compter = (sep: string) => premiere.split(sep).length;
  const sep = [",", ";", "\t"].reduce((a, b) => (compter(b) > compter(a) ? b : a));
  const lignes: string[][] = [];
  let ligne: string[] = [];
  let champ = "";
  let guillemets = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (guillemets) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          champ += '"';
          i++;
        } else guillemets = false;
      } else champ += c;
    } else if (c === '"') guillemets = true;
    else if (c === sep) {
      ligne.push(champ);
      champ = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      ligne.push(champ);
      champ = "";
      if (ligne.some((x) => x !== "")) lignes.push(ligne);
      ligne = [];
    } else champ += c;
  }
  ligne.push(champ);
  if (ligne.some((x) => x !== "")) lignes.push(ligne);
  return lignes;
}

function lignesDepuisTableau(tableau: (string | number | Date | null)[][]): LigneBrute[] {
  const iEntete = tableau.findIndex((r) => reperesColonnes(r.map((x) => (x === null ? "" : String(x)))) !== null);
  if (iEntete < 0) return [];
  const col = reperesColonnes(tableau[iEntete].map((x) => (x === null ? "" : String(x))))!;
  const lire = (r: (string | number | Date | null)[], k: keyof LigneBrute) => {
    const i = col[k];
    if (i < 0) return null;
    const v = r[i];
    return v === undefined || v === "" ? null : v;
  };
  const texte = (v: string | number | Date | null) => (v === null ? null : String(v));
  return tableau.slice(iEntete + 1).map((r) => ({
    date: lire(r, "date"),
    heure: lire(r, "heure"),
    ticket: lire(r, "ticket") as LigneBrute["ticket"],
    categorie: texte(lire(r, "categorie")),
    produit: texte(lire(r, "produit")),
    quantite: lire(r, "quantite") as LigneBrute["quantite"],
    prix: lire(r, "prix") as LigneBrute["prix"],
    typeVente: texte(lire(r, "typeVente")),
  }));
}

/**
 * Un CSV est-il l'export détaillé (une ligne par article vendu, avec date et n° de ticket) plutôt
 * que les ventes par produit d'une période ? On cherche la ligne d'en-tête dans les premières lignes.
 */
export function estCsvDetaille(texte: string): boolean {
  const debut = lireCsv(texte.slice(0, 20_000)).slice(0, 10);
  return debut.some((r) => {
    const col = reperesColonnes(r);
    return col !== null && col.date >= 0 && col.ticket >= 0;
  });
}

/**
 * Le navigateur compresse les gros fichiers avant l'envoi (gzip) : on les décompresse ici.
 * Plafond de 40 Mo une fois décompressé.
 */
export function decompresserSiGzip(contenu: Buffer): Buffer {
  if (contenu.length >= 2 && contenu[0] === 0x1f && contenu[1] === 0x8b) return gunzipSync(contenu, { maxOutputLength: 40 * 1024 * 1024 });
  return contenu;
}

/** Un classeur Excel commence par la signature zip « PK » ; sinon le fichier est lu comme un CSV. */
export function estClasseurExcel(contenu: Buffer): boolean {
  return contenu.length >= 2 && contenu[0] === 0x50 && contenu[1] === 0x4b;
}

/**
 * Lit le rapport détaillé des ventes : feuille EXPORT DES VENTES et total de la feuille SYNTHESE (.xlsx),
 * ou export .csv de la même feuille (sans SYNTHESE : le total de contrôle est alors saisi).
 */
export async function lireRapportDetaille(contenu: Buffer): Promise<ClasseurLu> {
  if (!estClasseurExcel(contenu)) {
    const tableau = lireCsv(contenu.toString("utf8"));
    return { lignes: lignesDepuisTableau(tableau), totalSynthese: null, feuille: "CSV" };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(contenu as unknown as ArrayBuffer);
  const feuilleVentes =
    wb.worksheets.find((w) => normaliserLibelle(w.name).includes("export")) ??
    wb.worksheets.find((w) => normaliserLibelle(w.name).includes("vente")) ??
    wb.worksheets[0];
  let lignes: LigneBrute[] = [];
  let feuille: string | null = null;
  if (feuilleVentes) {
    feuille = feuilleVentes.name;
    const tableau: (string | number | Date | null)[][] = [];
    feuilleVentes.eachRow({ includeEmpty: false }, (row) => {
      const cellules: (string | number | Date | null)[] = [];
      row.eachCell({ includeEmpty: true }, (c, i) => {
        cellules[i - 1] = valeurCellule(c.value);
      });
      for (let i = 0; i < cellules.length; i++) if (cellules[i] === undefined) cellules[i] = null;
      tableau.push(cellules);
    });
    lignes = lignesDepuisTableau(tableau);
  }
  // Feuille SYNTHESE : le CA TTC de la période. Dans l'export lacaisse.ma, l'étiquette
  // « CHIFFRE D'AFFAIRES TTC » est au-dessus de sa valeur, dans la même colonne.
  let totalSynthese: number | null = null;
  const synthese = wb.worksheets.find((w) => normaliserLibelle(w.name).includes("synth"));
  if (synthese) {
    const rangees: (string | number | Date | null)[][] = [];
    synthese.eachRow({ includeEmpty: true }, (row, n) => {
      const vals: (string | number | Date | null)[] = [];
      row.eachCell({ includeEmpty: true }, (c, i) => {
        vals[i] = valeurCellule(c.value);
      });
      rangees[n] = vals;
    });
    const estNombre = (x: unknown): x is number | string => typeof x === "number" || (typeof x === "string" && /^[\d\s.,]+$/.test(x) && nombre(x) > 0);
    const etiquetteCa = (x: unknown) => typeof x === "string" && /chiffre d.affaires ttc|^ca ttc|total ttc/.test(normaliserLibelle(x));
    for (let n = 1; n < rangees.length && totalSynthese === null; n++) {
      const r = rangees[n] ?? [];
      r.forEach((x, i) => {
        if (totalSynthese !== null || !etiquetteCa(x)) return;
        // Valeur à droite sur la même ligne, sinon dans la même colonne sur les lignes suivantes.
        const aDroite = r.slice(i + 1).find(estNombre);
        if (aDroite !== undefined) {
          totalSynthese = nombre(aDroite);
          return;
        }
        for (let k = n + 1; k <= n + 3 && k < rangees.length; k++) {
          const v = rangees[k]?.[i];
          if (estNombre(v)) {
            totalSynthese = nombre(v);
            return;
          }
        }
      });
    }
    if (totalSynthese === null) {
      // Ancien format : la valeur numérique associée à une étiquette « total », « TTC » ou « chiffre d'affaires ».
      let meilleur: number | null = null;
      let fallback: number | null = null;
      for (const vals of rangees) {
        if (!vals) continue;
        const etiquette = vals.map((x) => (typeof x === "string" ? normaliserLibelle(x) : "")).join(" ");
        const nombres = vals.filter(estNombre).map((x) => nombre(x));
        if (nombres.length === 0) continue;
        const max = Math.max(...nombres);
        if (/ttc|chiffre|total/.test(etiquette)) {
          if (meilleur === null || /ttc/.test(etiquette)) meilleur = max;
        }
        if (fallback === null || max > fallback) fallback = max;
      }
      totalSynthese = meilleur ?? fallback;
    }
  }
  return { lignes, totalSynthese, feuille };
}
