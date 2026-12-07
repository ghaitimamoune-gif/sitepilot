/**
 * Version de test uniquement (MODE_DEMO=1) : avance l'horloge du serveur de
 * HORLOGE_DECALAGE_JOURS jours, pour essayer l'application un autre jour de la semaine
 * (jour d'ouverture, comptage du mercredi, livraisons…). Tout ce que le serveur date
 * « maintenant » suit ce décalage : journée d'exploitation, tâches, horodatages, sessions.
 * Le temps continue de s'écouler normalement à partir de la date simulée.
 * Jamais actif hors mode test.
 */
const MS_JOUR = 86_400_000;

export function decalageHorlogeJours(): number {
  if (process.env.MODE_DEMO !== "1") return 0;
  const j = Number(process.env.HORLOGE_DECALAGE_JOURS ?? 0);
  return Number.isFinite(j) ? j : 0;
}

/** Remplace Date pour tout le processus serveur (appelé une fois au démarrage, voir instrumentation.ts). */
export function installerHorlogeDeTest(): void {
  const decalage = Math.round(decalageHorlogeJours() * MS_JOUR);
  const g = globalThis as typeof globalThis & { __ebHorlogeDecalee?: boolean };
  if (decalage === 0 || g.__ebHorlogeDecalee) return;
  g.__ebHorlogeDecalee = true;
  const Reelle = Date;
  const Construire = Reelle as unknown as new (...args: unknown[]) => Date;
  // Fonction plutôt que classe : Date() appelée sans new doit continuer de renvoyer une chaîne.
  function DateDeTest(this: unknown, ...args: unknown[]): Date | string {
    if (!new.target) return new Reelle(Reelle.now() + decalage).toString();
    return args.length === 0 ? new Reelle(Reelle.now() + decalage) : new Construire(...args);
  }
  DateDeTest.prototype = Reelle.prototype;
  Object.setPrototypeOf(DateDeTest, Reelle); // Date.UTC, Date.parse…
  (DateDeTest as unknown as { now: () => number }).now = () => Reelle.now() + decalage;
  globalThis.Date = DateDeTest as unknown as DateConstructor;
}
