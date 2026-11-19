import { fromB64url, isP256PublicKey } from "./push.crypto";
import type { Role } from "../collections/policies";

/**
 * Notifications push — fonctions pures (testées dans api/test/push.test.ts) :
 * catalogue des événements de l'équipe, contenu des notifications (jamais
 * de donnée sensible sur un écran verrouillé), ciblage, validation des
 * abonnements, interprétation des réponses des services push.
 */

/* ── Catalogue des événements de l'équipe ─────────────────────────────── */

export type StaffEvent =
  | "reservation_new"
  | "lead_new"
  | "client_message"
  | "payment_recorded"
  | "installment_overdue"
  | "reservation_cancelled"
  | "reservation_validated"
  | "social_post_pending"
  | "social_publish_failed"
  | "social_drafts_ready"
  | "wa_message_new"
  | "wa_handoff"
  | "wa_sla_breach"
  | "wa_template_rejected"
  | "wa_quality_drop"
  | "wa_link_down"
  | "approval_requested"
  | "omra_visa_refused"
  | "trip_incident"
  | "dossier_assigned"
  | "prereservation_overdue"
  | "payment_proof_received";

export interface StaffEventDef {
  key: StaffEvent;
  label: string;
  description: string;
  group: "Réservations" | "Clients" | "Paiements" | "Réseaux" | "WhatsApp et chat";
  /**
   * live : branché côté serveur ; soon : listé dans les préférences mais pas
   * encore déclenché (le module concerné appellera PushService.notifyStaff).
   */
  status: "live" | "soon";
  /** Rôles pour lesquels l'événement est activé par défaut (sans préférence enregistrée). */
  defaultRoles: readonly Role[];
  /** L'option « seulement mes dossiers » a un sens (événement lié à un dossier). */
  scoped: boolean;
  urgency: Urgency;
  /** Durée de conservation par le service push si l'appareil est éteint (secondes). */
  ttl: number;
}

const DAY = 86_400;
const ALL: readonly Role[] = ["admin", "agent", "accounting"];
const SALES: readonly Role[] = ["admin", "agent"];
const MONEY: readonly Role[] = ["admin", "accounting"];

export const STAFF_EVENTS: readonly StaffEventDef[] = [
  { key: "reservation_new", label: "Nouvelle réservation", description: "Réservation en ligne sur le site, ou créée dans le dashboard par un autre membre.", group: "Réservations", status: "live", defaultRoles: ALL, scoped: true, urgency: "high", ttl: DAY },
  { key: "reservation_cancelled", label: "Réservation annulée par le client", description: "Le client a annulé depuis son espace.", group: "Réservations", status: "live", defaultRoles: ALL, scoped: true, urgency: "high", ttl: DAY },
  { key: "reservation_validated", label: "Fiche validée par le client", description: "Le client a validé sa fiche de réservation et les conditions de vente.", group: "Réservations", status: "live", defaultRoles: SALES, scoped: true, urgency: "normal", ttl: DAY },
  { key: "lead_new", label: "Demande de devis ou de contact", description: "Formulaire « voyage sur mesure » ou page contact du site.", group: "Clients", status: "live", defaultRoles: SALES, scoped: false, urgency: "high", ttl: DAY },
  { key: "client_message", label: "Message d'un client", description: "Message WhatsApp ou chat du site d'un client qui a un dossier.", group: "Clients", status: "live", defaultRoles: SALES, scoped: true, urgency: "high", ttl: DAY },
  { key: "payment_recorded", label: "Paiement enregistré", description: "Un membre enregistre un paiement sur un dossier.", group: "Paiements", status: "live", defaultRoles: MONEY, scoped: true, urgency: "normal", ttl: DAY },
  { key: "installment_overdue", label: "Échéance en retard", description: "Détectée chaque matin par la tâche des relances.", group: "Paiements", status: "live", defaultRoles: MONEY, scoped: true, urgency: "normal", ttl: 2 * DAY },
  { key: "social_post_pending", label: "Post à valider", description: "Un post du module Réseaux attend une validation.", group: "Réseaux", status: "live", defaultRoles: ["admin"], scoped: false, urgency: "normal", ttl: DAY },
  { key: "social_publish_failed", label: "Publication en échec", description: "Une publication programmée n'a pas pu partir.", group: "Réseaux", status: "live", defaultRoles: ["admin"], scoped: false, urgency: "high", ttl: DAY },
  { key: "wa_message_new", label: "Nouveau message (WhatsApp / chat)", description: "Nouvelle conversation, ou réponse de l'assistant à valider.", group: "WhatsApp et chat", status: "live", defaultRoles: SALES, scoped: true, urgency: "high", ttl: DAY },
  { key: "wa_handoff", label: "Conversation transférée à un conseiller", description: "L'assistant passe la main (réclamation, Omra, prix non vérifié, demande du client…).", group: "WhatsApp et chat", status: "live", defaultRoles: SALES, scoped: true, urgency: "high", ttl: DAY },
  { key: "wa_sla_breach", label: "Client sans réponse", description: "Un message attend une réponse depuis plus que le délai fixé (heures d'ouverture).", group: "WhatsApp et chat", status: "live", defaultRoles: SALES, scoped: true, urgency: "high", ttl: DAY },
  { key: "wa_template_rejected", label: "Modèle WhatsApp refusé", description: "Meta a refusé ou désactivé un modèle de message.", group: "WhatsApp et chat", status: "live", defaultRoles: ["admin"], scoped: false, urgency: "normal", ttl: 2 * DAY },
  { key: "wa_quality_drop", label: "Qualité WhatsApp en baisse", description: "La note de qualité d'un modèle passe au rouge (risque de pause par Meta).", group: "WhatsApp et chat", status: "live", defaultRoles: ["admin"], scoped: false, urgency: "normal", ttl: 2 * DAY },
  { key: "wa_link_down", label: "WhatsApp Web suspendu", description: "Téléphone de l'agence déconnecté, numéro restreint ou envois en échec : les messages WhatsApp Web sont suspendus.", group: "WhatsApp et chat", status: "live", defaultRoles: ["admin"], scoped: false, urgency: "high", ttl: DAY },
  { key: "approval_requested", label: "Demande à valider (remise, annulation)", description: "Un conseiller demande une remise au-delà de son plafond ou une annulation (application mobile).", group: "Réservations", status: "live", defaultRoles: ["admin"], scoped: false, urgency: "high", ttl: DAY },
  { key: "omra_visa_refused", label: "Visa Omra refusé", description: "Le visa d'un pèlerin est refusé : dossier signalé (application mobile).", group: "Réservations", status: "live", defaultRoles: SALES, scoped: true, urgency: "high", ttl: DAY },
  { key: "trip_incident", label: "Incident en voyage", description: "Un incident est signalé sur un groupe en voyage (vol, bagage, santé, hôtel).", group: "Réservations", status: "live", defaultRoles: SALES, scoped: false, urgency: "high", ttl: DAY },
  { key: "prereservation_overdue", label: "Pré-réservation en attente", description: "Une pré-réservation du site attend une offre au-delà du délai d'alerte (heures d'ouverture).", group: "Réservations", status: "live", defaultRoles: SALES, scoped: true, urgency: "high", ttl: DAY },
  { key: "payment_proof_received", label: "Reçu de paiement à vérifier", description: "Un client dépose le reçu de son acompte dans son dossier en ligne.", group: "Paiements", status: "live", defaultRoles: ALL, scoped: true, urgency: "high", ttl: DAY },
  { key: "dossier_assigned", label: "Dossier ou conversation confié", description: "Le gérant vous confie un dossier ou une conversation.", group: "Clients", status: "live", defaultRoles: ALL, scoped: false, urgency: "normal", ttl: 2 * DAY },
  { key: "social_drafts_ready", label: "Posts proposés à valider", description: "L'Agent Réseaux a préparé les brouillons de la semaine (lancement automatique) : à relire, modifier et soumettre.", group: "Réseaux", status: "live", defaultRoles: SALES, scoped: false, urgency: "normal", ttl: 2 * DAY },
];

export const isStaffEvent = (v: unknown): v is StaffEvent => STAFF_EVENTS.some((e) => e.key === v);
export const eventDef = (key: StaffEvent) => STAFF_EVENTS.find((e) => e.key === key)!;

/**
 * Données d'un événement. Seuls des champs non sensibles servent au texte
 * affiché (destination, nombre de voyageurs, référence du dossier, date) :
 * jamais de nom de client, d'email, de téléphone, de passeport ni de montant.
 */
export interface StaffEventPayload {
  /** Dossier concerné (lien /dashboard/reservations?open=…). */
  reservationId?: string | null;
  /** Conseiller assigné au dossier (option « seulement mes dossiers »). */
  assignedTo?: string | null;
  /** Membre à l'origine de l'événement : il n'est pas notifié de sa propre action. */
  actorId?: string | null;
  ref?: string | null;
  packageTitle?: string | null;
  pax?: number | null;
  /** Date de départ AAAA-MM-JJ. */
  travelStart?: string | null;
  source?: "site" | "dashboard" | null;
  /** lead_new */
  leadKind?: "quote" | "contact" | null;
  /** lead_new : fiche client (prospect) créée ou complétée. */
  clientId?: string | null;
  /** approval_requested : remise ou annulation. */
  requestKind?: "discount" | "cancel" | null;
  /** trip_incident : type d'incident ; départ (AAAA-MM-JJ). */
  incidentKind?: string | null;
  packageId?: string | null;
  /** dossier_assigned : conversation ou dossier. */
  assignKind?: "dossier" | "conversation" | null;
  /** Membres visés explicitement (ex. le nouveau responsable) : seuls eux, selon leurs préférences. */
  recipients?: string[] | null;
  destination?: string | null;
  travelers?: string | null;
  /** installment_overdue */
  installmentLabel?: string | null;
  daysLate?: number | null;
  /** payment_recorded : dossier entièrement réglé. */
  settled?: boolean | null;
  /** Réseaux */
  postId?: string | null;
  postTitle?: string | null;
  network?: string | null;
  /** social_drafts_ready : nombre de brouillons proposés. */
  count?: number | null;
  /** WhatsApp et chat : conversation, canal, motif (jamais le texte du client). */
  conversationId?: string | null;
  channel?: "whatsapp" | "web" | null;
  reason?: string | null;
  templateName?: string | null;
  minutes?: number | null;
  /** Un même événement (même clé) n'est notifié qu'une fois. */
  dedupeKey?: string | null;
}

export interface NotificationContent {
  title: string;
  body: string;
  /** Chemin du dashboard ouvert au clic. */
  url: string;
  /** Regroupement sur l'appareil (une notification remplace la précédente du même tag). */
  tag: string;
}

const clip = (v: unknown, n: number) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};
/** Texte libre → nettoyé (scrub) puis raccourci : jamais un numéro coupé en deux. */
const safe = (v: unknown, n: number) => clip(scrub(String(v ?? "")), n);
const frDate = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split("-").reverse().slice(0, 2).join("/") : "");
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** Retire ce qui ressemble à une donnée personnelle (email, téléphone, montant) d'un texte libre. */
export function scrub(text: string): string {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "…")
    .replace(/\+?\d[\d\s.-]{7,}\d/g, "…")
    .replace(/\b\d[\d\s.,]*\s?(?:DH|MAD|dhs?|€|EUR|\$)/gi, "…");
}

const reservationUrl = (id?: string | null) => (id ? `/dashboard/reservations?open=${encodeURIComponent(id)}` : "/dashboard/reservations");

/** Texte de la notification d'un événement de l'équipe. */
export function buildStaffNotification(event: StaffEvent, p: StaffEventPayload): NotificationContent {
  const trip = safe(p.packageTitle, 60) || "Voyage";
  const pax = Number(p.pax) > 0 ? plural(Number(p.pax), "voyageur", "voyageurs") : "";
  const ref = clip(p.ref, 24);
  const dossier = ref ? `dossier ${ref}` : "";
  const tag = `${event}:${p.conversationId || p.reservationId || p.postId || p.dedupeKey || Date.now()}`;
  const conv = p.conversationId ? `/dashboard/whatsapp?c=${encodeURIComponent(p.conversationId)}` : "/dashboard/whatsapp";
  const via = p.channel === "web" ? "chat du site" : "WhatsApp";

  switch (event) {
    case "reservation_new":
      return {
        title: p.source === "dashboard" ? "Nouvelle réservation (dashboard)" : "Nouvelle réservation",
        body: join(trip, pax, p.travelStart && `départ le ${frDate(p.travelStart)}`),
        url: reservationUrl(p.reservationId),
        tag,
      };
    case "reservation_cancelled":
      return { title: "Réservation annulée par le client", body: join(trip, pax, dossier), url: reservationUrl(p.reservationId), tag };
    case "reservation_validated":
      return { title: "Fiche validée par le client", body: join(trip, dossier), url: reservationUrl(p.reservationId), tag };
    case "payment_recorded":
      return {
        title: p.settled ? "Paiement enregistré — dossier soldé" : "Paiement enregistré",
        body: join(trip, dossier),
        url: reservationUrl(p.reservationId),
        tag,
      };
    case "installment_overdue": {
      const late = Number(p.daysLate) > 0 ? `en retard de ${plural(Number(p.daysLate), "jour", "jours")}` : "en retard";
      return {
        title: "Échéance en retard",
        body: join(trip, `${safe(p.installmentLabel, 30) || "Échéance"} ${late}`, dossier),
        url: reservationUrl(p.reservationId),
        tag,
      };
    }
    case "lead_new": {
      const quote = p.leadKind === "quote";
      const dest = safe(p.destination, 50);
      const travelers = safe(p.travelers, 20);
      return {
        title: quote ? "Nouvelle demande de devis" : "Nouveau message de contact",
        body: quote
          ? join(dest || "Voyage sur mesure", travelers && `${travelers}${/^\d+$/.test(travelers) ? ` voyageur${Number(travelers) > 1 ? "s" : ""}` : ""}`) || "Voyage sur mesure"
          : "Depuis le formulaire de contact du site",
        url: p.clientId ? `/dashboard/clients?open=${encodeURIComponent(p.clientId)}` : "/dashboard/clients",
        tag,
      };
    }
    case "omra_visa_refused":
      return { title: "Visa Omra refusé", body: join(trip, dossier) || "Un pèlerin est concerné", url: reservationUrl(p.reservationId), tag };
    case "trip_incident":
      return {
        title: "Incident en voyage",
        body: join(trip, safe(INCIDENT_LABELS[String(p.incidentKind)] ?? p.reason, 40), p.travelStart && `départ du ${frDate(p.travelStart)}`) || "Un groupe signale un incident",
        url: p.packageId && p.travelStart ? `/dashboard/departures?packageId=${encodeURIComponent(p.packageId)}&from=${p.travelStart}` : "/dashboard/planning",
        tag,
      };
    case "prereservation_overdue":
      return { title: "Pré-réservation en attente", body: join(trip, pax, dossier) || "Une demande attend une offre", url: reservationUrl(p.reservationId), tag };
    case "payment_proof_received":
      return { title: "Reçu de paiement à vérifier", body: join(trip, dossier) || "Un client a déposé un reçu", url: reservationUrl(p.reservationId), tag };
    case "dossier_assigned":
      return {
        title: p.assignKind === "conversation" ? "Conversation qui vous est confiée" : "Dossier qui vous est confié",
        body: join(trip, dossier) || "Ouvrir pour le reprendre",
        url: p.assignKind === "conversation" ? conv : reservationUrl(p.reservationId),
        tag,
      };
    case "approval_requested":
      return {
        title: p.requestKind === "cancel" ? "Annulation à valider" : "Remise à valider",
        body: join(trip, dossier) || "Une demande attend votre validation",
        url: reservationUrl(p.reservationId),
        tag,
      };
    case "client_message":
      return { title: `Message d'un client (${via})`, body: join(trip, dossier) || "Nouveau message", url: p.conversationId ? conv : reservationUrl(p.reservationId), tag };
    case "wa_message_new":
      return { title: p.reason === "suggestion" ? `Réponse à valider (${via})` : `Nouveau message (${via})`, body: p.reason === "suggestion" ? "L'assistant a préparé une réponse" : "Ouvrir la conversation", url: conv, tag };
    case "wa_handoff":
      return { title: `Conversation à reprendre (${via})`, body: safe(p.reason, 80) || "L'assistant passe la main", url: conv, tag };
    case "wa_sla_breach":
      return { title: "Client sans réponse", body: `${via}${Number(p.minutes) > 0 ? ` · depuis ${plural(Number(p.minutes), "minute", "minutes")}` : ""}`, url: conv, tag };
    case "wa_template_rejected":
      return { title: "Modèle WhatsApp refusé", body: safe(p.templateName, 60) || "Un modèle a été refusé", url: "/dashboard/whatsapp?tab=templates", tag };
    case "wa_quality_drop":
      return { title: "Qualité WhatsApp en baisse", body: safe(p.templateName, 60) || "Note de qualité au rouge", url: "/dashboard/whatsapp?tab=templates", tag };
    case "wa_link_down":
      return { title: "WhatsApp Web suspendu", body: safe(p.reason, 80) || "Envois WhatsApp suspendus", url: "/dashboard/whatsapp?tab=automatisations", tag };
    case "social_post_pending":
      return { title: "Post à valider", body: safe(p.postTitle, 80) || "Un post attend votre validation", url: "/dashboard/reseaux", tag };
    case "social_drafts_ready": {
      const n = Math.max(0, Math.floor(Number(p.count) || 0));
      return {
        title: "Posts proposés à valider",
        body: n ? `${plural(n, "brouillon proposé", "brouillons proposés")} par l'Agent Réseaux` : "Brouillons de la semaine proposés par l'Agent Réseaux",
        url: "/dashboard/reseaux",
        tag,
      };
    }
    case "social_publish_failed":
      return {
        title: "Publication en échec",
        body: join(safe(p.postTitle, 70) || "Un post", p.network && safe(p.network, 20)),
        url: "/dashboard/reseaux",
        tag,
      };
  }
}

export const INCIDENT_LABELS: Record<string, string> = { flight_delay: "vol retardé", baggage: "bagage", health: "santé", hotel: "hôtel", other: "autre" };

/** Plusieurs événements du même type pour un membre (tâche du matin) : une seule notification. */
export function buildDigest(event: StaffEvent, payloads: StaffEventPayload[]): NotificationContent {
  if (payloads.length === 1) return buildStaffNotification(event, payloads[0]);
  const n = payloads.length;
  if (event === "installment_overdue") {
    return { title: `${n} échéances en retard`, body: "À relancer : voir l'échéancier", url: "/dashboard/echeancier", tag: `${event}:digest` };
  }
  const def = eventDef(event);
  return { title: `${def.label} (${n})`, body: "Voir le dashboard", url: buildStaffNotification(event, payloads[0]).url, tag: `${event}:digest` };
}

/* ── Préférences et ciblage ───────────────────────────────────────────── */

export type Scope = "all" | "mine";

export interface Pref {
  enabled: boolean;
  scope: Scope;
}

export interface Member {
  id: string;
  roles: Role[];
}

/** Préférence effective : celle enregistrée, sinon la valeur par défaut du rôle. */
export function effectivePref(def: StaffEventDef, member: Member, saved?: Partial<Pref> | null): Pref {
  const enabled = typeof saved?.enabled === "boolean" ? saved.enabled : member.roles.some((r) => def.defaultRoles.includes(r));
  const scope: Scope = def.scoped && saved?.scope === "mine" ? "mine" : "all";
  return { enabled, scope };
}

/**
 * Membres à notifier :
 *  - tous ceux qui ont activé l'événement (préférence, sinon défaut du rôle) ;
 *  - « seulement mes dossiers » : uniquement si le dossier leur est assigné,
 *    ou s'il n'a pas encore de conseiller (une réservation qui arrive n'est
 *    assignée à personne : elle concerne toute l'équipe) ;
 *  - jamais le membre à l'origine de l'événement.
 */
export function selectRecipients(
  event: StaffEvent,
  payload: StaffEventPayload,
  members: Member[],
  prefs: Map<string, Partial<Pref>>,
): string[] {
  const def = eventDef(event);
  const assigned = payload.assignedTo || null;
  const only = Array.isArray(payload.recipients) ? new Set(payload.recipients) : null;
  return members
    .filter((m) => m.id !== payload.actorId)
    .filter((m) => !only || only.has(m.id))
    .filter((m) => {
      const pref = effectivePref(def, m, prefs.get(m.id));
      if (!pref.enabled) return false;
      if (pref.scope === "mine" && assigned) return assigned === m.id;
      return true;
    })
    .map((m) => m.id);
}

/** Corps de PUT /v1/push/prefs → préférences valides (événements inconnus ignorés). */
export function parsePrefs(body: unknown): { event: StaffEvent; enabled: boolean; scope: Scope }[] {
  const list = Array.isArray((body as { prefs?: unknown })?.prefs) ? (body as { prefs: unknown[] }).prefs : [];
  const out = new Map<StaffEvent, { event: StaffEvent; enabled: boolean; scope: Scope }>();
  for (const raw of list.slice(0, 50)) {
    const r = raw as Record<string, unknown>;
    if (!isStaffEvent(r?.event) || typeof r.enabled !== "boolean") continue;
    const def = eventDef(r.event);
    out.set(r.event, { event: r.event, enabled: r.enabled, scope: def.scoped && r.scope === "mine" ? "mine" : "all" });
  }
  return [...out.values()];
}

/* ── Événements déduits d'une modification de réservation ────────────── */

const parseList = (raw: unknown): Record<string, unknown>[] => {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Champs non sensibles d'un dossier, pour le texte et le ciblage. */
export function reservationPayload(id: string, data: Record<string, unknown>): StaffEventPayload {
  return {
    reservationId: id,
    assignedTo: typeof data.assignedTo === "string" && data.assignedTo ? data.assignedTo : null,
    ref: typeof data.ref === "string" ? data.ref : null,
    packageTitle: typeof data.packageTitle === "string" ? data.packageTitle : null,
    pax: Number(data.totalPax) || null,
    travelStart: typeof data.travelStart === "string" ? data.travelStart : null,
  };
}

/**
 * Mise à jour d'une réservation par l'API générique → événements à notifier :
 *  - annulation par le client (compte hors équipe, statut → cancelled) ;
 *  - paiement enregistré par l'équipe (nouvelle ligne dans `payments`).
 */
export function reservationChangeEvents(
  id: string,
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
  caller: { id: string; isStaff: boolean } | null,
): { event: StaffEvent; payload: StaffEventPayload }[] {
  const after = { ...before, ...patch };
  const base = { ...reservationPayload(id, after), actorId: caller?.id ?? null };
  const out: { event: StaffEvent; payload: StaffEventPayload }[] = [];
  if (caller && !caller.isStaff && patch.status === "cancelled" && before.status !== "cancelled") {
    out.push({ event: "reservation_cancelled", payload: { ...base, dedupeKey: `cancelled:${id}` } });
  }
  if (caller?.isStaff && patch.payments !== undefined) {
    const old = parseList(before.payments);
    const next = parseList(patch.payments);
    const key = (p: Record<string, unknown>) => String(p.id ?? p.$id ?? `${p.date ?? ""}:${p.amount ?? ""}:${p.method ?? ""}:${p.reference ?? ""}`);
    const known = new Set(old.map(key));
    const added = next.filter((p) => !known.has(key(p)) && Number(p.amount) > 0);
    if (added.length) {
      const paid = next.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const total = Number(after.totalEstimate) || 0;
      out.push({
        event: "payment_recorded",
        payload: { ...base, settled: total > 0 && paid >= total, dedupeKey: `payment:${id}:${added.map(key).join(",").slice(0, 200)}` },
      });
    }
  }
  return out;
}

/* ── Abonnements ──────────────────────────────────────────────────────── */

export type Audience = "staff" | "public";

export interface SubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const MAX_ENDPOINT = 1024;

/** Corps `{ subscription: PushSubscription.toJSON() }` → abonnement valide, ou message d'erreur. */
export function parseSubscription(raw: unknown): SubscriptionInput | { error: string } {
  const s = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof s?.endpoint === "string" ? s.endpoint.trim() : "";
  if (!endpoint || endpoint.length > MAX_ENDPOINT) return { error: "Abonnement invalide : endpoint manquant." };
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { error: "Abonnement invalide : endpoint mal formé." };
  }
  // Un service push est toujours en HTTPS, sur un nom d'hôte public.
  if (url.protocol !== "https:" || url.username || url.password || isPrivateHost(url.hostname)) {
    return { error: "Abonnement invalide : endpoint non accepté." };
  }
  const p256dh = typeof s?.keys?.p256dh === "string" ? s.keys.p256dh : "";
  const auth = typeof s?.keys?.auth === "string" ? s.keys.auth : "";
  if (!/^[A-Za-z0-9_-]{80,100}={0,2}$/.test(p256dh) || !isP256PublicKey(fromB64url(p256dh))) {
    return { error: "Abonnement invalide : clé p256dh." };
  }
  if (!/^[A-Za-z0-9_-]{16,32}={0,2}$/.test(auth) || fromB64url(auth).length !== 16) return { error: "Abonnement invalide : clé auth." };
  return { endpoint, p256dh: p256dh.replace(/=+$/, ""), auth: auth.replace(/=+$/, "") };
}

/** Pas d'envoi vers le réseau interne (SSRF) : localhost, IP privées, noms sans domaine. */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") && !h.includes(":")) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".svc") || h.endsWith(".cluster.local")) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.includes(":")) return h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h === "::";
  return false;
}

/** « Chrome · Android », « Safari · iPhone »… : assez pour reconnaître l'appareil, rien de plus. */
export function shortUserAgent(ua: unknown): string {
  const s = String(ua ?? "");
  const os = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? "Android" : /Windows/.test(s) ? "Windows" : /Mac OS X|Macintosh/.test(s) ? "Mac" : /Linux/.test(s) ? "Linux" : "";
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\/|Opera/.test(s) ? "Opera" : /SamsungBrowser/.test(s) ? "Samsung Internet" : /Firefox\//.test(s) ? "Firefox" : /Chrome\/|CriOS/.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : "";
  return [browser, os].filter(Boolean).join(" · ") || "Navigateur";
}

/** Contact VAPID : « mailto:adresse » ou URL https. Renvoie la valeur normalisée, ou null. */
export function normalizeSubject(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s || s.length > 200) return null;
  const email = /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/;
  if (email.test(s)) return `mailto:${s}`;
  if (/^mailto:/i.test(s)) return email.test(s.slice(7)) ? `mailto:${s.slice(7)}` : null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !isPrivateHost(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/* ── Envoi ────────────────────────────────────────────────────────────── */

export type Urgency = "very-low" | "low" | "normal" | "high";

/** Réponse du service push → suite à donner. */
export function classifyStatus(status: number): "ok" | "gone" | "retry" | "fail" {
  if (status >= 200 && status < 300) return "ok";
  // 404 / 410 : abonnement expiré ou résilié par le navigateur → supprimé.
  if (status === 404 || status === 410) return "gone";
  // 429 : trop de requêtes ; 5xx : service indisponible ; 0 : pas de réponse.
  if (status === 429 || status >= 500 || status === 0) return "retry";
  return "fail";
}

/** Délai avant le nouvel essai n° `attempt` (1, 2…) : Retry-After s'il est raisonnable, sinon 1 s, 4 s… */
export function retryDelayMs(attempt: number, retryAfter?: string | null): number {
  const seconds = Number(retryAfter);
  if (retryAfter && Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 30) * 1000;
  return Math.min(1000 * 4 ** (attempt - 1), 30_000);
}

/** Topic (en-tête Topic) : 32 caractères base64url au plus. */
export function topicOf(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 32);
}

/** Exécute `fn` sur chaque élément, `limit` à la fois au plus, dans l'ordre des résultats. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
