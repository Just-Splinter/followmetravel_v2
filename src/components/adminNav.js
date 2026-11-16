// Navigation du back-office : une seule définition pour la sidebar, le fil
// d'Ariane de la barre du haut et la palette de recherche (⌘K).
import {
  Mail, Settings, LayoutDashboard, Plane, ClipboardList, Hotel, Users,
  CalendarDays, Wallet, KanbanSquare, BellRing, UserCog, ScrollText, SearchCheck, Megaphone, Send, Moon, MessageCircle,
} from "lucide-react";

const ALL = ["admin", "agent", "accounting"];
const EDITORS = ["admin", "agent"];
const ADMIN = ["admin"];

// `create` : action principale de la page, affichée dans la barre du haut.
// La page l'ouvre quand l'URL porte ?new=1.
const NEW_RESERVATION = { label: "Nouvelle réservation", to: "/dashboard/reservations?new=1", roles: ALL };

export const NAV_GROUPS = [
  {
    label: "Principal",
    items: [
      { to: "/dashboard/home", icon: LayoutDashboard, label: "Tableau de bord", roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/reservations", icon: ClipboardList, label: "Réservations", badge: true, roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/planning", icon: CalendarDays, label: "Planning des départs", roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/echeancier", icon: Wallet, label: "Échéancier", roles: ALL },
      { to: "/dashboard/pipeline", icon: KanbanSquare, label: "Pipeline", roles: ALL, create: NEW_RESERVATION },
      { to: "/dashboard/clients", icon: Users, label: "Clients", roles: ALL, create: { label: "Ajouter un client", to: "/dashboard/clients?new=1", roles: ALL } },
      { to: "/dashboard/relances", icon: BellRing, label: "Relances", roles: ALL },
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
    label: "Configuration",
    items: [
      { to: "/dashboard/settings", icon: Settings, label: "Paramètres", roles: EDITORS },
      { to: "/dashboard/seo", icon: SearchCheck, label: "SEO", roles: EDITORS },
      { to: "/dashboard/reseaux", icon: Megaphone, label: "Réseaux", roles: EDITORS, create: { label: "Nouveau post", to: "/dashboard/reseaux?new=1", roles: EDITORS } },
      { to: "/dashboard/push", icon: Send, label: "Notifications push", roles: EDITORS, create: { label: "Nouvelle campagne", to: "/dashboard/push?new=1", roles: EDITORS } },
      { to: "/dashboard/mail", icon: Mail, label: "Mail Manager", roles: ADMIN },
      { to: "/dashboard/equipe", icon: UserCog, label: "Équipe & accès", roles: ADMIN, create: { label: "Inviter un membre", to: "/dashboard/equipe?new=1", roles: ADMIN } },
      { to: "/dashboard/journal", icon: ScrollText, label: "Journal d'activité", roles: ADMIN },
    ],
  },
];

// Entrées du compte (bas de la sidebar), hors groupes repliables : fil
// d'Ariane et palette ⌘K.
export const ACCOUNT_GROUP = {
  label: "Mon compte",
  items: [{ to: "/dashboard/notifications", icon: BellRing, label: "Mes notifications", roles: ALL }],
};

/** Groupe et entrée correspondant à un chemin (/dashboard/packages/123 → Packages). */
export function findNav(pathname) {
  for (const group of [...NAV_GROUPS, ACCOUNT_GROUP]) {
    for (const item of group.items) {
      if (pathname === item.to || pathname.startsWith(item.to + "/")) return { group, item };
    }
  }
  return null;
}

export const ROLE_LABELS = { admin: "Administrateur", agent: "Conseiller", accounting: "Comptable" };
