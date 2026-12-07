/** Exécuté une fois au démarrage de chaque instance du serveur (Next.js). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.MODE_DEMO !== "1") return;
  const { installerHorlogeDeTest } = await import("./lib/horloge");
  installerHorlogeDeTest();
}
