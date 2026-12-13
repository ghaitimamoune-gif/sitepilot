import { desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { secretsEgaux } from "@/lib/auth/crypto";
import { FUSEAU, heureLocale, journeeExploitation } from "@/lib/dates";
import { decalageHorlogeJours } from "@/lib/horloge";
import { chargerDemo, nombrePostes, viderBase } from "@/lib/demo/charger";
import { synchroniserModelesTaches } from "@/lib/demo/modeles";
import { appliquerPrenoms, enregistrerPrenoms, lirePrenomsJson, prenomsEnregistres, type PrenomsParPoste } from "@/lib/demo/prenoms";
import { decompresserSiGzip } from "@/lib/import/classeur";
import { importerRapportDetaille } from "@/lib/services/imports";
import { importerCatalogueFournisseurs } from "@/lib/services/catalogue-fournisseurs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Version de test en ligne uniquement (MODE_DEMO=1) : charge les données de démonstration
 * depuis le serveur, au plus près de la base, avec un journal détaillé renvoyé au fil de l'eau.
 * Protégé par l'en-tête Authorization: Bearer <CRON_SECRET>. Introuvable hors mode test.
 *
 *   POST /api/demo?action=etat       état de la base (sessions en cours, verrous, nombre de postes)
 *   POST /api/demo?action=liberer    termine les sessions bloquées depuis plus d'une minute
 *   POST /api/demo?action=charger    vide la base puis charge les données de démonstration (à la
 *                                    date du serveur, horloge de test comprise) ; les téléphones
 *                                    enrôlés, le code d'enrôlement, les remarques, le catalogue
 *                                    fournisseurs importé et les vrais prénoms sont gardés
 *   POST /api/demo?action=retours    remarques envoyées par 💬 depuis l'application
 *   POST /api/demo?action=activite   dernières actions enregistrées au journal
 *   POST /api/demo?action=importer&nom=<fichier>&total=<CA TTC>
 *                                    importe un export détaillé de la caisse (corps de la requête :
 *                                    le fichier .xlsx ou .csv, compressé gzip ou non), comme l'écran
 *                                    Import des ventes ; le total est obligatoire pour un CSV
 *   POST /api/demo?action=fournisseurs
 *                                    importe le catalogue fournisseurs relevé sur les factures
 *                                    (corps : JSON, compressé gzip ou non) ; il est conservé et
 *                                    réappliqué à chaque rechargement de la démonstration
 *   POST /api/demo?action=prenoms   donne les vrais prénoms de l'équipe aux personnes de la
 *                                    démonstration (corps : JSON { "Nom du poste": "Prénom" }) ;
 *                                    renommées sur place, sans recharger, et gardées ensuite
 *   POST /api/demo?action=taches    met les modèles de tâches à jour d'après les données initiales,
 *                                    sans recharger : les tâches du jour pas encore commencées sont
 *                                    rafraîchies, celles des nouveaux modèles créées
 */
export async function POST(req: Request) {
  if (process.env.MODE_DEMO !== "1") return new Response("Introuvable", { status: 404 });
  const secret = process.env.CRON_SECRET;
  const fourni = req.headers.get("authorization") ?? "";
  if (!secret || !secretsEgaux(fourni, `Bearer ${secret}`)) return new Response("Non autorisé", { status: 401 });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "etat";
  const corps = action === "importer" || action === "fournisseurs" || action === "prenoms" ? Buffer.from(await req.arrayBuffer()) : null;

  const encodeur = new TextEncoder();
  const flux = new ReadableStream<Uint8Array>({
    async start(controller) {
      const t0 = Date.now();
      let derniere = "";
      const log = (m: string) => {
        derniere = m;
        controller.enqueue(encodeur.encode(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m}\n`));
      };
      // Signe de vie : distingue une requête en attente (le battement continue) d'un calcul bloqué.
      const battement = setInterval(() => {
        controller.enqueue(encodeur.encode(`${((Date.now() - t0) / 1000).toFixed(1)}s … toujours en cours (dernière étape : ${derniere.trim()})\n`));
      }, 15_000);
      try {
        if (action === "etat") await etat(log);
        else if (action === "liberer") await liberer(log);
        else if (action === "retours") await retours(log);
        else if (action === "activite") await activite(log);
        else if (action === "importer") await importer(log, corps ?? Buffer.alloc(0), url.searchParams.get("nom") ?? "import.xlsx", url.searchParams.get("total"));
        else if (action === "fournisseurs") await fournisseurs(log, corps ?? Buffer.alloc(0));
        else if (action === "prenoms") await prenoms(log, corps ?? Buffer.alloc(0));
        else if (action === "taches") await synchroniserModelesTaches(log);
        else if (action === "charger") {
          await liberer(log);
          // Même code d'enrôlement qu'avant : les téléphones déjà enrôlés le restent, les autres aussi.
          const ancienCode = (await nombrePostes()) ? await codeEnrolement() : null;
          // Vrais prénoms de l'équipe : gardés hors du dépôt, redonnés après le chargement.
          const vraisPrenoms: PrenomsParPoste = (await nombrePostes()) ? await prenomsEnregistres() : {};
          log(`Tables vidées : ${await viderBase()} (téléphones enrôlés, remarques et catalogue fournisseurs conservés)`);
          const r = await chargerDemo(log);
          if (ancienCode) {
            await db.update(schema.parametres).set({ valeur: ancienCode }).where(eq(schema.parametres.cle, "code_enrolement"));
          }
          if (Object.keys(vraisPrenoms).length > 0) {
            log("Vrais prénoms…");
            await appliquerPrenoms(vraisPrenoms, {}, log);
            await enregistrerPrenoms(vraisPrenoms);
          }
          log("Base de démonstration prête.");
          log(`Journée d'exploitation : ${r.journee}`);
          log(`Code d'enrôlement : ${ancienCode ?? r.codeEnrolement}`);
          log(`Postes créés : ${r.postes.length}`);
        } else log(`Action inconnue : ${action}`);
      } catch (e) {
        log(`ERREUR : ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      } finally {
        clearInterval(battement);
        controller.close();
      }
    },
  });
  return new Response(flux, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}

async function prenoms(log: (m: string) => void, corps: Buffer) {
  const postes = await db.select({ nom: schema.postes.nom }).from(schema.postes);
  const nouveaux = lirePrenomsJson(decompresserSiGzip(corps).toString("utf8"), postes.map((p) => p.nom));
  const anciens = await prenomsEnregistres();
  log("Prénoms de l'équipe :");
  await appliquerPrenoms(nouveaux, anciens, log);
  const tous = { ...anciens, ...nouveaux };
  await enregistrerPrenoms(tous);
  log(`Gardés pour les prochains rechargements : ${Object.entries(tous).map(([p, n]) => `${p} = ${n}`).join(" ; ")}`);
}

async function codeEnrolement(): Promise<string | null> {
  const [c] = await db.select().from(schema.parametres).where(eq(schema.parametres.cle, "code_enrolement"));
  return c?.valeur ?? null;
}

async function etat(log: (m: string) => void) {
  log(`Fuseau : ${FUSEAU} (tables ${process.versions.tz ?? "?"}), région ${process.env.VERCEL_REGION ?? "?"}`);
  log(`Horloge : journée ${journeeExploitation()} ${heureLocale()}, décalage de test ${decalageHorlogeJours()} jour(s)`);
  log(`Postes en base : ${(await nombrePostes()) ?? "tables absentes"}`);
  const sessions = (await db.execute(sql`
    select pid, usename, state,
           nullif(concat_ws(':', wait_event_type, wait_event), '') as attente,
           extract(epoch from now() - xact_start)::int as transaction_s,
           extract(epoch from now() - query_start)::int as requete_s,
           left(regexp_replace(query, '\\s+', ' ', 'g'), 140) as requete
    from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and state is distinct from 'idle'
    order by xact_start nulls last`)) as unknown as {
    pid: number;
    usename: string | null;
    state: string | null;
    attente: string | null;
    transaction_s: number | null;
    requete_s: number | null;
    requete: string | null;
  }[];
  log(`Sessions non inactives : ${sessions.length}`);
  for (const s of sessions) {
    log(`  pid ${s.pid} ${s.usename ?? "?"} ${s.state ?? "?"} attente=${s.attente ?? "-"} transaction=${s.transaction_s ?? "-"}s requête=${s.requete_s ?? "-"}s : ${s.requete ?? ""}`);
  }
  const [verrous] = (await db.execute(sql`select count(*)::int as n from pg_locks where not granted`)) as unknown as { n: number }[];
  log(`Verrous en attente : ${verrous?.n ?? 0}`);
}

async function liberer(log: (m: string) => void) {
  const r = (await db.execute(sql`
    select pid, state, pg_terminate_backend(pid) as ok
    from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and usename = current_user
      and state in ('active', 'idle in transaction', 'idle in transaction (aborted)')
      and now() - coalesce(xact_start, query_start) > interval '60 seconds'`)) as unknown as { pid: number; ok: boolean; state: string | null }[];
  log(r.length === 0 ? "Aucune session bloquée." : `Sessions bloquées terminées : ${r.map((s) => `${s.pid} (${s.state}) ${s.ok ? "ok" : "refusé"}`).join(", ")}`);
}

async function retours(log: (m: string) => void) {
  const rows = await db
    .select({
      id: schema.retours.id,
      creeLe: schema.retours.creeLe,
      page: schema.retours.page,
      texte: schema.retours.texte,
      traite: schema.retours.traite,
      poste: schema.postes.nom,
      prenom: schema.personnes.prenom,
    })
    .from(schema.retours)
    .leftJoin(schema.postes, eq(schema.postes.id, schema.retours.posteId))
    .leftJoin(schema.personnes, eq(schema.personnes.id, schema.retours.personneId))
    .orderBy(schema.retours.creeLe);
  log(`Remarques : ${rows.length}`);
  for (const r of rows) {
    log(`#${r.id} ${r.creeLe.toISOString()} ${r.traite ? "[traitée] " : ""}${r.poste ?? "?"} / ${r.prenom ?? "?"} sur ${r.page}`);
    for (const ligne of r.texte.split("\n")) log(`    ${ligne}`);
  }
}

async function activite(log: (m: string) => void) {
  const rows = await db
    .select({ at: schema.journal.at, entite: schema.journal.entite, action: schema.journal.action, poste: schema.postes.nom, prenom: schema.personnes.prenom })
    .from(schema.journal)
    .leftJoin(schema.postes, eq(schema.postes.id, schema.journal.posteId))
    .leftJoin(schema.personnes, eq(schema.personnes.id, schema.journal.personneId))
    .orderBy(desc(schema.journal.at))
    .limit(40);
  log(`Dernières actions (${rows.length}) :`);
  for (const r of rows) log(`  ${r.at.toISOString()} ${r.poste ?? "-"} / ${r.prenom ?? "-"} : ${r.entite} ${r.action}`);
}

async function importer(log: (m: string) => void, corps: Buffer, nom: string, total: string | null) {
  const contenu = decompresserSiGzip(corps);
  if (contenu.length === 0) throw new Error("Fichier vide.");
  const fichier = nom.replace(/\.gz$/i, "");
  log(`Fichier ${fichier} : ${(contenu.length / 1024).toFixed(0)} Ko`);
  const [proprietaire] = await db.select({ id: schema.postes.id }).from(schema.postes).where(eq(schema.postes.role, "proprietaire")).orderBy(schema.postes.id).limit(1);
  const totalAttendu = total ? Number(total.replace(",", ".")) : null;
  if (totalAttendu !== null && !Number.isFinite(totalAttendu)) throw new Error(`Total illisible : ${total}`);
  const r = await importerRapportDetaille({ posteId: proprietaire?.id ?? null, personneId: null }, contenu, fichier, totalAttendu);
  log(`Import n° ${r.importId} : ${r.lignes} lignes (${r.lignesIgnorees} ignorées), ${r.total.toFixed(2)} DH sur ${r.jours.length} journées`);
  const tickets = await db
    .select({ date: schema.cloturesJournee.date, tickets: schema.cloturesJournee.tickets })
    .from(schema.cloturesJournee)
    .where(inArray(schema.cloturesJournee.date, r.jours.map((j) => j.date)));
  const parDate = new Map(tickets.map((t) => [t.date, t.tickets]));
  for (const j of r.jours) log(`  ${j.date} : ${j.total.toFixed(0)} DH, ${parDate.get(j.date) ?? "?"} tickets`);
  log(r.inconnus.length === 0 ? "Aucun libellé inconnu." : `Libellés inconnus : ${r.inconnus.map((i) => `${i.libelle} (${i.quantite})`).join(", ")}`);
}

async function fournisseurs(log: (m: string) => void, corps: Buffer) {
  const contenu = decompresserSiGzip(corps);
  if (contenu.length === 0) throw new Error("Catalogue vide.");
  let json: unknown;
  try {
    json = JSON.parse(contenu.toString("utf8"));
  } catch {
    throw new Error("Le catalogue doit être un fichier JSON.");
  }
  const [proprietaire] = await db.select({ id: schema.postes.id }).from(schema.postes).where(eq(schema.postes.role, "proprietaire")).orderBy(schema.postes.id).limit(1);
  log("Import du catalogue fournisseurs…");
  const b = await importerCatalogueFournisseurs({ posteId: proprietaire?.id ?? null, personneId: null }, json, { log, auteur: "Version de test (/api/demo)" });
  log(`Fournisseurs créés : ${b.fournisseursCrees.length}, mis à jour : ${b.fournisseursMisAJour.length}`);
  log(`Articles liés : ${b.liens} ; prix ajoutés : ${b.prixAjoutes} (déjà connus : ${b.prixDejaConnus})`);
  log(`Fiches d'exemple archivées : ${b.archives.join(", ") || "aucune"}`);
  log(`Articles sans fournisseur (${b.articlesSansFournisseur.length}) : ${b.articlesSansFournisseur.join(", ") || "aucun"}`);
}
