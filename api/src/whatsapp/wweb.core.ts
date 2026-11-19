import { createHmac, timingSafeEqual } from "node:crypto";
import { WA_TRIGGERS, WA_VARIABLES, type WaEvent, type WaMessage } from "./whatsapp.core";

/**
 * WhatsApp Web (worker wweb/, whatsapp-web.js) — fonctions pures, testées
 * dans api/test/wweb.test.ts : signature des échanges avec le worker, textes
 * locaux des notifications (pas de modèle Meta), garde-fous anti-blocage,
 * lecture des événements envoyés par le worker.
 */

type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

export type Provider = "kapso" | "wweb";
export const PROVIDERS: Provider[] = ["kapso", "wweb"];
export const parseProvider = (v: unknown): Provider => (v === "wweb" ? "wweb" : "kapso");

/** Identifiants WhatsApp Web stockés dans chat_messages.wamid : préfixe distinct des wamid de Meta. */
export const WWEB_PREFIX = "wweb:";
export const wwebWamid = (id: string) => `${WWEB_PREFIX}${id}`;
export const isWwebWamid = (w: unknown) => typeof w === "string" && w.startsWith(WWEB_PREFIX);

/* ── Signature (même calcul que wweb/src/signing.js) ─────────────────── */

export const WWEB_MAX_SKEW_MS = 5 * 60_000;
export const WWEB_MIN_SECRET = 32;

export const wwebCanonical = (ts: string, method: string, path: string, body: string) => `${ts}\n${method.toUpperCase()}\n${path}\n${body}`;

export function wwebSign(secret: string, ts: string, method: string, path: string, body: string): string {
  return `v1=${createHmac("sha256", secret).update(wwebCanonical(ts, method, path, body)).digest("hex")}`;
}

export function wwebHeaders(secret: string, method: string, path: string, body: string, now = Date.now()): Record<string, string> {
  const ts = String(now);
  return { "X-Wweb-Timestamp": ts, "X-Wweb-Signature": wwebSign(secret, ts, method, path, body) };
}

/** Requête signée par le worker : horodatage à ±5 min, HMAC à temps constant. */
export function wwebVerify(secret: string, headers: Record<string, unknown>, method: string, path: string, raw: Buffer | string | undefined, now = Date.now()): boolean {
  if (!secret || secret.length < WWEB_MIN_SECRET || raw === undefined) return false;
  const ts = headers["x-wweb-timestamp"];
  const got = headers["x-wweb-signature"];
  if (typeof ts !== "string" || typeof got !== "string" || !/^\d{10,16}$/.test(ts)) return false;
  if (Math.abs(now - Number(ts)) > WWEB_MAX_SKEW_MS) return false;
  const expected = Buffer.from(wwebSign(secret, ts, method, path, Buffer.isBuffer(raw) ? raw.toString("utf8") : raw));
  const given = Buffer.from(got.trim());
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/* ── Garde-fous anti-blocage ─────────────────────────────────────────── */

export interface WwebGuardrails {
  /** Attente aléatoire entre deux notifications (secondes). */
  minDelaySeconds: number;
  maxDelaySeconds: number;
  /** Notifications automatiques au plus, par heure et par 24 h glissantes. */
  maxPerHour: number;
  maxPerDay: number;
  /** Relances commerciales (MARKETING) : coupées par défaut sur WhatsApp Web. */
  allowMarketing: boolean;
  /** Plus strict : même une notification de dossier exige que le client nous ait déjà écrit. */
  strictKnownContacts: boolean;
  /** Échecs d'envoi d'affilée avant la suspension des envois (et l'alerte du gérant). */
  failureThreshold: number;
}

export const DEFAULT_GUARDRAILS: WwebGuardrails = {
  minDelaySeconds: 8,
  maxDelaySeconds: 20,
  maxPerHour: 25,
  maxPerDay: 120,
  allowMarketing: false,
  strictKnownContacts: false,
  failureThreshold: 3,
};

/** Bornes acceptées (au-delà, la valeur est ramenée dans la plage). */
export const GUARDRAIL_BOUNDS = {
  minDelaySeconds: [5, 120],
  maxDelaySeconds: [5, 300],
  maxPerHour: [1, 60],
  maxPerDay: [1, 300],
  failureThreshold: [2, 10],
} as const;

const clamp = (v: unknown, [min, max]: readonly [number, number], fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function parseGuardrails(raw: unknown): WwebGuardrails {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_GUARDRAILS;
  const min = clamp(r.minDelaySeconds, GUARDRAIL_BOUNDS.minDelaySeconds, d.minDelaySeconds);
  const max = Math.max(min, clamp(r.maxDelaySeconds, GUARDRAIL_BOUNDS.maxDelaySeconds, d.maxDelaySeconds));
  const perHour = clamp(r.maxPerHour, GUARDRAIL_BOUNDS.maxPerHour, d.maxPerHour);
  return {
    minDelaySeconds: min,
    maxDelaySeconds: max,
    maxPerHour: perHour,
    maxPerDay: Math.max(perHour, clamp(r.maxPerDay, GUARDRAIL_BOUNDS.maxPerDay, d.maxPerDay)),
    allowMarketing: r.allowMarketing === true,
    strictKnownContacts: r.strictKnownContacts === true,
    failureThreshold: clamp(r.failureThreshold, GUARDRAIL_BOUNDS.failureThreshold, d.failureThreshold),
  };
}

/** Attente avant la notification suivante : tirage uniforme entre min et max (ms). */
export const randomDelayMs = (g: WwebGuardrails, rand: () => number = Math.random) =>
  Math.round((g.minDelaySeconds + (g.maxDelaySeconds - g.minDelaySeconds) * rand()) * 1000);

/** Plafonds atteints ? (null : envoi possible) */
export function capReached(g: WwebGuardrails, sentLastHour: number, sentLastDay: number): "hour" | "day" | null {
  if (sentLastDay >= g.maxPerDay) return "day";
  if (sentLastHour >= g.maxPerHour) return "hour";
  return null;
}

/**
 * Destinataire autorisé pour une notification automatique sur WhatsApp Web :
 * jamais d'offre (sauf réglage), jamais un numéro qui ne nous a pas écrit,
 * sauf une notification de suivi d'un dossier existant.
 */
export function recipientIssue(g: WwebGuardrails, o: { category: string; hasWrittenToUs: boolean; reservationId: string | null }): string | null {
  if (o.category === "MARKETING" && !g.allowMarketing) return "marketing_disabled_wweb";
  if (o.hasWrittenToUs) return null;
  if (g.strictKnownContacts) return "never_wrote";
  if (o.category === "UTILITY" && o.reservationId) return null;
  return "never_wrote";
}

export const WWEB_SKIP_LABELS: Record<string, string> = {
  marketing_disabled_wweb: "offres désactivées sur WhatsApp Web (garde-fou anti-blocage)",
  never_wrote: "ce contact ne nous a jamais écrit (garde-fou WhatsApp Web)",
};

/* ── État des envois (suspension, alerte) ─────────────────────────────── */

export interface WwebState {
  paused: boolean;
  /** logout : reprise automatique au prochain « prêt » ; failures, banned, manual : reprise par l'administrateur. */
  kind: "logout" | "failures" | "banned" | "manual" | null;
  reason: string | null;
  since: string | null;
  consecutiveFailures: number;
}

export const DEFAULT_WWEB_STATE: WwebState = { paused: false, kind: null, reason: null, since: null, consecutiveFailures: 0 };

export function parseWwebState(raw: unknown): WwebState {
  const r = isObj(raw) ? raw : {};
  const kind = ["logout", "failures", "banned", "manual"].includes(r.kind) ? r.kind : null;
  return {
    paused: r.paused === true,
    kind: r.paused === true ? kind ?? "manual" : null,
    reason: typeof r.reason === "string" ? r.reason.slice(0, 300) : null,
    since: typeof r.since === "string" ? r.since : null,
    consecutiveFailures: Math.max(0, Math.floor(Number(r.consecutiveFailures) || 0)),
  };
}

/** Erreur d'envoi propre au destinataire (ne compte pas comme panne du worker). */
export const recipientError = (code: string) => code === "not_registered" || code === "bad_recipient" || code === "bad_text";

/* ── Textes locaux des notifications ──────────────────────────────────── */

export interface LocalText {
  fr: string;
  ar: string;
}

const sig = "\n\nL'équipe {{agency_name}}";
const sigAr = "\n\nفريق {{agency_name}}";

/**
 * Textes par défaut (docs/whatsapp-modeles.md, mêmes variables) : le client
 * reçoit le même message qu'avec les modèles Meta, sans modèle à faire approuver.
 */
export const DEFAULT_WWEB_TEXTS: Record<string, LocalText> = {
  reservation_created: {
    fr: `Bonjour {{client_first_name}},\n\nNous avons bien reçu votre demande de réservation {{reservation_ref}} pour {{package_title}}. Un conseiller vous contacte rapidement pour la confirmer.\n\nVotre espace : {{client_space_url}}${sig}`,
    ar: "",
  },
  reservation_confirmed: {
    fr: `Bonne nouvelle {{client_first_name}} : votre réservation {{reservation_ref}} est confirmée !\n\n{{package_title}}, du {{travel_start}} au {{travel_end}}, {{pax}} voyageur(s). Déjà réglé : {{paid}} DH, reste : {{remaining}} DH.\n\nProchaine étape : les pièces d'identité de chaque voyageur, à déposer dans votre espace : {{client_space_url}}${sig}`,
    ar: `خبر سار {{client_first_name}}: تم تأكيد حجزكم {{reservation_ref}}!\n\n{{package_title}}، من {{travel_start}} إلى {{travel_end}}، عدد المسافرين: {{pax}}. المبلغ المؤدى: {{paid}} درهم، الباقي: {{remaining}} درهم.\n\nالخطوة التالية: وثائق هوية كل مسافر، ترفع في فضائكم: {{client_space_url}}${sigAr}`,
  },
  payment_recorded: {
    fr: `Bonjour {{client_first_name}},\n\nNous avons enregistré votre paiement de {{payment_amount}} DH pour le dossier {{reservation_ref}}. Total réglé : {{paid}} DH, reste à payer : {{remaining}} DH.${sig}`,
    ar: "",
  },
  reservation_paid: {
    fr: `Merci {{client_first_name}} : votre dossier {{reservation_ref}} est entièrement réglé.\n\nVos documents de voyage seront disponibles dans votre espace avant le départ du {{travel_start}} : {{client_space_url}}${sig}`,
    ar: "",
  },
  payment_upcoming: {
    fr: `Bonjour {{client_first_name}},\n\nRappel : l'échéance « {{installment_label}} » de {{installment_amount}} DH de votre dossier {{reservation_ref}} est prévue le {{installment_due_date}}.\n\nVotre espace : {{client_space_url}}${sig}`,
    ar: "",
  },
  payment_overdue: {
    fr: `Bonjour {{client_first_name}},\n\nL'échéance « {{installment_label}} » de {{installment_amount}} DH de votre dossier {{reservation_ref}} était prévue le {{installment_due_date}} ({{days_late}} jour(s) de retard). Merci de la régler ou de nous contacter au {{agency_phone}}.${sig}`,
    ar: "",
  },
  passport_missing: {
    fr: `Bonjour {{client_first_name}},\n\nVotre départ pour {{package_title}} approche ({{travel_start}}). Des informations de passeport manquent sur votre dossier {{reservation_ref}} : merci de les compléter dans votre espace sécurisé, sans les envoyer par message : {{client_space_url}}${sig}`,
    ar: "",
  },
  reservation_cancelled: {
    fr: `Bonjour {{client_first_name}},\n\nVotre réservation {{reservation_ref}} ({{package_title}}) est annulée. Le détail des conditions appliquées est dans votre espace : {{client_space_url}}\n\nPour toute question : {{agency_phone}}${sig}`,
    ar: "",
  },
  reservation_completed: {
    fr: `Bonjour {{client_first_name}},\n\nBon retour de {{package_title}} ! Votre avis compte beaucoup pour nous et aide d'autres voyageurs à choisir.\n\nLaisser un avis (1 minute) : {{review_url}}\n\nMerci et à bientôt,\nL'équipe {{agency_name}}`,
    ar: `مرحباً {{client_first_name}}،\n\nمرحباً بعودتكم من {{package_title}}! رأيكم يهمنا كثيراً ويساعد مسافرين آخرين على الاختيار.\n\nاترك رأيك (دقيقة واحدة): {{review_url}}\n\nشكراً وإلى اللقاء،\nفريق {{agency_name}}`,
  },
  booking_abandoned: {
    fr: `Bonjour {{client_first_name}},\n\nVous regardiez {{package_title}} : voulez-vous qu'un conseiller vous aide à finaliser ?\n\nVoir le voyage : {{package_url}}${sig}`,
    ar: "",
  },
  prereservation_received: {
    fr: `Bonjour {{client_first_name}},\n\nNous avons bien reçu votre pré-réservation {{reservation_ref}} pour {{package_title}} (départ le {{travel_start}}).\n\nNotre équipe étudie votre dossier et vérifie les disponibilités auprès de l'hôtel. Nous revenons vers vous au plus vite avec notre offre.\n\nSuivre votre dossier : {{dossier_url}}${sig}`,
    ar: `مرحباً {{client_first_name}}،\n\nتوصلنا بطلب الحجز المبدئي {{reservation_ref}} الخاص بـ {{package_title}} (الانطلاق يوم {{travel_start}}).\n\nفريقنا يدرس ملفكم ويتحقق من توفر الغرف لدى الفندق، وسنعود إليكم بعرضنا في أقرب وقت.\n\nمتابعة ملفكم: {{dossier_url}}${sigAr}`,
  },
  offer_sent: {
    fr: `Bonjour {{client_first_name}},\n\nVotre offre pour {{package_title}} est prête (dossier {{reservation_ref}}, total {{total}} DH).\n\nVous y trouverez la fiche de réservation et les conditions de vente et d'annulation. Pour garder vos chambres, merci de l'accepter avant le {{deadline_at}}.\n\nVoir et accepter l'offre : {{dossier_url}}${sig}`,
    ar: `مرحباً {{client_first_name}}،\n\nعرضكم الخاص بـ {{package_title}} جاهز (الملف {{reservation_ref}}، المجموع {{total}} درهم).\n\nيتضمن استمارة الحجز وشروط البيع والإلغاء. للاحتفاظ بالغرف، يرجى قبوله قبل {{deadline_at}}.\n\nالاطلاع على العرض وقبوله: {{dossier_url}}${sigAr}`,
  },
  offer_reminder: {
    fr: `Bonjour {{client_first_name}},\n\nPetit rappel : votre offre pour {{package_title}} (dossier {{reservation_ref}}) est à accepter avant le {{deadline_at}}. Passé ce délai, les chambres seront libérées.\n\nAccepter l'offre : {{dossier_url}}${sig}`,
    ar: "",
  },
  offer_accepted: {
    fr: `Merci {{client_first_name}}, votre offre est acceptée (dossier {{reservation_ref}}).\n\nPour confirmer votre réservation, l'acompte de {{deposit_amount}} DH est à régler avant le {{deadline_at}} : à l'agence, par virement ou par versement. Les modalités sont dans votre dossier.\n\nAprès paiement, vous pouvez y déposer votre reçu : {{dossier_url}}${sig}`,
    ar: `شكراً {{client_first_name}}، تم قبول العرض (الملف {{reservation_ref}}).\n\nلتأكيد الحجز، يرجى أداء التسبيق ({{deposit_amount}} درهم) قبل {{deadline_at}}: بالوكالة أو بتحويل أو إيداع بنكي. التفاصيل في ملفكم.\n\nبعد الأداء، يمكنكم إرفاق وصل الأداء هنا: {{dossier_url}}${sigAr}`,
  },
  payment_reminder_deadline: {
    fr: `Bonjour {{client_first_name}},\n\nRappel : l'acompte de {{deposit_amount}} DH de votre dossier {{reservation_ref}} est attendu avant le {{deadline_at}}. Sans paiement ni reçu à cette date, la pré-réservation sera annulée.\n\nModalités et dépôt du reçu : {{dossier_url}}${sig}`,
    ar: "",
  },
  payment_proof_received: {
    fr: `Bonjour {{client_first_name}},\n\nNous avons bien reçu votre reçu de paiement pour le dossier {{reservation_ref}}. Notre équipe le vérifie ; aucun délai ne court en attendant.\n\nVotre dossier : {{dossier_url}}${sig}`,
    ar: "",
  },
  payment_proof_rejected: {
    fr: `Bonjour {{client_first_name}},\n\nNous n'avons pas pu valider le reçu déposé pour le dossier {{reservation_ref}}. Le motif et la nouvelle échéance ({{deadline_at}}) sont indiqués dans votre dossier.\n\nDéposer un nouveau reçu : {{dossier_url}}\n\nL'équipe {{agency_name}} — {{agency_phone}}`,
    ar: "",
  },
  prereservation_expired: {
    fr: `Bonjour {{client_first_name}},\n\nLe délai de votre pré-réservation {{reservation_ref}} ({{package_title}}) est dépassé : elle a été annulée et les chambres ont été libérées.\n\nVous pouvez refaire une demande à tout moment, ou nous appeler au {{agency_phone}}.${sig}`,
    ar: "",
  },
  prereservation_declined: {
    fr: `Bonjour {{client_first_name}},\n\nNous sommes désolés : nous n'avons pas pu confirmer de disponibilité pour votre demande {{reservation_ref}} ({{package_title}}, départ le {{travel_start}}).\n\nLe détail est dans votre dossier : {{dossier_url}}\nPour une autre date ou un autre hôtel : {{agency_phone}}${sig}`,
    ar: "",
  },
  documents_request: {
    fr: `Bonjour {{client_first_name}},\n\nPour préparer votre voyage {{package_title}} (dossier {{reservation_ref}}), merci de déposer les pièces de chaque voyageur (passeport ou CIN selon le voyage) dans votre dossier en ligne : {{dossier_url}}\n\nLes fichiers sont conservés de façon confidentielle.${sig}`,
    ar: "",
  },
  documents_reminder: {
    fr: `Bonjour {{client_first_name}},\n\nIl manque encore des pièces de voyageurs pour votre dossier {{reservation_ref}} (départ le {{travel_start}}). Merci de les déposer dès que possible : {{dossier_url}}${sig}`,
    ar: "",
  },
};

export const LOCAL_TEXT_MAX = 1500;
const VAR = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

/** Variables utilisées par un texte, et celles qui n'existent pas. */
export function textVariables(text: string): { used: string[]; unknown: string[] } {
  const used = [...new Set([...String(text ?? "").matchAll(VAR)].map((m) => m[1]))];
  return { used, unknown: used.filter((k) => !WA_VARIABLES.some((v) => v.key === k)) };
}

/** Texte rempli avec les valeurs du dossier ; une variable sans valeur → `missing` (l'envoi n'a pas lieu). */
export function renderText(text: string, values: Record<string, string>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = String(text ?? "").replace(VAR, (_m, key: string) => {
    const v = String(values[key] ?? "").trim();
    if (!v) missing.push(key);
    return v;
  });
  return { text: out.trim(), missing: [...new Set(missing)] };
}

export interface WwebSettings {
  guardrails: WwebGuardrails;
  /** Texte par déclencheur et par langue (vide en arabe : le texte français part). */
  texts: Record<string, LocalText>;
}

const cleanText = (v: unknown) =>
  typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[^\S\n]+\n/g, "\n").trim().slice(0, LOCAL_TEXT_MAX) : null;

/** Réglage `wweb` (chat_settings) : garde-fous bornés, textes (défauts pour un déclencheur jamais modifié). */
export function parseWwebSettings(raw: unknown): WwebSettings {
  const r = isObj(raw) ? raw : {};
  const t = isObj(r.texts) ? r.texts : {};
  const texts: Record<string, LocalText> = {};
  for (const trig of WA_TRIGGERS) {
    const v = isObj(t[trig.key]) ? t[trig.key] : {};
    const def = DEFAULT_WWEB_TEXTS[trig.key] ?? { fr: "", ar: "" };
    texts[trig.key] = { fr: cleanText(v.fr) ?? def.fr, ar: cleanText(v.ar) ?? def.ar };
  }
  return { guardrails: parseGuardrails(r.guardrails), texts };
}

/** Texte à envoyer pour ce déclencheur et cette langue (repli : français). */
export function textFor(s: WwebSettings, trigger: string, language: string | null): string {
  const t = s.texts[trigger];
  if (!t) return "";
  return (String(language ?? "").startsWith("ar") && t.ar) || t.fr || "";
}

/* ── Événements du worker ─────────────────────────────────────────────── */

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const digits = (v: unknown) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 8 && d.length <= 15 ? d : null;
};
const lidOf = (v: unknown) => (typeof v === "string" && /^lid:\d{5,25}$/.test(v) ? v : null);
const at = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date();
};
const TYPES = new Set(["text", "image", "video", "audio", "document", "sticker", "location", "contacts", "button", "interactive", "poll", "other"]);
const MEDIA_LABEL: Record<string, string> = { image: "[Photo]", video: "[Vidéo]", audio: "[Message vocal]", document: "[Document]", sticker: "[Autocollant]", contacts: "[Contact partagé]", poll: "[Sondage]", other: "[Message]" };
const STATUS = new Set(["sent", "delivered", "read", "failed"]);

export interface WwebWorkerState {
  state: "ready" | "disconnected" | "qr" | "authenticated";
  reason: string | null;
}

/** Changement d'état de la connexion envoyé par le worker (traité tout de suite, pas mis en file). */
export function parseWorkerState(body: unknown): WwebWorkerState | null {
  if (!isObj(body) || body.event !== "state") return null;
  const state = ["ready", "disconnected", "qr", "authenticated"].includes(body.state) ? body.state : null;
  return state ? { state, reason: str(body.reason, 40) } : null;
}

/** Clé de dédoublonnage d'un événement (table wa_webhook_events). */
export function wwebEventKey(body: unknown): string | null {
  if (!isObj(body)) return null;
  const id = str(body.id, 250);
  if (!id) return null;
  if (body.event === "message" || body.event === "outgoing") return `wweb:${body.event}:${id}`;
  if (body.event === "ack" && STATUS.has(body.status)) return `wweb:ack:${id}:${body.status}`;
  return null;
}

/**
 * Événement du worker → même forme que les webhooks Kapso (WaEvent) : le
 * message entre dans le même parcours (contact par numéro, conversation,
 * agent, inbox).
 */
export function parseWwebEvent(body: unknown): WaEvent[] {
  if (!isObj(body)) return [];
  const id = str(body.id, 250);
  if (!id) return [];
  const base: WaMessage = {
    wamid: wwebWamid(id), direction: "in", timestamp: at(body.timestamp), type: "text", text: "", phone: null, bsuid: null, parentBsuid: null, username: null,
    contactName: null, kapsoConversationId: null, mediaUrl: null, mediaType: null, transcript: null, origin: "wweb", status: "received", templateName: null, errors: [],
  };
  const type = TYPES.has(body.type) ? String(body.type) : "other";
  const text = str(body.body, 4096) ?? (type === "text" ? "" : MEDIA_LABEL[type] ?? "");
  if (body.event === "message") {
    const phone = digits(body.from);
    const lid = lidOf(body.lid);
    if (!phone && !lid) return [];
    return [{
      event: "whatsapp.message.received",
      message: { ...base, type, text, phone, bsuid: phone ? null : lid, contactName: str(body.name, 120), mediaType: body.hasMedia ? type : null },
      conversation: null,
    }];
  }
  if (body.event === "outgoing") {
    const phone = digits(body.to);
    const lid = lidOf(body.lid);
    if (!phone && !lid) return [];
    return [{ event: "whatsapp.message.sent", message: { ...base, direction: "out", type, text, phone, bsuid: phone ? null : lid, status: "sent" }, conversation: null }];
  }
  if (body.event === "ack" && STATUS.has(body.status)) {
    return [{
      event: `whatsapp.message.${body.status}`,
      message: { ...base, direction: "out", origin: "wweb_ack", status: String(body.status), ...(body.status === "failed" ? { errors: [{ code: "wweb_ack_error", title: "Message refusé par WhatsApp" }] } : {}) },
      conversation: null,
    }];
  }
  return [];
}
