/**
 * Postes de départ (section 3) et tâches récurrentes de départ (section 14.7).
 *
 * Les points à cocher reprennent l'esprit des checklists 03.1 à 03.9 du manuel ; le texte
 * exact de chaque point se recopie mot pour mot depuis le manuel dans Paramètres → Tâches.
 * Les codes PIN de départ sont à changer dès la mise en service (voir ADMINISTRATION.md).
 */
import type { Role, Zone } from "@/lib/auth/droits";
import type { ValeurAttendue } from "@/lib/db/schema";

export interface PosteInitial {
  nom: string;
  role: Role;
  zone: Zone;
  pin: string;
  superieur?: string;
  voitPreparations?: boolean;
  planNettoyage?: boolean;
  ordre: number;
}

export const POSTES: PosteInitial[] = [
  { nom: "Propriétaire — Jaafar", role: "proprietaire", zone: "direction", pin: "111111", ordre: 1 },
  { nom: "Propriétaire — Amani", role: "proprietaire", zone: "direction", pin: "222222", ordre: 2 },
  { nom: "Propriétaire — Taha", role: "proprietaire", zone: "direction", pin: "333333", ordre: 3 },
  { nom: "Propriétaire — Mamoune", role: "proprietaire", zone: "direction", pin: "444444", ordre: 4 },
  { nom: "Manager", role: "manager", zone: "direction", pin: "1000", ordre: 10, voitPreparations: true },
  { nom: "Responsable achats", role: "resp_achats", zone: "direction", pin: "2000", superieur: "Manager", ordre: 11 },
  { nom: "Responsable cuisine", role: "resp_cuisine", zone: "cuisine", pin: "3000", superieur: "Manager", voitPreparations: true, ordre: 12 },
  { nom: "MEP viande et fromage", role: "employe", zone: "cuisine", pin: "1001", superieur: "Responsable cuisine", voitPreparations: true, ordre: 20 },
  { nom: "MEP légumes et frites", role: "employe", zone: "cuisine", pin: "1002", superieur: "Responsable cuisine", voitPreparations: true, ordre: 21 },
  { nom: "MEP pâtisserie et boissons", role: "employe", zone: "cuisine", pin: "1003", superieur: "Responsable cuisine", voitPreparations: true, ordre: 22 },
  { nom: "Grill et montage", role: "employe", zone: "cuisine", pin: "1004", superieur: "Responsable cuisine", voitPreparations: true, planNettoyage: true, ordre: 23 },
  { nom: "Frites et sides", role: "employe", zone: "cuisine", pin: "1005", superieur: "Responsable cuisine", voitPreparations: true, planNettoyage: true, ordre: 24 },
  { nom: "Dispatch", role: "employe", zone: "cuisine", pin: "1006", superieur: "Responsable cuisine", voitPreparations: true, ordre: 25 },
  { nom: "Plonge et desserts", role: "employe", zone: "cuisine", pin: "1007", superieur: "Responsable cuisine", voitPreparations: true, planNettoyage: true, ordre: 26 },
  // Pas de responsable salle : la manager tient la salle, le serveur et le ménage dépendent d'elle.
  { nom: "Serveur", role: "employe", zone: "salle", pin: "1008", superieur: "Manager", ordre: 30 },
  { nom: "Ménage et débarrassage", role: "employe", zone: "salle", pin: "1009", superieur: "Manager", planNettoyage: true, ordre: 31 },
];

export interface TacheInitiale {
  titre: string;
  consigne?: string;
  poste: string;
  /** Tâche partagée : ce second poste la voit aussi et peut la faire. */
  binome?: string;
  recurrence: "chaque_jour_ouvert" | "jours_semaine" | "hebdomadaire" | "mensuelle";
  joursSemaine?: number[];
  heureSemaine: string;
  heureWeekend: string;
  delaiRemonteeMin?: number;
  preuve: "aucune" | "photos" | "valeurs";
  photosMin?: number;
  points?: string[];
  valeurs?: ValeurAttendue[];
  structurante?: boolean;
  ecranLie?: "comptage" | "reception" | "commandes" | "cloture" | "pertes";
  famille?: string;
  ordre: number;
}

const FRIGO = (n: number): ValeurAttendue => ({ label: `Frigo ${n}`, min: 0, max: 4, unite: "°C" });

/**
 * Comptages de l'économat : la manager tient les clés, elle compte avec la responsable achats,
 * au même moment (l'une compte, l'autre saisit). La tâche est sur les deux profils.
 */
const A_DEUX = "À deux : la manager (clés de l'économat) et la responsable achats. L'une compte, l'autre saisit.";
const TOUT_LE_STOCK = `${A_DEUX} Compter tout le stock : l'économat, les frigos et ce qui est déjà sorti en cuisine.`;
const ECONOMAT_SEUL = `${A_DEUX} Compter l'économat seulement : ce qui en est sorti est compté comme consommé.`;
const comptageEconomat = (titre: string, famille: string, consigne: string, ordre: number, mensuel = false): TacheInitiale => ({
  titre,
  consigne,
  poste: "Manager",
  binome: "Responsable achats",
  recurrence: mensuel ? "mensuelle" : "hebdomadaire",
  joursSemaine: [3],
  heureSemaine: "15:45",
  heureWeekend: "15:45",
  delaiRemonteeMin: mensuel ? 240 : 120,
  preuve: "aucune",
  ecranLie: "comptage",
  famille,
  ordre,
});
const COMPTAGES_ECONOMAT: TacheInitiale[] = [
  comptageEconomat("Comptage hebdomadaire : épicerie et crémerie", "Épicerie et crémerie", TOUT_LE_STOCK, 29),
  comptageEconomat("Comptage hebdomadaire : surgelés", "Surgelés", TOUT_LE_STOCK, 30),
  // L'huile n'est pas déduite des ventes : ses sorties sont notées, comme les emballages.
  comptageEconomat("Comptage hebdomadaire : huile de friture", "Huile de friture", ECONOMAT_SEUL, 31),
  comptageEconomat("Comptage hebdomadaire : emballages et stickers", "Emballages et stickers", ECONOMAT_SEUL, 32),
  comptageEconomat("Comptage hebdomadaire : consommables de salle", "Consommables de salle", ECONOMAT_SEUL, 33),
  comptageEconomat("Comptage hebdomadaire : entretien et hygiène", "Entretien et hygiène", ECONOMAT_SEUL, 34),
  comptageEconomat("Comptage mensuel : tenues", "Tenues", ECONOMAT_SEUL, 35, true),
  comptageEconomat("Comptage mensuel : petit matériel", "Petit matériel", ECONOMAT_SEUL, 36, true),
];

export const TACHES: TacheInitiale[] = [
  {
    titre: "Ouverture cuisine : sécurité et matériel",
    consigne: "Fiche 03.1 du manuel. Tout point non conforme : bloquer la tâche et prévenir la manager.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "08:00",
    heureWeekend: "09:00",
    preuve: "aucune",
    points: [
      "Vannes de gaz et flexibles vérifiés, aucune odeur",
      "Plaque smash allumée, montée en température",
      "Friteuses : niveau et température de l'huile",
      "Toaster et four allumés et fonctionnels",
      "Frigos et congélateur fermés, voyants normaux",
      "Extincteur et couverture anti-feu accessibles",
      "Sols secs, passages dégagés",
    ],
    ordre: 1,
  },
  {
    titre: "Relevé des températures des 6 frigos",
    consigne: "À l'ouverture. Une valeur hors plage : ne rien jeter, ne rien utiliser, prévenir la manager.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "08:05",
    heureWeekend: "09:05",
    preuve: "valeurs",
    valeurs: [FRIGO(1), FRIGO(2), FRIGO(3), FRIGO(4), FRIGO(5), FRIGO(6)],
    structurante: true,
    ordre: 2,
  },
  {
    titre: "Stocks et dates : DLC, rotation, niveaux",
    consigne: "Fiche 03.2 du manuel.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "08:15",
    heureWeekend: "09:15",
    preuve: "aucune",
    points: [
      "DLC de la viande contrôlées",
      "DLC des sauces maison contrôlées (étiquettes datées)",
      "DLC des crudités taillées contrôlées",
      "Rotation premier entré, premier sorti respectée",
      "Niveau de pain pour le service",
      "Niveau de cheddar vérifié ; besoins en épicerie et emballages demandés à la manager (économat)",
      "Produits entamés filmés et datés",
      "Rien au sol dans la chambre froide",
    ],
    ordre: 3,
  },
  {
    titre: "Comptage du matin",
    consigne: "Compter le frais et les préparations maison dans l'écran de comptage. Le stock théorique n'est pas affiché : compter réellement. Les restes comptés sont déduits de la fiche des préparations.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "08:45",
    heureWeekend: "09:45",
    preuve: "aucune",
    ecranLie: "comptage",
    famille: "Frais et préparations maison",
    ordre: 4,
  },
  {
    titre: "Hygiène d'ouverture",
    consigne: "Fiche 03.3 du manuel. Photos des plans de travail et du lave-mains.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "08:45",
    heureWeekend: "09:45",
    preuve: "photos",
    photosMin: 1,
    points: [
      "Lave-mains : savon, papier, eau chaude",
      "Plans de travail désinfectés",
      "Planches et ustensiles propres par couleur",
      "Poubelles vidées, sacs en place",
      "Tenues propres, cheveux attachés, pas de bijoux",
      "Produits chimiques rangés à l'écart des aliments",
    ],
    ordre: 5,
  },
  {
    titre: "Lancement de la mise en place",
    consigne: "Brief de la cuisine du matin : répartir la fiche des préparations du jour entre les postes MEP et dire à chacun ses quantités. L'encadré bleu sous un point donne l'info du jour.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "09:00",
    heureWeekend: "10:00",
    preuve: "aucune",
    points: [
      "Fiche des préparations du jour consultée {preparations}",
      "Restes de la veille à utiliser en premier, dits à chaque poste {restes}",
      "MEP viande et fromage : quantités de boulettes et de fromage dites",
      "MEP légumes et frites : quantités de crudités et de frites dites",
      "MEP pâtisserie et boissons : quantités de sauces, pâte à cookies et citronnade dites",
      "Pains du jour lancés",
      "Ruptures dites à l'équipe {ruptures}",
      "Livraisons attendues : qui les range en arrivant {livraisons}",
      "Heure de fin de la mise en place dite : tout est prêt avant l'ouverture",
    ],
    ordre: 6,
  },
  {
    titre: "Réception des livraisons",
    consigne: "Une réception par livraison, comptée à l'aveugle, photo du bon de livraison.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "10:30",
    heureWeekend: "11:30",
    delaiRemonteeMin: 90,
    preuve: "aucune",
    ecranLie: "reception",
    ordre: 7,
  },
  {
    titre: "Ouverture salle : propreté, ambiance, consommables",
    consigne: "Fiche 03.4 du manuel. Photo de la salle prête.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "11:45",
    heureWeekend: "12:45",
    preuve: "photos",
    photosMin: 1,
    points: [
      "Tables et chaises propres et alignées",
      "Sol de salle et entrée propres",
      "Sanitaires clients propres, savon et papier",
      "Musique, éclairage, climatisation réglés",
      "Serviettes, couverts, sauces en libre-service remplis",
      "Vitrine et comptoir propres",
    ],
    ordre: 8,
  },
  {
    titre: "Ouverture de la caisse : fonds compté, caisse et terminal testés",
    consigne: "La responsable achats tient la caisse et la prise de commande.",
    poste: "Responsable achats",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "12:00",
    heureWeekend: "13:00",
    preuve: "valeurs",
    valeurs: [{ label: "Fonds de caisse", min: 0, max: null, unite: "DH" }],
    points: [
      "Caisse ouverte et imprimante testée",
      "Terminal de paiement testé",
      "Produits retirés du menu désactivés en caisse {retires_menu}",
      "Monnaie suffisante : pièces et petits billets",
    ],
    ordre: 9,
  },
  {
    titre: "Brief de début de service",
    // Chaque point dit qui parle ou vérifie ; l'encadré bleu donne l'info du jour (lib/reperes.ts).
    // Les sanitaires clients ne sont pas une tâche à heure fixe : chaque passage se note
    // (« Passage fait »), toutes les 15 minutes pendant le service ou après chaque client.
    consigne:
      "5 minutes avant l'ouverture, toute l'équipe réunie. La manager mène le brief ; la cuisine et la caisse disent leur partie. L'encadré bleu sous un point donne l'info du jour à lire à l'équipe. Cocher chaque point une fois dit ou vérifié.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "12:15",
    heureWeekend: "13:15",
    preuve: "aucune",
    points: [
      "Manager — Équipe : qui est là, qui manque, qui remplace qui {connexions}",
      "Manager — La veille : chiffres, fait marquant, réclamations, ce qu'on améliore {veille}",
      "Manager — Prévisionnel du jour : CA et tickets attendus {previsionnel}",
      "Resp. cuisine — Ruptures : ce qu'on ne vend pas aujourd'hui {ruptures}",
      "Resp. achats — Caisse prête : produits retirés désactivés, terminal testé, monnaie {retires_menu}",
      "Resp. cuisine — Mise en place : ce qui est prêt, ce qui reste à finir avant le rush {preparations}",
      "Resp. cuisine — Restes de la veille à utiliser en premier {restes}",
      "Manager — Livraisons pas encore reçues : qui réceptionne {livraisons}",
      "Manager — Sanitaires clients : qui passe toutes les 15 min ou après chaque client, avec « Passage fait »",
      "Manager — Tenues propres, cheveux attachés, mains lavées, pas de bijoux",
      "Manager — Tâches en retard à rattraper avant l'ouverture {retards}",
      "Manager — Consignes du jour : match, événement, commande de groupe, offre en cours",
    ],
    ordre: 10,
  },
  {
    titre: "Brief de fin de service",
    consigne:
      "Après le dernier client, avant le rangement : 5 minutes, toute l'équipe. La manager mène ; la cuisine et la caisse disent leur partie. L'encadré bleu sous un point donne l'info du jour.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:35",
    heureWeekend: "22:50",
    preuve: "aucune",
    points: [
      "Manager — CA du jour lu sur la caisse, comparé au prévu {previsionnel}",
      "Manager — Ce qui a bien marché, et merci à l'équipe",
      "Manager — Réclamations et incidents clients : ce qu'on change demain",
      "Resp. achats — Caisse : annulations, remboursements, écarts à signaler",
      "Resp. cuisine — Ruptures du jour : produits à remettre au menu dès réception {ruptures}",
      "Resp. cuisine — Pertes du service : tout ce qui a été jeté est déclaré {pertes}",
      "Resp. cuisine — Matériel en panne ou à surveiller : frigos, friteuses, plaque, machine à glace",
      "Manager — Sanitaires clients : passages du jour {sanitaires}",
      "Manager — Fermeture : qui fait quoi (ménage, plonge, plaque, huile, caisse) {fermeture}",
      "Resp. achats — Livraisons attendues et commandes à envoyer {livraisons_demain}",
      "Manager — Demain : prévisionnel et heure d'arrivée de chacun {demain}",
    ],
    ordre: 18,
  },
  {
    titre: "Passer les commandes fournisseurs",
    consigne: "Vérifier les lignes proposées, envoyer sur WhatsApp avant l'heure limite de chaque fournisseur.",
    poste: "Responsable achats",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "16:00",
    heureWeekend: "16:00",
    delaiRemonteeMin: 60,
    preuve: "aucune",
    ecranLie: "commandes",
    ordre: 11,
  },
  {
    titre: "Nettoyage de la plaque smash — après le midi",
    poste: "Grill et montage",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "15:45",
    heureWeekend: "18:45",
    preuve: "photos",
    photosMin: 1,
    ordre: 12,
  },
  {
    titre: "Nettoyage de la plaque smash — après le soir",
    poste: "Grill et montage",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "photos",
    photosMin: 1,
    ordre: 13,
  },
  {
    titre: "Sol de cuisine — fin du service du midi",
    poste: "Plonge et desserts",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "15:45",
    heureWeekend: "18:45",
    preuve: "photos",
    photosMin: 1,
    ordre: 14,
  },
  {
    titre: "Sol de cuisine — fin du service du soir",
    poste: "Plonge et desserts",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "photos",
    photosMin: 1,
    ordre: 15,
  },
  {
    titre: "Filtration de l'huile de friture, couleur et niveau",
    poste: "Frites et sides",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "photos",
    photosMin: 1,
    points: ["Huile filtrée", "Couleur acceptable (sinon changement d'huile)", "Niveau complété"],
    ordre: 16,
  },
  {
    titre: "Toaster, four et siphons",
    consigne: "Plan de nettoyage 03.8.",
    poste: "Plonge et desserts",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "photos",
    photosMin: 2,
    points: ["Toaster nettoyé", "Four nettoyé", "Siphons débouchés et nettoyés"],
    ordre: 17,
  },
  {
    // La machine est en salle et sa manipulation est délicate : manager ou responsable achats.
    titre: "Machine à glace : relevé de température",
    consigne: "Une valeur hors plage : ne rien servir, ne rien jeter, prévenir la manager.",
    poste: "Responsable achats",
    binome: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:40",
    heureWeekend: "23:40",
    preuve: "valeurs",
    valeurs: [{ label: "Cuve de mix de la machine à glace", min: 0, max: 4, unite: "°C" }],
    structurante: true,
    ordre: 17,
  },
  {
    titre: "Machine à glace : cycle de nettoyage du soir",
    consigne: "Plan de nettoyage 03.8. Manipulation délicate : réservée à la manager et à la responsable achats.",
    poste: "Responsable achats",
    binome: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "photos",
    photosMin: 1,
    points: ["Cycle de nettoyage lancé", "Becs de distribution et égouttoir nettoyés", "Extérieur de la machine essuyé"],
    ordre: 17,
  },
  {
    titre: "Déclaration des pertes du service",
    consigne: "Déclarer ce qui a été jeté dans l'écran des pertes : article, quantité, motif.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "aucune",
    ecranLie: "pertes",
    ordre: 18,
  },
  {
    titre: "Fermeture cuisine : produits filmés, étiquetés, datés",
    consigne: "Fiche 03.6 du manuel.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:50",
    heureWeekend: "23:50",
    preuve: "aucune",
    points: ["Viande et boulettes filmées et datées", "Sauces maison filmées et datées", "Crudités taillées filmées et datées", "Chambre froide rangée, rien au sol"],
    ordre: 19,
  },
  {
    titre: "Comptage de fermeture des 5 produits critiques",
    consigne: "Viande, pains, fromage, pommes de terre, poulet : comptage limité aux produits critiques, pour le coût matière du jour.",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "23:00",
    heureWeekend: "23:55",
    preuve: "aucune",
    ecranLie: "comptage",
    famille: "Frais et préparations maison",
    ordre: 20,
  },
  {
    titre: "Relevé final des températures (3 équipements)",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "23:05",
    heureWeekend: "23:55",
    preuve: "valeurs",
    valeurs: [
      { label: "Chambre froide", min: 0, max: 4, unite: "°C" },
      { label: "Frigo viande", min: 0, max: 4, unite: "°C" },
      { label: "Congélateur", min: -25, max: -18, unite: "°C" },
    ],
    structurante: true,
    ordre: 21,
  },
  {
    titre: "Sécurité de fermeture : gaz, plaque, friteuses, toaster, four, frigos, éclairage",
    poste: "Responsable cuisine",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "23:10",
    heureWeekend: "23:59",
    preuve: "aucune",
    points: ["Gaz coupé", "Plaque éteinte", "Friteuses éteintes et couvertes", "Toaster éteint", "Four éteint", "Frigos fermés, températures normales", "Éclairage et climatisation de cuisine éteints"],
    structurante: true,
    ordre: 22,
  },
  {
    titre: "Ménage de fermeture de la salle : tables, sol, sanitaires, vitrine",
    poste: "Ménage et débarrassage",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:45",
    heureWeekend: "23:45",
    preuve: "photos",
    photosMin: 2,
    points: ["Tables nettoyées et chaises relevées", "Sol balayé et lavé", "Sanitaires nettoyés et réapprovisionnés", "Vitrine et comptoir nettoyés", "Consommables réapprovisionnés pour le lendemain"],
    ordre: 23,
  },
  {
    titre: "Fermeture salle : contrôle final",
    consigne: "Après le ménage de fermeture. Photo de la salle et des sanitaires.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "22:55",
    heureWeekend: "23:55",
    preuve: "photos",
    photosMin: 2,
    points: [
      "Salle propre : tables, chaises, sol, vitrine",
      "Sanitaires clients propres et réapprovisionnés",
      "Consommables prêts pour le lendemain",
      "Musique, éclairage et climatisation de salle éteints",
      "Économat fermé à clé, sorties du jour notées",
      "Portes et rideau fermés",
    ],
    ordre: 23,
  },
  {
    titre: "Caisse de fermeture, comptée à deux",
    consigne: "Avec la responsable achats, qui tient la caisse : elle compte, la manager vérifie. Cocher chaque point une fois vérifié, puis saisir les montants.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "23:00",
    heureWeekend: "23:50",
    preuve: "valeurs",
    points: [
      "Resp. achats — Ticket de clôture imprimé : total, espèces, carte",
      "Resp. achats et manager — Espèces comptées à deux, fonds de caisse de demain mis à part",
      "Resp. achats — Total du terminal de paiement égal au montant carte de la caisse",
      "Manager — Annulations et remboursements du jour vérifiés avec la resp. achats",
      "Manager — Écart expliqué, sinon signalé aux propriétaires",
      "Manager — Recette rangée selon la consigne des propriétaires",
    ],
    valeurs: [
      { label: "Total caisse", min: 0, max: null, unite: "DH" },
      { label: "Espèces", min: 0, max: null, unite: "DH" },
      { label: "Carte", min: 0, max: null, unite: "DH" },
      { label: "Manquant", min: null, max: null, unite: "DH" },
    ],
    ordre: 24,
  },
  {
    titre: "Clôture de journée et rapport quotidien",
    consigne:
      "Écran de clôture : CA, nombre de tickets, espèces, carte, manquant, fait marquant. Envoyer le rapport au groupe de la direction. Avant de clôturer, vérifier les points ci-dessous ; l'encadré bleu donne l'info du jour.",
    poste: "Manager",
    recurrence: "chaque_jour_ouvert",
    heureSemaine: "23:15",
    heureWeekend: "23:59",
    delaiRemonteeMin: 120,
    preuve: "aucune",
    points: [
      "Tâches du jour toutes faites, ou la raison notée {restantes}",
      "Pertes du jour déclarées par la cuisine {pertes}",
      "Caisse comptée à deux avec la resp. achats",
      "Ruptures notées pour la commande de demain {ruptures}",
      "Fait marquant écrit : réclamation, incident, panne, bonne nouvelle",
    ],
    ecranLie: "cloture",
    structurante: true,
    ordre: 25,
  },
  {
    titre: "Hebdomadaire : filtres de hotte, intérieur des frigos, étagères et réserve",
    consigne: "Plan de nettoyage 03.8.",
    poste: "Plonge et desserts",
    recurrence: "hebdomadaire",
    joursSemaine: [2],
    heureSemaine: "15:45",
    heureWeekend: "15:45",
    delaiRemonteeMin: 180,
    preuve: "photos",
    photosMin: 3,
    points: ["Filtres de hotte dégraissés", "Intérieur des frigos nettoyé", "Étagères et réserve nettoyées"],
    ordre: 26,
  },
  {
    titre: "Machine à glace : démontage et nettoyage complet",
    consigne: "Plan de nettoyage 03.8 et notice de la machine. Manipulation délicate : réservée à la manager et à la responsable achats.",
    poste: "Responsable achats",
    binome: "Manager",
    recurrence: "hebdomadaire",
    joursSemaine: [2],
    heureSemaine: "15:45",
    heureWeekend: "15:45",
    delaiRemonteeMin: 180,
    preuve: "photos",
    photosMin: 2,
    points: ["Machine vidée et démontée", "Pièces lavées, désinfectées et séchées", "Joints vérifiés", "Machine remontée et testée"],
    ordre: 26,
  },
  {
    titre: "Hebdomadaire : chaises et banquettes",
    poste: "Ménage et débarrassage",
    recurrence: "hebdomadaire",
    joursSemaine: [2],
    heureSemaine: "15:45",
    heureWeekend: "15:45",
    delaiRemonteeMin: 180,
    preuve: "photos",
    photosMin: 1,
    ordre: 27,
  },
  {
    titre: "Mensuel : dégivrage du congélateur, luminaires et hauteurs",
    consigne: "Plan de nettoyage 03.8.",
    poste: "Plonge et desserts",
    recurrence: "mensuelle",
    heureSemaine: "15:45",
    heureWeekend: "15:45",
    delaiRemonteeMin: 240,
    preuve: "photos",
    photosMin: 2,
    points: ["Congélateur dégivré et nettoyé", "Luminaires et hauteurs dépoussiérés"],
    ordre: 28,
  },
  ...COMPTAGES_ECONOMAT,
];

/** Fournisseurs de départ : la section 15 (catalogue) n'étant pas jointe au brief, ces fiches sont « à vérifier ». */
export interface FournisseurInitial {
  nom: string;
  contact?: string;
  joursLivraison: number[];
  heureLimite?: string;
  delaiJours?: number;
  validationRequise?: boolean;
  achatDirect?: boolean;
  statut: "actif" | "a_verifier";
  /** Articles fournis : noms d'articles, avec unité de commande et quantité d'unités de comptage par unité de commande. */
  articles: [string, string, number][];
}

export const FOURNISSEURS: FournisseurInitial[] = [
  {
    nom: "Boucherie (viande)",
    joursLivraison: [1, 2, 3, 4, 5, 6],
    heureLimite: "17:00",
    statut: "a_verifier",
    articles: [["Viande hachée fraîche (80/20)", "kg", 1]],
  },
  {
    nom: "Primeur (fruits et légumes)",
    joursLivraison: [0, 1, 2, 3, 4, 5, 6],
    heureLimite: "18:00",
    statut: "a_verifier",
    articles: [
      ["Salade iceberg", "kg", 1],
      ["Tomates", "kg", 1],
      ["Pommes de terre", "sac de 25 kg", 25],
      ["Oignons", "kg", 1],
      ["Citrons", "kg", 1],
    ],
  },
  {
    nom: "Grossiste épicerie et surgelés",
    joursLivraison: [2, 5],
    heureLimite: "16:00",
    statut: "a_verifier",
    articles: [
      // Acheté et réceptionné au kg (tranches de 20 g : 50 tranches par kg), compté en tranches.
      ["Cheddar en tranches", "kg", 50],
      ["Cheddar râpé", "kg", 1],
      ["Mix soft serve", "L", 1],
      ["Frites de patates douces surgelées", "carton de 10 kg", 10],
      ["Chicken tenders surgelés", "carton de 5 kg", 5],
      ["Mayonnaise", "seau de 5 kg", 5],
      ["Ketchup Heinz", "bidon de 5 kg", 5],
      ["Moutarde américaine", "kg", 1],
      ["Cornichons", "seau de 5 kg", 5],
      ["Parmesan râpé", "kg", 1],
      ["Crispy onions", "kg", 1],
      ["Sauce fromage", "kg", 1],
      ["Nutella", "kg", 1],
      ["Miel", "kg", 1],
      ["Sauce BBQ", "kg", 1],
      ["Sel", "kg", 1],
      ["Poivre noir", "kg", 1],
      ["Maïzena", "kg", 1],
      ["Sucre blanc", "sac de 50 kg", 50],
      ["Sucre roux", "kg", 1],
      ["Farine", "sac de 50 kg", 50],
      ["Chocolat noir", "kg", 1],
      ["Œufs", "plateau de 30", 30],
      ["Beurre", "kg", 1],
      ["Glutamate", "kg", 1],
      ["Paprika", "kg", 1],
      ["Oignon en poudre", "kg", 1],
      ["Huile de friture", "bidon", 1],
      ["Coca Cola", "pack de 24", 24],
      ["Coca Zero", "pack de 24", 24],
      ["Sprite", "pack de 24", 24],
      ["Hawai", "pack de 24", 24],
      ["Eau", "pack de 12", 12],
      ["Oulmes", "pack de 12", 12],
      ["Jalapeños", "kg", 1],
      ["Bacon", "kg", 1],
    ],
  },
  {
    nom: "Emballages et stickers",
    joursLivraison: [3],
    heureLimite: "12:00",
    delaiJours: 2,
    validationRequise: true,
    statut: "a_verifier",
    articles: [
      // Les emballages se comptent en paquets : quantité de paquets par unité de commande.
      ["Boîte burger", "carton de 500", 10],
      ["Barquette frites", "carton de 500", 10],
      ["Sac papier", "paquet de 250", 1],
      ["Gobelet 33 cl", "carton de 1000", 20],
      ["Stickers", "rouleau de 500", 1],
    ],
  },
  {
    nom: "Tenues",
    joursLivraison: [],
    delaiJours: 7,
    validationRequise: true,
    statut: "a_verifier",
    articles: [
      ["T-shirt Easy Burger", "unité", 1],
      ["Tablier", "unité", 1],
    ],
  },
  {
    nom: "Achat direct",
    contact: "Achat de dépannage payé en espèces",
    joursLivraison: [0, 1, 2, 3, 4, 5, 6],
    achatDirect: true,
    statut: "actif",
    articles: [],
  },
];

/** Articles hors moteur (emballages, consommables, entretien, tenues, matériel) : stock minimum et cible fixes. */
export const ARTICLES_HORS_VENTES: { nom: string; famille: string; nature: "emballage" | "consommable" | "tenue" | "materiel"; unite: string; stockMinimum: number; stockCible: number; structurant?: boolean }[] = [
  // Emballages comptés en paquets (taille des paquets à confirmer), pas à l'unité.
  { nom: "Boîte burger", famille: "Emballages et stickers", nature: "emballage", unite: "paquet de 50", stockMinimum: 30, stockCible: 80, structurant: true },
  { nom: "Barquette frites", famille: "Emballages et stickers", nature: "emballage", unite: "paquet de 50", stockMinimum: 30, stockCible: 80, structurant: true },
  { nom: "Sac papier", famille: "Emballages et stickers", nature: "emballage", unite: "paquet de 250", stockMinimum: 2, stockCible: 6 },
  { nom: "Gobelet 33 cl", famille: "Emballages et stickers", nature: "emballage", unite: "paquet de 50", stockMinimum: 20, stockCible: 60 },
  { nom: "Stickers", famille: "Emballages et stickers", nature: "emballage", unite: "rouleau de 500", stockMinimum: 1, stockCible: 4 },
  { nom: "Serviettes", famille: "Consommables de salle", nature: "consommable", unite: "paquet", stockMinimum: 10, stockCible: 40 },
  { nom: "Couverts jetables", famille: "Consommables de salle", nature: "consommable", unite: "paquet", stockMinimum: 5, stockCible: 20 },
  { nom: "Assiettes", famille: "Consommables de salle", nature: "consommable", unite: "paquet de 50", stockMinimum: 2, stockCible: 6 },
  { nom: "Dégraissant", famille: "Entretien et hygiène", nature: "consommable", unite: "bidon", stockMinimum: 2, stockCible: 6 },
  { nom: "Gants jetables", famille: "Entretien et hygiène", nature: "consommable", unite: "boîte", stockMinimum: 5, stockCible: 20 },
  { nom: "Sacs poubelle", famille: "Entretien et hygiène", nature: "consommable", unite: "rouleau", stockMinimum: 5, stockCible: 20 },
  { nom: "T-shirt Easy Burger", famille: "Tenues", nature: "tenue", unite: "unité", stockMinimum: 10, stockCible: 30 },
  { nom: "Tablier", famille: "Tenues", nature: "tenue", unite: "unité", stockMinimum: 10, stockCible: 25 },
  { nom: "Spatule", famille: "Petit matériel", nature: "materiel", unite: "unité", stockMinimum: 4, stockCible: 8 },
  { nom: "Bac gastro", famille: "Petit matériel", nature: "materiel", unite: "unité", stockMinimum: 20, stockCible: 40 },
  { nom: "Pince", famille: "Petit matériel", nature: "materiel", unite: "unité", stockMinimum: 6, stockCible: 12 },
];
