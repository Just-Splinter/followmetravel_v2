// Navigation du back-office en deux modes (docs/rapports/dashboard-deux-modes.html) :
//   • Admin   (/dashboard/…) : la gestion d'Asfari Voyage au quotidien, ouvert par défaut ;
//   • Console (/console/…)   : la configuration de la plateforme, réservée au gérant.
// Une seule définition pour la sidebar, le fil d'Ariane, le bouton « Créer » de la
// barre du haut et la palette de recherche (⌘K).
import {
  Mail, Settings, LayoutDashboard, Plane, ClipboardList, Hotel, Users, CalendarDays, Wallet, KanbanSquare,
  BellRing, UserCog, ScrollText, SearchCheck, Megaphone, Send, Moon, MessageCircle, LineChart, Newspaper,
  Rocket, Building2, CreditCard, Smartphone, KeyRound, Bot, Share2, MailCheck, Target, Globe2, MessageSquareWarning, Plug, Link2,
} from "lucide-react";

const ALL = ["admin", "agent", "accounting"];
const EDITORS = ["admin", "agent"];
const ADMIN = ["admin"];

export const MODES = {
  admin: { key: "admin", label: "Admin", hint: "Gestion d'Asfari Voyage", home: "/dashboard/home" },
  console: { key: "console", label: "Console", hint: "Configuration de la plateforme", home: "/console/mise-en-route", roles: ADMIN },
};

// `create` : action principale de la page, affichée dans la barre du haut.
// La page l'ouvre quand l'URL porte ?new=1.
const NEW_RESERVATION = { label: "Nouvelle réservation", to: "/dashboard/reservations?new=1", roles: ALL };

/** Mode Admin : groupes de deux niveaux au plus ; le premier groupe n'a pas de titre. */
export const ADMIN_GROUPS = [
  {
    label: "",
    items: [
      { to: "/dashboard/home", icon: LayoutDashboard, label: "Aujourd'hui", roles: ALL, create: NEW_RESERVATION },
    ],
  },
  {
    label: "Ventes",
    items: [
      { to: "/dashboard/reservations", icon: ClipboardList, label: "Réservations", badge: true, roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/pipeline", icon: KanbanSquare, label: "Pipeline", roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/clients", icon: Users, label: "Clients", roles: ALL, create: { label: "Ajouter un client", to: "/dashboard/clients?new=1", roles: ALL } },
      { to: "/dashboard/relances", icon: BellRing, label: "Relances", roles: ALL },
    ],
  },
  {
    label: "Opérations",
    items: [
      { to: "/dashboard/planning", icon: CalendarDays, label: "Planning des départs", roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/echeancier", icon: Wallet, label: "Échéancier", roles: ALL },
    ],
  },
  {
    label: "Messages",
    items: [
      { to: "/dashboard/whatsapp", icon: MessageCircle, label: "WhatsApp", roles: EDITORS },
    ],
  },
  {
    label: "Catalogue",
    items: [
      { to: "/dashboard/packages", icon: Plane, label: "Packages", roles: EDITORS, create: { label: "Nouveau package", to: "/dashboard/packages?new=1", roles: EDITORS } },
      { to: "/dashboard/omra", icon: Moon, label: "Omra", roles: EDITORS, create: { label: "Nouveau programme Omra", to: "/dashboard/omra?new=1", roles: EDITORS } },
      { to: "/dashboard/hotel", icon: Hotel, label: "Hôtels", roles: EDITORS, create: { label: "Nouvel hôtel", to: "/dashboard/hotel?new=1", roles: EDITORS } },
    ],
  },
  {
    // Follow Me Traveller (traveller/, followmetravel.ma) : règles d'entrée et signalements des voyageurs.
    label: "Follow Me Traveller",
    items: [
      { to: "/dashboard/traveller/pays", icon: Globe2, label: "Pays & visas", roles: EDITORS, create: { label: "Nouveau pays", to: "/dashboard/traveller/pays?new=1", roles: EDITORS } },
      { to: "/dashboard/traveller/signalements", icon: MessageSquareWarning, label: "Signalements", roles: EDITORS },
      { to: "/dashboard/traveller/mapping", icon: Link2, label: "À mapper (fournisseurs)", roles: EDITORS },
    ],
  },
  {
    label: "Marketing",
    items: [
      { to: "/dashboard/contenu", icon: Newspaper, label: "Contenu du site", roles: EDITORS },
      { to: "/dashboard/reseaux", icon: Megaphone, label: "Publications", roles: EDITORS, create: { label: "Nouveau post", to: "/dashboard/reseaux?new=1", roles: EDITORS } },
      { to: "/dashboard/push", icon: Send, label: "Campagnes push", roles: EDITORS, create: { label: "Nouvelle campagne", to: "/dashboard/push?new=1", roles: EDITORS } },
      { to: "/dashboard/seo", icon: SearchCheck, label: "Propositions SEO", roles: EDITORS },
      { to: "/dashboard/ads", icon: Target, label: "Publicité Meta", roles: ADMIN },
    ],
  },
  {
    label: "Analyse",
    items: [
      { to: "/dashboard/analyse", icon: LineChart, label: "Trafic et conversion", roles: ALL },
    ],
  },
];

/** Mode Console : panneaux de configuration, réservés au gérant (rôle admin). */
export const CONSOLE_GROUPS = [
  {
    label: "",
    items: [
      { to: "/console/mise-en-route", icon: Rocket, label: "Mise en route", roles: ADMIN },
    ],
  },
  {
    label: "Agence",
    items: [
      { to: "/console/agence", icon: Building2, label: "Fiche agence", roles: ADMIN },
      { to: "/console/reservation", icon: CreditCard, label: "Réservation et paiement", roles: ADMIN },
      { to: "/console/application", icon: Smartphone, label: "Application mobile", roles: ADMIN },
    ],
  },
  {
    label: "Canaux",
    items: [
      { to: "/console/whatsapp", icon: MessageCircle, label: "WhatsApp", roles: ADMIN },
      { to: "/console/emails", icon: Mail, label: "Modèles d'e-mails", roles: ADMIN },
      { to: "/console/envois-email", icon: MailCheck, label: "Envois d'e-mails", roles: ADMIN },
      { to: "/console/push", icon: Send, label: "Notifications push", roles: ADMIN },
      { to: "/console/reseaux", icon: Share2, label: "Réseaux sociaux", roles: ADMIN },
    ],
  },
  {
    // Follow Me Traveller (revente) : connecteurs, accès, mapping et marges.
    label: "Follow Me Traveller",
    items: [
      { to: "/console/fournisseurs", icon: Plug, label: "Fournisseurs", roles: ADMIN },
    ],
  },
  {
    label: "Assistant IA",
    items: [
      { to: "/console/ia", icon: KeyRound, label: "Clés et modèles", roles: ADMIN },
      { to: "/console/agent", icon: Bot, label: "Agent WhatsApp et chat", roles: ADMIN },
    ],
  },
  {
    label: "Site public",
    items: [
      { to: "/console/referencement", icon: Settings, label: "Référencement", roles: ADMIN },
    ],
  },
  {
    label: "Équipe et sécurité",
    items: [
      { to: "/console/equipe", icon: UserCog, label: "Comptes et accès", roles: ADMIN, create: { label: "Inviter un membre", to: "/console/equipe?new=1", roles: ADMIN } },
      { to: "/console/journal", icon: ScrollText, label: "Journal d'activité", roles: ADMIN },
    ],
  },
];

/** Compatibilité : groupes du mode Admin. */
export const NAV_GROUPS = ADMIN_GROUPS;

// Entrées du compte (bas de la sidebar), hors groupes : fil d'Ariane et palette ⌘K.
export const ACCOUNT_GROUP = {
  label: "Mon compte",
  items: [{ to: "/dashboard/notifications", icon: BellRing, label: "Mes notifications", roles: ALL }],
};

/** Mode d'un chemin : /console/… → console, le reste → admin. */
export const modeOf = (pathname = "") => (pathname === "/console" || pathname.startsWith("/console/") ? "console" : "admin");

export const groupsOf = (mode) => (mode === "console" ? CONSOLE_GROUPS : ADMIN_GROUPS);

/** Toutes les entrées, avec leur mode et leur groupe (palette ⌘K). */
export function allNavItems() {
  const out = [];
  for (const mode of ["admin", "console"]) {
    for (const g of groupsOf(mode)) for (const item of g.items) out.push({ ...item, mode, group: g.label || MODES[mode].label });
  }
  for (const item of ACCOUNT_GROUP.items) out.push({ ...item, mode: "admin", group: ACCOUNT_GROUP.label });
  return out;
}

/** Groupe et entrée correspondant à un chemin (/dashboard/packages/123 → Packages). */
export function findNav(pathname) {
  const mode = modeOf(pathname);
  for (const group of [...groupsOf(mode), ACCOUNT_GROUP]) {
    for (const item of group.items) {
      if (pathname === item.to || pathname.startsWith(item.to + "/")) return { mode, group, item };
    }
  }
  return null;
}

// Anciennes adresses → nouvelle place (favoris, liens internes, e-mails de l'équipe).
// Onglet ou rubrique passé à une page de l'autre mode : redirigé par <TabGate>.
export const LEGACY = {
  whatsapp: { automatisations: "/console/whatsapp", templates: "/console/whatsapp", agent: "/console/agent" },
  reseaux: { connexions: "/console/reseaux", plan: "/console/reseaux" },
  seo: { pages: "/console/referencement", indexation: "/console/referencement" },
  home: { overview: "/dashboard/analyse", traffic: "/dashboard/analyse", conversion: "/dashboard/analyse", content: "/dashboard/analyse", events: "/dashboard/analyse", sessions: "/dashboard/analyse" },
  // Paramètres (?rubrique=…) : réglages en Console, contenu du site en Admin › Marketing.
  settings: {
    agency: "/console/agence", notifications: "/console/envois-email", push: "/console/push", integrations: "/console/ia",
    contact: "/dashboard/contenu", team: "/dashboard/contenu", hero: "/dashboard/contenu", destinations: "/dashboard/contenu",
    adventures: "/dashboard/contenu", testimonials: "/dashboard/contenu",
  },
};

/** Onglets de la Console demandés par un lien Admin, et l'inverse (clé : page de la Console). */
export const CONSOLE_ELSEWHERE = {
  whatsapp: { inbox: "/dashboard/whatsapp", contacts: "/dashboard/whatsapp", stats: "/dashboard/whatsapp", agent: "/console/agent" },
  reseaux: { posts: "/dashboard/reseaux", mesure: "/dashboard/reseaux" },
  referencement: { agent: "/dashboard/seo" },
};

/**
 * Page où mène vraiment une adresse (sans ses paramètres) : un onglet rangé dans l'autre
 * mode (/dashboard/seo?tab=indexation → /console/referencement) ou l'ancienne page
 * Paramètres sont redirigés par <TabGate> / <SettingsMoved>.
 */
export function resolvedPath(path = "") {
  const [pathname, query = ""] = String(path).split("?");
  const m = pathname.match(/^\/(dashboard|console)\/([^/]+)\/?$/);
  if (!m) return pathname;
  const params = new URLSearchParams(query.split("#")[0]);
  if (m[1] === "dashboard" && m[2] === "settings") return LEGACY.settings[params.get("rubrique")] || "/console/agence";
  const map = (m[1] === "dashboard" ? LEGACY : CONSOLE_ELSEWHERE)[m[2]];
  const key = params.get("tab");
  return (map && key && map[key]) || pathname;
}

/** Onglets / rubriques par place (chaque page mixte n'affiche que les siens). */
export const TABS_OF = {
  adminWhatsapp: ["inbox", "contacts", "stats"],
  consoleWhatsapp: ["automatisations", "templates"],
  consoleAgent: ["agent"],
  adminReseaux: ["posts", "mesure"],
  consoleReseaux: ["connexions", "plan"],
  adminSeo: ["agent"],
  consoleSeo: ["pages", "indexation"],
  adminHome: ["business"],
  adminAnalyse: ["overview", "traffic", "conversion", "content", "events", "sessions"],
  adminContenu: ["hero", "destinations", "adventures", "testimonials", "contact", "team"],
  // Fiche agence (AgencySettingsManager) en trois panneaux.
  agencyMain: ["coords", "launch", "legal", "cgv", "stats"],
  agencyBooking: ["booking", "payment", "cancel", "travelers"],
  agencyMobile: ["mobile"],
};


// Dernier écran ouvert dans chaque mode : le sélecteur Admin / Console et ⌘, y reviennent
// (« Restore the most recently viewed pane », HIG › Settings).
const LAST_KEY = (mode) => `adm-last-${mode}`;

export function rememberPath(pathname, search = "") {
  // Adresse redirigée (ancien lien, onglet de l'autre mode) : on retiendra la page d'arrivée.
  if (resolvedPath(pathname + search) !== pathname) return;
  try {
    localStorage.setItem(LAST_KEY(modeOf(pathname)), pathname + search);
  } catch {
    /* stockage indisponible : on retombe sur l'accueil du mode */
  }
}

export function lastPathOf(mode) {
  try {
    const p = localStorage.getItem(LAST_KEY(mode));
    // Une adresse qui renverrait vers l'autre mode bloquerait le sélecteur Admin / Console.
    if (p && modeOf(p.split("?")[0]) === mode && modeOf(resolvedPath(p)) === mode) return p;
  } catch {
    /* idem */
  }
  return MODES[mode].home;
}

export const ROLE_LABELS = { admin: "Administrateur", agent: "Conseiller", accounting: "Comptable" };
