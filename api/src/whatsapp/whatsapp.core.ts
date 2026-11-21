import { createHmac, timingSafeEqual } from "node:crypto";
import type { DocumentType } from "../pdf/pdf.service";

/**
 * WhatsApp (Kapso.ai) — fonctions pures, testées dans api/test/whatsapp.test.ts :
 * signature des webhooks, lecture des événements Kapso (forme v2,
 * https://docs.kapso.ai/docs/platform/webhooks/message-events), catalogue
 * des déclencheurs de notifications, variables des modèles et composants
 * envoyés à Meta.
 */

type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/* ── Signature ────────────────────────────────────────────────────────── */

/**
 * X-Webhook-Signature : HMAC-SHA256 (hex) du corps brut, avec le secret du
 * webhook. Comparaison à temps constant ; un préfixe « sha256= » est toléré.
 */
export function verifySignature(secret: string, rawBody: Buffer | undefined, header: unknown): boolean {
  if (!secret || !rawBody || typeof header !== "string") return false;
  const got = header.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}

export const signBody = (secret: string, body: string | Buffer) => createHmac("sha256", secret).update(body).digest("hex");

/* ── Événements Kapso ─────────────────────────────────────────────────── */

export const MESSAGE_EVENTS = [
  "whatsapp.message.received",
  "whatsapp.message.sent",
  "whatsapp.message.delivered",
  "whatsapp.message.read",
  "whatsapp.message.failed",
] as const;

export interface WaMessage {
  wamid: string;
  direction: "in" | "out";
  timestamp: Date;
  type: string;
  text: string;
  /** Numéro de l'expéditeur (entrant) ou du destinataire (sortant), chiffres seuls ; peut manquer (BSUID seul). */
  phone: string | null;
  bsuid: string | null;
  parentBsuid: string | null;
  username: string | null;
  contactName: string | null;
  kapsoConversationId: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  transcript: string | null;
  /** cloud_api | business_app | history_sync | other_app | meta_business_agent */
  origin: string | null;
  /** received | sent | delivered | read | failed | pending */
  status: string;
  templateName: string | null;
  errors: { code: string; title: string }[];
}

export interface WaEvent {
  event: string;
  message: WaMessage | null;
  conversation: { id: string | null; phone: string | null; bsuid: string | null; contactName: string | null; status: string | null } | null;
  /** whatsapp.contact.marketing_preference_changed */
  marketing?: { phone: string | null; bsuid: string | null; status: string; sequence: number | null };
  /** whatsapp.contact.identity_changed */
  identity?: { phone: string | null; bsuid: string | null; previousBsuid: string | null; parentBsuid: string | null };
}

const s = (v: unknown, max = 4000): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : null);

function epoch(v: unknown): Date {
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return new Date(n < 1e12 ? n * 1000 : n);
  const d = new Date(String(v ?? ""));
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/** Texte lisible d'un message selon son type (légende d'un média, transcription d'une note vocale…). */
export function messageText(m: Json): { text: string; transcript: string | null } {
  const k = isObj(m.kapso) ? m.kapso : {};
  const transcript = s(k.transcript?.text) ?? s(m.audio?.transcript) ?? null;
  const type = String(m.type ?? "text");
  let text: string | null = null;
  if (type === "text") text = s(m.text?.body);
  else if (["image", "video", "document", "sticker"].includes(type)) text = s(m[type]?.caption) ?? s(m.document?.filename);
  else if (type === "audio") text = transcript;
  else if (type === "interactive") text = s(m.interactive?.button_reply?.title) ?? s(m.interactive?.list_reply?.title) ?? s(m.interactive?.nfm_reply?.body);
  else if (type === "button") text = s(m.button?.text);
  else if (type === "location") {
    const l = m.location ?? {};
    text = [s(l.name), s(l.address), l.latitude !== undefined ? `${l.latitude}, ${l.longitude}` : null].filter(Boolean).join(" — ") || null;
  } else if (type === "reaction") text = s(m.reaction?.emoji);
  else if (type === "template") text = s(k.content) ?? s(m.template?.name);
  return { text: text ?? s(k.content) ?? "", transcript };
}

function parseMessage(p: Json, event: string): WaMessage | null {
  const m = isObj(p.message) ? p.message : null;
  if (!m) return null;
  const wamid = s(m.id, 300);
  if (!wamid) return null;
  const k = isObj(m.kapso) ? m.kapso : {};
  const conv = isObj(p.conversation) ? p.conversation : {};
  const inbound = event === "whatsapp.message.received" || k.direction === "inbound";
  const statuses: Json[] = Array.isArray(k.statuses) ? k.statuses : [];
  const errors = statuses
    .flatMap((st) => (Array.isArray(st?.errors) ? st.errors : []))
    .concat(Array.isArray(m.errors) ? m.errors : [])
    .map((e: Json) => ({ code: String(e?.code ?? ""), title: String(e?.title ?? e?.message ?? "").slice(0, 300) }))
    .slice(0, 5);
  const statusOf: Record<string, string> = {
    "whatsapp.message.received": "received",
    "whatsapp.message.sent": "sent",
    "whatsapp.message.delivered": "delivered",
    "whatsapp.message.read": "read",
    "whatsapp.message.failed": "failed",
  };
  const { text, transcript } = messageText(m);
  const type = String(m.type ?? "text").slice(0, 30);
  const mediaUrl = s(k.media_url, 2000) ?? s(k.media_data?.url, 2000);
  return {
    wamid,
    direction: inbound ? "in" : "out",
    timestamp: epoch(m.timestamp),
    type,
    text,
    phone: (inbound ? s(m.from, 40) : s(m.to, 40)) ?? s(conv.phone_number, 40),
    bsuid: (inbound ? s(m.from_user_id, 200) : s(m.to_user_id, 200)) ?? s(conv.business_scoped_user_id, 200),
    parentBsuid: (inbound ? s(m.from_parent_user_id, 200) : s(m.to_parent_user_id, 200)) ?? s(conv.parent_business_scoped_user_id, 200),
    username: s(m.username, 100) ?? s(conv.username, 100),
    contactName: s(conv.contact_name, 120) ?? s(conv.kapso?.contact_name, 120),
    kapsoConversationId: s(conv.id, 100) ?? s(k.whatsapp_conversation_id, 100),
    mediaUrl,
    mediaType: s(k.media_data?.content_type, 100) ?? (["image", "video", "audio", "document", "sticker"].includes(type) ? type : null),
    transcript,
    origin: s(k.origin, 40),
    status: statusOf[event] ?? s(k.status, 20) ?? "sent",
    templateName: s(m.template?.name, 200),
    errors,
  };
}

/**
 * Corps d'un webhook Kapso → événements. Un envoi groupé (`batch: true`,
 * `data: [...]`) donne un événement par élément. Rien n'est supposé présent :
 * numéro, BSUID et nom peuvent manquer.
 */
export function parseWebhook(eventHeader: unknown, body: unknown): WaEvent[] {
  if (!isObj(body)) return [];
  const event = s(eventHeader, 80) ?? s(body.type, 80) ?? s(body.event, 80) ?? "";
  const items: Json[] = body.batch === true && Array.isArray(body.data) ? body.data.filter(isObj).slice(0, 200) : [body];
  return items.map((p) => {
    const conv = isObj(p.conversation) ? p.conversation : null;
    const out: WaEvent = {
      event,
      message: (MESSAGE_EVENTS as readonly string[]).includes(event) ? parseMessage(p, event) : null,
      conversation: conv
        ? {
            id: s(conv.id, 100),
            phone: s(conv.phone_number, 40),
            bsuid: s(conv.business_scoped_user_id, 200),
            contactName: s(conv.contact_name, 120) ?? s(conv.kapso?.contact_name, 120),
            status: s(conv.status, 20),
          }
        : null,
    };
    if (event === "whatsapp.contact.marketing_preference_changed") {
      const c = isObj(p.contact) ? p.contact : {};
      const mp = isObj(p.marketing_preference) ? p.marketing_preference : {};
      out.marketing = {
        phone: s(c.wa_id, 40) ?? s(c.phone_number, 40),
        bsuid: s(c.business_scoped_user_id, 200),
        status: String(mp.status ?? ""),
        sequence: Number.isFinite(Number(mp.sequence)) ? Number(mp.sequence) : null,
      };
    }
    if (event === "whatsapp.contact.identity_changed") {
      const c = isObj(p.contact) ? p.contact : {};
      const prev = isObj(p.previous) ? p.previous : {};
      out.identity = {
        phone: s(c.wa_id, 40),
        bsuid: s(c.business_scoped_user_id, 200),
        parentBsuid: s(c.parent_business_scoped_user_id, 200),
        previousBsuid: s(prev.business_scoped_user_id, 200),
      };
    }
    return out;
  });
}

/** Rang d'un statut : un « delivered » arrivé après un « read » ne fait pas reculer le message. */
export const STATUS_RANK: Record<string, number> = { pending: 0, received: 1, sent: 1, delivered: 2, read: 3, failed: 4 };
export const statusAdvances = (from: string, to: string) => (STATUS_RANK[to] ?? 0) > (STATUS_RANK[from] ?? 0);

/* ── Déclencheurs des notifications ───────────────────────────────────── */

export type TemplateCategory = "UTILITY" | "MARKETING" | "AUTHENTICATION";

export interface TriggerDef {
  key: string;
  label: string;
  description: string;
  category: TemplateCategory;
  /** Déclencheur email équivalent (api/src/mail/templates.ts EMAIL_TRIGGERS). */
  email?: string;
  /** Envoyé à la main depuis le dashboard (relance), pas par un événement. */
  manual?: boolean;
}

/**
 * Document du dossier joint à la notification (WhatsApp Web) : le PDF part
 * en pièce jointe, le texte (avec le lien du dossier) en légende. Mêmes
 * documents que les e-mails (api/src/mail/emails.service.ts ATTACHMENTS),
 * un seul par message pour ne pas multiplier les envois.
 */
export const WA_TRIGGER_DOCUMENTS: Partial<Record<string, DocumentType>> = {
  reservation_created: "reservation",
  offer_sent: "reservation",
  reservation_confirmed: "reservation",
  // Proforma : utile pour régler par virement.
  offer_accepted: "facture",
  payment_recorded: "facture",
  reservation_paid: "facture",
  payment_upcoming: "echeancier",
  payment_overdue: "echeancier",
  payment_reminder_deadline: "echeancier",
};

export const WA_TRIGGERS: TriggerDef[] = [
  { key: "reservation_created", label: "Demande de réservation reçue", description: "Le client vient de réserver sur le site.", category: "UTILITY", email: "reservation_created_client" },
  { key: "reservation_confirmed", label: "Réservation confirmée", description: "Le dossier passe en « Confirmée ».", category: "UTILITY", email: "reservation_confirmed" },
  { key: "payment_recorded", label: "Paiement enregistré", description: "Un membre de l'équipe enregistre un paiement sur le dossier.", category: "UTILITY" },
  { key: "reservation_paid", label: "Dossier soldé", description: "Le dossier passe en « Payée ».", category: "UTILITY", email: "reservation_paid" },
  { key: "payment_upcoming", label: "Échéance à venir", description: "Rappel avant une échéance (tâche des relances du matin).", category: "UTILITY", email: "payment_reminder" },
  { key: "payment_overdue", label: "Échéance en retard", description: "Relance d'une échéance dépassée (tâche des relances).", category: "UTILITY", email: "payment_reminder" },
  { key: "passport_missing", label: "Passeports à compléter", description: "Dossier confirmé, départ proche, passeports manquants : lien vers l'espace client (jamais de numéro de passeport dans le chat).", category: "UTILITY" },
  { key: "reservation_cancelled", label: "Réservation annulée", description: "Le dossier passe en « Annulée ».", category: "UTILITY", email: "reservation_cancelled" },
  { key: "reservation_completed", label: "Voyage terminé", description: "Le dossier passe en « Terminée » (remerciement).", category: "UTILITY", email: "reservation_completed" },
  { key: "booking_abandoned", label: "Réservation abandonnée", description: "Relance manuelle depuis Suivi → Relances (modèle MARKETING : opt-in offres obligatoire).", category: "MARKETING", manual: true },
  // Parcours de réservation (docs/parcours-reservation.md §8) : copie WhatsApp de chaque e-mail au client.
  { key: "prereservation_received", label: "Pré-réservation reçue", description: "Le client envoie sa pré-réservation (équipe à l'étude).", category: "UTILITY", email: "prereservation_received" },
  { key: "offer_sent", label: "Offre envoyée", description: "L'équipe envoie l'offre : lien du dossier et échéance d'acceptation.", category: "UTILITY", email: "offer_sent" },
  { key: "offer_reminder", label: "Rappel : offre à accepter", description: "À mi-délai puis 30 min avant l'échéance (heures d'ouverture).", category: "UTILITY", email: "offer_reminder" },
  { key: "offer_accepted", label: "Offre acceptée — paiement", description: "Le client accepte l'offre : acompte et échéance de paiement.", category: "UTILITY", email: "offer_accepted" },
  { key: "payment_reminder_deadline", label: "Rappel : acompte à régler", description: "À mi-délai puis 30 min avant l'échéance de paiement.", category: "UTILITY", email: "payment_reminder_deadline" },
  { key: "payment_proof_received", label: "Reçu de paiement reçu", description: "Le client dépose son reçu : paiement à vérifier.", category: "UTILITY", email: "payment_proof_received" },
  { key: "payment_proof_rejected", label: "Reçu refusé", description: "Le reçu n'a pas pu être validé : nouvelle échéance.", category: "UTILITY", email: "payment_proof_rejected" },
  { key: "prereservation_expired", label: "Pré-réservation expirée", description: "Délai d'acceptation ou de paiement dépassé : dossier annulé.", category: "UTILITY", email: "prereservation_expired" },
  { key: "prereservation_declined", label: "Pré-réservation refusée", description: "Aucune disponibilité : dossier annulé par l'équipe.", category: "UTILITY", email: "prereservation_declined" },
  { key: "documents_request", label: "Pièces des voyageurs", description: "Dossier confirmé : pièces à déposer pour chaque voyageur.", category: "UTILITY", email: "documents_request" },
  { key: "documents_reminder", label: "Rappel : pièces manquantes", description: "Une fois par semaine tant qu'une pièce manque, jusqu'au solde.", category: "UTILITY", email: "documents_reminder" },
];

export const triggerDef = (key: string) => WA_TRIGGERS.find((t) => t.key === key) ?? null;

export interface TriggerSetting {
  enabled: boolean;
  template: string;
  language: string;
}

/** Réglages des déclencheurs : tous désactivés par défaut. */
export function parseTriggers(raw: unknown): Record<string, TriggerSetting> {
  const r = isObj(raw) ? raw : {};
  return Object.fromEntries(
    WA_TRIGGERS.map((t) => {
      const v = isObj(r[t.key]) ? r[t.key] : {};
      return [t.key, { enabled: v.enabled === true, template: String(v.template ?? "").slice(0, 200), language: String(v.language ?? "fr").slice(0, 20) || "fr" }];
    }),
  );
}

/* ── Variables des modèles ────────────────────────────────────────────── */

export const WA_VARIABLES: { key: string; label: string; example: string }[] = [
  { key: "client_first_name", label: "Prénom du client", example: "Sara" },
  { key: "client_name", label: "Nom complet du client", example: "Sara Bennani" },
  { key: "reservation_ref", label: "Référence du dossier", example: "FMT-20261115-AB12" },
  { key: "package_title", label: "Voyage", example: "Istanbul & Cappadoce" },
  { key: "travel_start", label: "Date de départ", example: "12/03/2027" },
  { key: "travel_end", label: "Date de retour", example: "19/03/2027" },
  { key: "pax", label: "Nombre de voyageurs", example: "2" },
  { key: "total", label: "Total du dossier (DH)", example: "24 500" },
  { key: "paid", label: "Déjà payé (DH)", example: "7 350" },
  { key: "remaining", label: "Reste à payer (DH)", example: "17 150" },
  { key: "payment_amount", label: "Montant du paiement reçu (DH)", example: "7 350" },
  { key: "installment_label", label: "Échéance", example: "Solde" },
  { key: "installment_amount", label: "Montant de l'échéance (DH)", example: "17 150" },
  { key: "installment_due_date", label: "Date de l'échéance", example: "10/02/2027" },
  { key: "days_late", label: "Jours de retard", example: "3" },
  { key: "client_space_url", label: "Lien de l'espace client", example: "https://www.followmetravel.ma/profil" },
  { key: "package_url", label: "Lien du voyage", example: "https://www.followmetravel.ma/voyages/…" },
  { key: "agency_name", label: "Nom de l'agence", example: "Follow Me Travel" },
  { key: "agency_phone", label: "Téléphone de l'agence", example: "+212 664 586 425" },
  { key: "dossier_url", label: "Lien du dossier en ligne", example: "https://www.followmetravel.ma/dossier/…" },
  { key: "deadline_at", label: "Échéance en cours (date et heure)", example: "mardi 17 novembre 2026 à 10 h 30" },
  { key: "deposit_amount", label: "Acompte demandé (DH)", example: "7 350" },
  { key: "review_url", label: "Lien pour écrire un avis Google", example: "https://g.page/r/…/review" },
];
export const isVariable = (k: unknown) => WA_VARIABLES.some((v) => v.key === k);

/** Emplacement d'une variable dans un modèle : {{1}} (positionnel) ou {{prenom}} (nommé). */
export interface TemplateSlot {
  component: "header" | "body" | "button";
  key: string;
  /** Bouton : position (0, 1…) et sous-type (url). */
  index?: number;
  subType?: string;
}

const VAR = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const keysIn = (text: unknown) => [...new Set([...String(text ?? "").matchAll(VAR)].map((m) => m[1]))];

/** Variables à remplir d'un modèle Meta (composants HEADER texte, BODY, boutons URL). */
export function templateSlots(components: unknown): TemplateSlot[] {
  const out: TemplateSlot[] = [];
  for (const c of Array.isArray(components) ? components : []) {
    if (!isObj(c)) continue;
    const type = String(c.type ?? "").toUpperCase();
    if (type === "HEADER" && String(c.format ?? "TEXT").toUpperCase() === "TEXT") for (const key of keysIn(c.text)) out.push({ component: "header", key });
    if (type === "BODY") for (const key of keysIn(c.text)) out.push({ component: "body", key });
    if (type === "BUTTONS" && Array.isArray(c.buttons)) {
      c.buttons.forEach((b: Json, index: number) => {
        if (String(b?.type ?? "").toUpperCase() === "URL") for (const key of keysIn(b.url)) out.push({ component: "button", key, index, subType: "url" });
      });
    }
  }
  return out;
}

/** Texte du corps d'un modèle (aperçu dans le fil et le dashboard). */
export function templateBody(components: unknown): string {
  const body = (Array.isArray(components) ? components : []).find((c) => isObj(c) && String(c.type).toUpperCase() === "BODY");
  return String(body?.text ?? "");
}

export interface MappingEntry {
  component: "header" | "body" | "button";
  key: string;
  index?: number;
  source: string;
}

export function parseMapping(raw: unknown): MappingEntry[] {
  return (Array.isArray(raw) ? raw : [])
    .filter((m) => isObj(m) && ["header", "body", "button"].includes(m.component) && typeof m.key === "string" && isVariable(m.source))
    .slice(0, 30)
    .map((m) => ({ component: m.component, key: String(m.key).slice(0, 40), ...(Number.isInteger(m.index) ? { index: m.index } : {}), source: String(m.source) }));
}

const slotId = (x: { component: string; key: string; index?: number }) => `${x.component}:${x.index ?? ""}:${x.key}`;

/**
 * Composants Meta d'un envoi : chaque variable du modèle reçoit la valeur de
 * sa source. Une variable sans correspondance ou sans valeur → `missing`
 * (l'envoi n'a pas lieu : un modèle à trou ne part pas).
 */
export function buildComponents(slots: TemplateSlot[], mapping: MappingEntry[], values: Record<string, string>): { components: Json[]; missing: string[]; preview: Record<string, string> } {
  const bySlot = new Map(mapping.map((m) => [slotId(m), m.source]));
  const missing: string[] = [];
  const preview: Record<string, string> = {};
  const header: { key: string; p: Json }[] = [];
  const body: { key: string; p: Json }[] = [];
  const buttons = new Map<number, Json[]>();
  for (const slot of slots) {
    const source = bySlot.get(slotId(slot));
    const value = source ? String(values[source] ?? "").trim() : "";
    if (!value) {
      missing.push(`${slot.component} {{${slot.key}}}`);
      continue;
    }
    preview[slotId(slot)] = value;
    const named = !/^\d+$/.test(slot.key);
    const param: Json = { type: "text", text: value.slice(0, 1000), ...(named ? { parameter_name: slot.key } : {}) };
    if (slot.component === "header") header.push({ key: slot.key, p: param });
    else if (slot.component === "body") body.push({ key: slot.key, p: param });
    else buttons.set(slot.index ?? 0, [...(buttons.get(slot.index ?? 0) ?? []), { type: "text", text: value.slice(0, 1000) }]);
  }
  // Positionnels : dans l'ordre {{1}}, {{2}}… (les nommés gardent l'ordre du modèle).
  const order = (list: { key: string; p: Json }[]) =>
    list.every((x) => /^\d+$/.test(x.key)) ? [...list].sort((a, b) => Number(a.key) - Number(b.key)).map((x) => x.p) : list.map((x) => x.p);
  const components: Json[] = [];
  if (header.length) components.push({ type: "header", parameters: order(header) });
  if (body.length) components.push({ type: "body", parameters: order(body) });
  for (const [index, parameters] of buttons) components.push({ type: "button", sub_type: "url", index: String(index), parameters });
  return { components, missing, preview };
}

/** Aperçu texte d'un modèle rempli (fil de la conversation). */
export function renderPreview(components: unknown, mapping: MappingEntry[], values: Record<string, string>): string {
  const bySlot = new Map(mapping.filter((m) => m.component === "body").map((m) => [m.key, m.source]));
  return templateBody(components).replace(VAR, (_m, key: string) => values[bySlot.get(key) ?? ""] || `{{${key}}}`);
}

/** Modèle Meta (liste Kapso) → ligne wa_templates. */
export function normalizeTemplate(t: Json): { metaId: string | null; name: string; language: string; category: string; status: string; quality: string | null; rejectedReason: string | null; components: Json[] } | null {
  const name = s(t?.name, 200);
  const language = s(t?.language, 20);
  if (!name || !language) return null;
  const quality = s(t.quality_score?.score, 20) ?? s(t.quality_score, 20) ?? s(t.quality_rating, 20);
  return {
    metaId: s(t.id, 100),
    name,
    language,
    category: String(t.category ?? "UTILITY").toUpperCase().slice(0, 30),
    status: String(t.status ?? "PENDING").toUpperCase().slice(0, 30),
    quality: quality ? quality.toUpperCase() : null,
    rejectedReason: s(t.rejected_reason, 300),
    components: Array.isArray(t.components) ? t.components.slice(0, 20) : [],
  };
}

/** Montant lisible dans un modèle : « 24 500 » (espace fine insécable remplacée par une espace simple). */
export const fmtAmount = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(v).replace(/[  ]/g, " ") : "";
};
export const fmtDate = (iso: unknown) => {
  const v = String(iso ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10).split("-").reverse().join("/") : v;
};

/** Erreur Kapso / Meta → décision : réessayer plus tard, ou abandonner. */
export function classifySendError(status: number, code: string): "retry" | "fail" | "stopped" {
  if (code === "marketing_preference_stopped" || code === "131050") return "stopped";
  if (status === 0 || status === 429 || status >= 500 || code === "130429" || code === "131056") return "retry";
  return "fail";
}
