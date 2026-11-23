// Dashboard → WhatsApp (inbox WhatsApp + chat du site, automatisations,
// modèles, agent, contacts, statistiques). Appels de l'API (api/src/chat,
// api/src/whatsapp) et fonctions pures testées dans whatsapp.test.js.
import { request } from "./api";
import { STEP_STATE, setupProgress } from "./socialSetup";

export { STEP_STATE, setupProgress };

/** Adresse du webhook à déclarer chez Kapso (API de production). */
export const WEBHOOK_URL = "https://api-followmetravel.oneiro-lego.com/v1/whatsapp/webhook";

const enc = encodeURIComponent;
const clean = (q) => Object.fromEntries(Object.entries(q || {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/* ── Inbox ─────────────────────────────────────────────────────────── */

export const listConversations = (q) => request("GET", "/v1/conversations", { query: clean(q) });
export const getConversation = (id) => request("GET", `/v1/conversations/${enc(id)}`);
export const replyConversation = (id, text) => request("POST", `/v1/conversations/${enc(id)}/messages`, { body: { text } });
export const addNote = (id, text) => request("POST", `/v1/conversations/${enc(id)}/notes`, { body: { text } });
/** body : { assignedTo }, { action: "takeover" | "handback" }, { agentDisabled }, { status: "open" | "closed" }, { read: true } */
/** Suppression définitive (admin) : conversations, messages et réponses de l'assistant. */
export const deleteConversations = (ids) => request("POST", "/v1/conversations/delete", { body: { ids } });
export const updateConversation = (id, body) => request("PATCH", `/v1/conversations/${enc(id)}`, { body });
/** Programme d'un voyage ou d'une Omra en fichier (WhatsApp Web) : brochure partageable, sinon le PDF de l'agence. */
export const sendProgramme = (id, packageId, caption) => request("POST", `/v1/conversations/${enc(id)}/programme`, { body: caption ? { packageId, caption } : { packageId } });
export const sendTemplate = (id, { name, language, values }) => request("POST", `/v1/conversations/${enc(id)}/template`, { body: { name, language, values } });
export const regenerateSuggestion = (id) => request("POST", `/v1/conversations/${enc(id)}/regenerate`);
export const approveSuggestion = (runId, text) => request("POST", `/v1/agent-runs/${enc(runId)}/approve`, { body: text === undefined ? {} : { text } });
export const rejectSuggestion = (runId, reason) => request("POST", `/v1/agent-runs/${enc(runId)}/reject`, { body: reason ? { reason } : {} });

/* ── Réglages, modèles, agent ──────────────────────────────────────── */

export const getOverview = () => request("GET", "/v1/chat-admin/overview");
export const saveSetting = (key, value) => request("PUT", `/v1/chat-admin/settings/${enc(key)}`, { body: { value } });
export const testConnection = () => request("POST", "/v1/chat-admin/test-connection");
export const syncTemplates = () => request("POST", "/v1/chat-admin/templates/sync");
export const saveMapping = (name, language, mapping) => request("PUT", `/v1/chat-admin/templates/${enc(name)}/${enc(language)}/mapping`, { body: { mapping } });
export const listOutbox = (status) => request("GET", "/v1/chat-admin/outbox", { query: clean({ status }) });
export const reconcileNow = () => request("POST", "/v1/chat-admin/reconcile");
export const listContacts = (q) => request("GET", "/v1/chat-admin/contacts", { query: clean(q) });
export const updateContact = (id, body) => request("PATCH", `/v1/chat-admin/contacts/${enc(id)}`, { body });
export const saveKnowledge = (entry) => request("PUT", "/v1/chat-admin/knowledge", { body: entry });
export const deleteKnowledge = (id) => request("DELETE", `/v1/chat-admin/knowledge/${enc(id)}`);
export const simulate = (channel, messages) => request("POST", "/v1/chat-admin/simulate", { body: { channel, messages } });
export const listRuns = (q) => request("GET", "/v1/chat-admin/runs", { query: clean(q) });
export const getStats = (from, to) => request("GET", "/v1/chat-admin/stats", { query: clean({ from, to }) });
export const getAiSettings = () => request("GET", "/v1/settings/ai");

/* ── WhatsApp Web (worker, QR code) — l'API relaie, le navigateur ne voit jamais le worker ── */

export const getWwebStatus = () => request("GET", "/v1/chat-admin/wweb/status");
export const wwebLogout = () => request("POST", "/v1/chat-admin/wweb/logout");
export const wwebRestart = () => request("POST", "/v1/chat-admin/wweb/restart");
export const wwebResume = () => request("POST", "/v1/chat-admin/wweb/resume");
export const setProvider = (provider) => request("PUT", "/v1/chat-admin/wweb/provider", { body: { provider } });

/** Relance « réservation abandonnée » sur WhatsApp (Relances). */
export const waAbandonFollowup = (userId, packageId) => request("POST", "/v1/whatsapp/abandon-followup", { body: { userId, packageId } });

/** 404 : API pas encore à jour ; 403 : rôle insuffisant. */
export const isUnavailable = (e) => e?.code === 404;
export const isForbidden = (e) => e?.code === 403;

/* ── Libellés ──────────────────────────────────────────────────────── */

export const ORIGIN_LABELS = {
  contact: "Client",
  agent: "Assistant",
  human_dashboard: "Conseiller",
  human_kapso: "Conseiller (Kapso / app)",
  system: "Système",
  campaign: "Relance",
};

export const DECISION_LABELS = {
  pending: { label: "À valider", cls: "warn" },
  sent: { label: "Envoyée telle quelle", cls: "ok" },
  edited: { label: "Envoyée modifiée", cls: "ok" },
  auto_sent: { label: "Envoyée automatiquement", cls: "ok" },
  rejected: { label: "Rejetée", cls: "muted" },
  blocked: { label: "Bloquée (validateur)", cls: "danger" },
  handoff: { label: "Transfert à un conseiller", cls: "info" },
  superseded: { label: "Remplacée", cls: "muted" },
  simulated: { label: "Simulation", cls: "muted" },
  error: { label: "Erreur", cls: "danger" },
};

export const decisionMeta = (d) => DECISION_LABELS[d] || { label: d || "—", cls: "muted" };

export const MESSAGE_STATUS = {
  received: "Reçu",
  pending: "Envoi…",
  sent: "Envoyé",
  delivered: "Distribué",
  read: "Lu",
  failed: "Échec",
};

export const CHANNEL_LABELS = { whatsapp: "WhatsApp", web: "Chat du site" };

export const VIEWS = [
  { key: "all", label: "Toutes" },
  { key: "mine", label: "Les miennes" },
  { key: "unassigned", label: "Non attribuées" },
  { key: "awaiting", label: "Réponse de l'assistant à valider" },
  { key: "handoff", label: "Transférées" },
  { key: "outside", label: "Hors fenêtre 24 h" },
];

export const AGENT_MODES = [
  { key: "off", label: "Désactivé" },
  { key: "suggestion", label: "Suggestion (un conseiller valide)" },
  { key: "auto", label: "Automatique" },
];

export const LANG_LABELS = { fr: "Français", ar: "Arabe", darija: "Darija", en: "Anglais" };
export const WEEKDAYS = [
  { key: "1", label: "Lundi" },
  { key: "2", label: "Mardi" },
  { key: "3", label: "Mercredi" },
  { key: "4", label: "Jeudi" },
  { key: "5", label: "Vendredi" },
  { key: "6", label: "Samedi" },
  { key: "0", label: "Dimanche" },
];

export const TOOL_LABELS = {
  search_catalog: "Recherche dans le catalogue",
  get_package: "Détail d'un voyage",
  get_availability: "Places restantes",
  quote_price: "Calcul du prix (serveur)",
  omra_programs: "Programmes Omra",
  faq_search: "FAQ et infos de l'agence",
  create_lead: "Créer un prospect",
  send_booking_link: "Lien de réservation",
  get_my_bookings: "Dossiers du client",
  get_balance: "Solde d'un dossier",
  schedule_callback: "Programmer un rappel",
  send_programme: "Envoyer le programme (WhatsApp)",
  handoff_to_human: "Passer la main (toujours actif)",
};

const SITE_KINDS = ["hero-slide", "site-contact", "email-settings", "agency"];

/** Objet JSON (texte ou objet déjà lu), ou null. */
function jsonOf(v) {
  if (v && typeof v === "object") return v;
  if (typeof v !== "string" || !v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

/**
 * Voyages et programmes Omra proposables dans « Envoyer le programme » :
 * ni brouillon ni inactif, ni réglage du site. `brochure` : la fiche importée
 * part si elle est partageable, sinon le programme PDF de l'agence.
 */
export function programmeChoices(docs) {
  const out = [];
  for (const d of docs || []) {
    if (["draft", "inactive"].includes(String(d?.status ?? ""))) continue;
    const blob = jsonOf(d.data) || {};
    if (SITE_KINDS.includes(blob?.kind)) continue;
    const omra = blob?.kind === "omra";
    const label = String((omra ? blob.text?.fr?.title || blob.text?.ar?.title : null) || d.title || blob.destination || "Sans titre").trim();
    const b = jsonOf(d.brochure);
    out.push({ id: d.$id, label, group: omra ? "Omra" : "Voyages", brochure: b?.fileId ? (b.shareable === true ? "shareable" : "private") : null });
  }
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label, "fr"));
}

export const CONSENT_SOURCES = {
  booking_form: "Formulaire de réservation",
  contact_form: "Formulaire de contact",
  quote_form: "Demande de devis",
  web_chat: "Chat du site",
  client_space: "Espace client",
};

/* ── Formats ───────────────────────────────────────────────────────── */

/** Fenêtre de 24 h de WhatsApp : ouverte / fermée et temps restant. */
export function windowState(conv, now = Date.now()) {
  if (!conv) return { open: false, label: "" };
  if (conv.channel === "web") return { open: true, label: "Chat du site : réponse libre" };
  // WhatsApp Web : pas de fenêtre de 24 h, mais jamais de message à un contact qui ne nous a pas écrit.
  if (conv.provider === "wweb") {
    return conv.freeReply
      ? { open: true, label: "WhatsApp Web : réponse libre", wweb: true }
      : { open: false, label: "WhatsApp Web : ce contact ne nous a jamais écrit", wweb: true };
  }
  const end = conv.cswExpiresAt ? Date.parse(conv.cswExpiresAt) : NaN;
  if (!Number.isFinite(end) || end <= now) return { open: false, label: "Fenêtre 24 h fermée : modèle obligatoire" };
  const min = Math.floor((end - now) / 60_000);
  const h = Math.floor(min / 60);
  return { open: true, label: `Fenêtre 24 h : ${h ? `${h} h ${String(min % 60).padStart(2, "0")}` : `${min} min`} restantes`, minutes: min };
}

/** Secondes → « 45 s », « 12 min », « 2 h 05 », « 3 j ». */
export function formatDuration(seconds) {
  const s = Number(seconds);
  if (seconds === null || seconds === undefined || !Number.isFinite(s)) return "—";
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${String(m % 60).padStart(2, "0")}`;
  return `${Math.round(h / 24)} j`;
}

export const pct = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : `${Math.round(Number(v) * 1000) / 10} %`);
export const usd = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : `${Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 4 })} $`);

/** Date/heure courte d'un message : « 14:32 » aujourd'hui, sinon « 12 nov. 14:32 ». */
export function msgTime(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} ${time}`;
}

/* ── Variables des modèles ─────────────────────────────────────────── */

const slotKey = (s) => `${s.component}:${s.index ?? ""}:${s.key}`;

/** Libellé d'un emplacement : « Corps {{1}} », « Bouton 1 {{1}} ». */
export const slotLabel = (s) => (s.component === "button" ? `Bouton ${Number(s.index ?? 0) + 1} {{${s.key}}}` : `${s.component === "header" ? "En-tête" : "Corps"} {{${s.key}}}`);

/** Emplacements du modèle + correspondance enregistrée → lignes éditables { ...slot, source }. */
export function mappingRows(slots, mapping) {
  const saved = new Map((Array.isArray(mapping) ? mapping : []).map((m) => [slotKey(m), m.source]));
  return (Array.isArray(slots) ? slots : []).map((s) => ({ component: s.component, key: s.key, ...(s.index !== undefined ? { index: s.index } : {}), source: saved.get(slotKey(s)) || "" }));
}

/** Lignes → corps de PUT …/mapping (les lignes sans source sont ignorées). */
export const mappingPayload = (rows) => rows.filter((r) => r.source).map((r) => ({ component: r.component, key: r.key, ...(r.index !== undefined ? { index: r.index } : {}), source: r.source }));

/** Un modèle prêt à partir : toutes ses variables ont une source. */
export const mappingComplete = (slots, mapping) => mappingRows(slots, mapping).every((r) => r.source);

/** Texte du modèle avec les exemples des variables (aperçu). */
export function previewBody(body, rows, variables) {
  const ex = new Map((variables || []).map((v) => [v.key, v.example]));
  const byKey = new Map(rows.filter((r) => r.component === "body").map((r) => [r.key, r.source]));
  return String(body || "").replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, k) => (byKey.get(k) ? `[${ex.get(byKey.get(k)) ?? byKey.get(k)}]` : m));
}

/**
 * Textes proposés à soumettre à Meta (catégorie UTILITY, sauf la relance),
 * en français et en arabe, avec la source de chaque variable {{n}}.
 */
export const PROPOSED_TEMPLATES = {
  reservation_created: {
    name: "fmt_reservation_recue",
    vars: ["client_first_name", "reservation_ref", "package_title", "client_space_url"],
    fr: "Bonjour {{1}}, nous avons bien reçu votre demande de réservation {{2}} pour « {{3}} ». Un conseiller Follow Me Travel vous contacte rapidement pour la confirmer. Suivi de votre dossier : {{4}}",
    ar: "مرحبا {{1}}، توصلنا بطلب الحجز رقم {{2}} لرحلة « {{3}} ». سيتصل بك أحد مستشاري Follow Me Travel قريبا لتأكيده. تتبع ملفك: {{4}}",
  },
  reservation_confirmed: {
    name: "fmt_reservation_confirmee",
    vars: ["client_first_name", "reservation_ref", "package_title", "travel_start", "client_space_url"],
    fr: "Bonjour {{1}}, votre réservation {{2}} « {{3}} » est confirmée. Départ le {{4}}. Votre fiche, votre facture et votre échéancier sont dans votre espace client : {{5}}",
    ar: "مرحبا {{1}}، تم تأكيد حجزك رقم {{2}} « {{3}} ». تاريخ الانطلاق: {{4}}. تجد بطاقة الحجز والفاتورة وجدول الأداءات في فضائك: {{5}}",
  },
  payment_recorded: {
    name: "fmt_paiement_enregistre",
    vars: ["client_first_name", "payment_amount", "reservation_ref", "remaining", "client_space_url"],
    fr: "Bonjour {{1}}, nous avons enregistré un paiement de {{2}} DH sur votre dossier {{3}}. Reste à régler : {{4}} DH. Détail : {{5}}",
    ar: "مرحبا {{1}}، سجلنا دفعة بقيمة {{2}} درهم في ملفك {{3}}. المبلغ المتبقي: {{4}} درهم. التفاصيل: {{5}}",
  },
  reservation_paid: {
    name: "fmt_dossier_solde",
    vars: ["client_first_name", "reservation_ref", "package_title", "client_space_url"],
    fr: "Bonjour {{1}}, votre dossier {{2}} « {{3}} » est entièrement réglé. Merci ! Vos documents de voyage seront disponibles dans votre espace client : {{4}}",
    ar: "مرحبا {{1}}، تم أداء ملفك {{2}} « {{3}} » بالكامل. شكرا لك! ستجد وثائق السفر في فضائك: {{4}}",
  },
  payment_upcoming: {
    name: "fmt_echeance_rappel",
    vars: ["client_first_name", "installment_label", "reservation_ref", "installment_amount", "installment_due_date", "client_space_url"],
    fr: "Bonjour {{1}}, rappel : l'échéance « {{2}} » de votre dossier {{3}} ({{4}} DH) est prévue le {{5}}. Détail et coordonnées bancaires : {{6}}",
    ar: "مرحبا {{1}}، تذكير: القسط « {{2}} » لملفك {{3}} ({{4}} درهم) مستحق بتاريخ {{5}}. التفاصيل ومعلومات الحساب البنكي: {{6}}",
  },
  payment_overdue: {
    name: "fmt_echeance_retard",
    vars: ["client_first_name", "installment_label", "reservation_ref", "installment_amount", "installment_due_date", "client_space_url"],
    fr: "Bonjour {{1}}, l'échéance « {{2}} » de votre dossier {{3}} ({{4}} DH, prévue le {{5}}) n'est pas encore réglée. Si vous avez déjà payé, merci de ne pas tenir compte de ce message. Détail : {{6}}",
    ar: "مرحبا {{1}}، القسط « {{2}} » لملفك {{3}} ({{4}} درهم، المستحق بتاريخ {{5}}) لم يتم أداؤه بعد. إذا قمت بالأداء، المرجو عدم اعتبار هذه الرسالة. التفاصيل: {{6}}",
  },
  passport_missing: {
    name: "fmt_passeport_manquant",
    vars: ["client_first_name", "package_title", "travel_start", "reservation_ref", "client_space_url"],
    fr: "Bonjour {{1}}, votre départ « {{2}} » approche ({{3}}). Des informations de passeport manquent sur votre dossier {{4}} : merci de les compléter dans votre espace client sécurisé : {{5}}. Ne les envoyez pas par message.",
    ar: "مرحبا {{1}}، موعد رحلتك « {{2}} » يقترب ({{3}}). تنقص معلومات جواز السفر في ملفك {{4}}: المرجو إكمالها في فضائك الآمن: {{5}}. لا ترسلها عبر الرسائل.",
  },
  reservation_cancelled: {
    name: "fmt_reservation_annulee",
    vars: ["client_first_name", "reservation_ref", "package_title", "agency_phone"],
    fr: "Bonjour {{1}}, votre réservation {{2}} « {{3}} » est annulée. Pour toute question, répondez à ce message ou appelez-nous au {{4}}.",
    ar: "مرحبا {{1}}، تم إلغاء حجزك رقم {{2}} « {{3}} ». لأي سؤال، أجب على هذه الرسالة أو اتصل بنا على {{4}}.",
  },
  reservation_completed: {
    name: "fmt_voyage_termine",
    vars: ["client_first_name", "package_title"],
    fr: "Bonjour {{1}}, bon retour de « {{2}} » ! Merci d'avoir voyagé avec Follow Me Travel. Une question ou un retour sur votre voyage ? Répondez simplement à ce message.",
    ar: "مرحبا {{1}}، عودة ميمونة من « {{2}} »! شكرا لسفرك مع Follow Me Travel. لأي سؤال أو ملاحظة حول رحلتك، أجب ببساطة على هذه الرسالة.",
  },
  booking_abandoned: {
    name: "fmt_relance_reservation",
    vars: ["client_first_name", "package_title", "package_url"],
    fr: "Bonjour {{1}}, vous regardiez « {{2}} ». Des places sont encore disponibles : finalisez votre demande ici {{3}} ou répondez à ce message, un conseiller vous aide.",
    ar: "مرحبا {{1}}، كنت تطلع على « {{2}} ». لا تزال هناك أماكن متاحة: أكمل طلبك هنا {{3}} أو أجب على هذه الرسالة وسيساعدك أحد مستشارينا.",
  },
};

/** Correspondance proposée pour un modèle positionnel {{1}}… d'après le texte proposé du déclencheur qui l'utilise. */
export function suggestMapping(slots, triggerKey) {
  const p = PROPOSED_TEMPLATES[triggerKey];
  if (!p) return null;
  const rows = mappingRows(slots, []);
  return rows.map((r) => (r.component === "body" && /^\d+$/.test(r.key) && p.vars[Number(r.key) - 1] ? { ...r, source: p.vars[Number(r.key) - 1] } : r));
}

/** Déclencheurs qui utilisent ce modèle (nom). */
export const triggersUsing = (triggers, name) => Object.entries(triggers || {}).filter(([, t]) => t?.template === name).map(([k]) => k);

/* ── WhatsApp Web : fournisseur, connexion, textes, garde-fous ─────── */

export const PROVIDERS = [
  {
    key: "kapso",
    label: "API officielle (Kapso)",
    text: "Numéro connecté à l'API Cloud de Meta via Kapso. Les messages envoyés par l'agence d'elle-même passent par des modèles approuvés par Meta ; aucun risque de blocage lié à l'outil.",
  },
  {
    key: "wweb",
    label: "WhatsApp Web (QR code)",
    text: "Le numéro de l'agence, connecté comme un ordinateur (Appareils connectés). Pas de modèle Meta : chaque notification part avec son texte local. WhatsApp n'autorise pas officiellement l'automatisation : risque de blocage du numéro, limité par les garde-fous ci-dessous.",
  },
];

/** Défauts si l'API ne renvoie pas encore le catalogue WhatsApp Web. */
export const GUARDRAIL_FIELDS = [
  { key: "minDelaySeconds", label: "Attente minimale entre deux notifications (secondes)", fallback: [5, 120] },
  { key: "maxDelaySeconds", label: "Attente maximale entre deux notifications (secondes)", fallback: [5, 300] },
  { key: "maxPerHour", label: "Notifications automatiques par heure, au plus", fallback: [1, 60] },
  { key: "maxPerDay", label: "Notifications automatiques par 24 h, au plus", fallback: [1, 300] },
  { key: "failureThreshold", label: "Échecs d'affilée avant de suspendre les envois", fallback: [2, 10] },
];

/** Garde-fous saisis → valeurs dans les bornes (même règle que l'API). */
export function clampGuardrails(g, bounds = {}) {
  const out = { ...(g || {}) };
  for (const f of GUARDRAIL_FIELDS) {
    const [min, max] = bounds[f.key] || f.fallback;
    const n = Math.round(Number(out[f.key]));
    out[f.key] = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
  }
  out.maxDelaySeconds = Math.max(out.minDelaySeconds, out.maxDelaySeconds);
  out.maxPerDay = Math.max(out.maxPerHour, out.maxPerDay);
  out.allowMarketing = out.allowMarketing === true;
  out.strictKnownContacts = out.strictKnownContacts === true;
  return out;
}

const VAR_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

/** Variables d'un texte local : utilisées, inconnues du catalogue. */
export function localTextVars(text, variables = []) {
  const known = new Set((variables || []).map((v) => v.key));
  const used = [...new Set([...String(text || "").matchAll(VAR_RE)].map((m) => m[1]))];
  return { used, unknown: used.filter((k) => !known.has(k)) };
}

/** Aperçu d'un texte local avec les exemples des variables (variable inconnue laissée telle quelle). */
export function previewLocalText(text, variables = []) {
  const ex = new Map((variables || []).map((v) => [v.key, v.example]));
  return String(text || "").replace(VAR_RE, (m, k) => (ex.has(k) ? ex.get(k) : m));
}

/** Insère `{{clé}}` dans un texte à la position du curseur. */
export function insertVariable(text, key, start, end) {
  const s = String(text || "");
  const a = Number.isInteger(start) ? start : s.length;
  const b = Number.isInteger(end) ? end : a;
  const token = `{{${key}}}`;
  return { text: `${s.slice(0, a)}${token}${s.slice(b)}`, caret: a + token.length };
}

const PHASE_LABELS = {
  starting: "Démarrage du navigateur…",
  waiting_scan: "En attente du scan du QR code",
  syncing: "Connexion acceptée, synchronisation des conversations…",
  connected: "Connecté",
  reconnecting: "Connexion perdue : nouvel essai automatique",
  logged_out: "Appareil déconnecté",
  qr_timeout: "QR code expiré",
  auth_failure: "Session refusée par WhatsApp",
  banned: "Numéro restreint par WhatsApp",
};

/**
 * État affiché de la connexion WhatsApp Web (GET /v1/chat-admin/wweb/status) :
 * ton, titre, explication, QR code à montrer, actions possibles.
 */
export function wwebView(res, now = Date.now()) {
  if (!res) return { tone: "muted", title: "Lecture de l'état…", text: "", qr: null, canLogout: false, canRestart: false };
  if (!res.configured) {
    return { tone: "warn", title: "Service WhatsApp Web non installé", text: "Le serveur n'a pas l'adresse du service WhatsApp Web ou son secret (WWEB_URL, WWEB_SHARED_SECRET) : voir infra/k8s/README.md.", qr: null, canLogout: false, canRestart: false };
  }
  if (!res.worker) {
    return { tone: "danger", title: "Service WhatsApp Web injoignable", text: res.workerError || "Le service ne répond pas. Il redémarre peut-être : réessayez dans une minute.", qr: null, canLogout: false, canRestart: true };
  }
  const w = res.worker;
  const phase = PHASE_LABELS[w.phase] || "";
  const qr = w.state === "qr" && w.qr?.dataUrl && Date.parse(w.qr.expiresAt) > now ? w.qr : null;
  if (w.state === "ready") {
    const who = [w.me?.pushname, w.me?.number ? `+${w.me.number}` : ""].filter(Boolean).join(" · ");
    return { tone: "ok", title: "Connecté", text: who ? `Numéro connecté : ${who}.` : "Numéro connecté.", qr: null, canLogout: true, canRestart: true };
  }
  if (w.state === "authenticated") return { tone: "info", title: "Connexion en cours", text: phase, qr: null, canLogout: true, canRestart: true };
  if (w.state === "qr") {
    return { tone: "info", title: "QR code à scanner", text: qr ? "Sur le téléphone de l'agence : WhatsApp › Appareils connectés › Connecter un appareil, puis visez ce QR code." : "Nouveau QR code en préparation…", qr, canLogout: false, canRestart: true };
  }
  const tone = w.phase === "banned" ? "danger" : w.phase === "reconnecting" || w.phase === "starting" ? "info" : "warn";
  return { tone, title: phase || "Déconnecté", text: w.lastError || (w.phase === "starting" ? "Le QR code s'affiche dans quelques secondes." : "Cliquez sur Redémarrer pour afficher un QR code."), qr: null, canLogout: false, canRestart: true };
}

/** « il y a 3 min », « il y a 2 h », date sinon. */
export function sinceLabel(iso, now = Date.now()) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86_400) return `il y a ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

/* ── Mise en route ─────────────────────────────────────────────────── */

/**
 * Étapes de mise en route du module (fonction pure).
 * @param {object} o
 * @param {object|null} o.overview  GET /v1/chat-admin/overview (null : non lu)
 * @param {boolean|null} o.aiConfigured  clé du fournisseur de l'agent présente (null : inconnu)
 * @param {boolean} o.metaVerified  vérification Meta déclarée faite (case cochée dans le navigateur)
 */
export function whatsappSetup({ overview = null, aiConfigured = null, metaVerified = false } = {}) {
  const conn = overview?.connection || null;
  const s = overview?.settings || {};
  const templates = overview?.templates || [];
  const approved = templates.filter((t) => t.status === "APPROVED");
  const triggers = s.triggers || {};
  const active = Object.entries(triggers).filter(([, t]) => t.enabled && t.template);
  const ready = active.filter(([, t]) => {
    const tpl = templates.find((x) => x.name === t.template && x.language === t.language);
    return tpl && tpl.status === "APPROVED" && mappingComplete(tpl.slots, tpl.mapping);
  });
  const faq = (overview?.knowledge || []).filter((k) => k.validated).length;
  const ids = !!(conn?.phoneNumberId && conn?.wabaId);
  const keyOk = !!conn?.apiKeyConfigured;
  const step = (key, title, done, text, action, extra = {}) => ({ key, title, text, state: done ? "done" : extra.blocked ? "blocked" : "todo", action, ...extra });
  const assistant = [
    step("ai", "Clé du modèle IA de l'agent", aiConfigured === true, aiConfigured === false ? "Aucune clé pour le fournisseur choisi (DeepSeek par défaut) : Paramètres → Intégrations." : "Fournisseur et modèle : Paramètres → Intégrations → Modèles IA (« Agent conversationnel »).", { label: "Intégrations", href: "/console/ia" }, { optional: aiConfigured === null }),
    step("faq", "Rédiger la FAQ de l'agent", faq >= 5, faq ? `${faq} réponse(s) validée(s).` : "Au moins 5 réponses validées (acompte, RIB, annulation, documents, Omra) en français, arabe et darija.", { label: "Agent", tab: "agent", anchor: "wa-faq" }),
    step("agent", "Activer l'assistant", !!s.agent?.enabled, "Mode suggestion : chaque réponse est validée par un conseiller. Testez d'abord avec le simulateur.", { label: "Agent", tab: "agent" }),
    step("webchat", "Ouvrir le chat du site", !!s.webchat?.enabled, "Bulle « FollowmeAgent » sur le site (mode du site : désactivé, suggestion ou automatique).", { label: "Agent", tab: "agent", anchor: "wa-webchat" }, { optional: true }),
  ];
  // WhatsApp Web : pas de Meta ni de Kapso, un QR code à scanner et des textes locaux.
  if (s.connection?.provider === "wweb") {
    const enabledTriggers = Object.values(triggers).filter((t) => t.enabled).length;
    return [
      step("wweb-server", "Installer le service WhatsApp Web", !!conn?.wwebConfigured, conn?.wwebConfigured ? "Service installé sur le serveur." : "Worker wweb déployé, WWEB_URL et WWEB_SHARED_SECRET dans les secrets de l'API (infra/k8s/README.md).", { label: "Voir", tab: "automatisations", anchor: "wa-wweb" }),
      step("wweb-scan", "Scanner le QR code", conn?.wwebState === "ready", "Bloc « Connexion WhatsApp Web » : le téléphone de l'agence → WhatsApp › Appareils connectés › Connecter un appareil.", { label: "Connexion", tab: "automatisations", anchor: "wa-wweb" }, { blocked: !conn?.wwebConfigured, reason: "Service WhatsApp Web d'abord." }),
      step("enabled", "Activer les envois", !!conn?.enabled, "Interrupteur général des envois WhatsApp (désactivé par défaut).", { label: "Activer", tab: "automatisations", anchor: "wa-wweb" }, { blocked: !conn?.wwebConfigured, reason: "Service WhatsApp Web d'abord." }),
      step("triggers", "Brancher les déclencheurs", enabledTriggers > 0, enabledTriggers ? `${enabledTriggers} notification(s) activée(s).` : "Relisez le texte de chaque notification, puis activez celles voulues (offres commerciales coupées sur WhatsApp Web).", { label: "Automatisations", tab: "automatisations", anchor: "wa-triggers" }),
      ...assistant,
    ];
  }
  return [
    step("meta", "Vérifier l'entreprise chez Meta", metaVerified, "Meta Business Suite → Paramètres → Centre de sécurité : vérification de Follow Me Travel (registre de commerce, ICE). Indispensable pour envoyer des modèles et lever les limites d'envoi.", { label: "C'est fait", tab: "automatisations", anchor: "wa-meta" }),
    step("number", "Choisir le numéro WhatsApp", !!conn?.displayPhone, conn?.displayPhone ? `Numéro : ${conn.displayPhone}.` : "Un numéro dédié (non utilisé dans l'application WhatsApp classique), de préférence le numéro de l'agence affiché sur le site.", { label: "Renseigner", tab: "automatisations", anchor: "wa-connection" }),
    step("kapso", "Créer le compte Kapso et sa clé API", keyOk, keyOk ? "Clé Kapso enregistrée." : "app.kapso.ai : connectez le numéro (Embedded Signup Meta), puis créez une clé API et collez-la dans Paramètres → Intégrations.", { label: "Intégrations", href: "/console/ia" }),
    step("ids", "Phone Number ID et WABA ID", ids, ids ? `Numéro ${conn.phoneNumberId}, compte ${conn.wabaId}.` : "Dans Kapso (fiche du numéro) : copiez le Phone Number ID et le WhatsApp Business Account ID.", { label: "Renseigner", tab: "automatisations", anchor: "wa-connection" }),
    step("webhook", "Déclarer le webhook", !!(conn?.webhookSecretConfigured && conn?.lastWebhookAt), conn?.lastWebhookAt ? `Dernier webhook reçu le ${new Date(conn.lastWebhookAt).toLocaleString("fr-FR")}.` : `Kapso → Webhooks : URL ${WEBHOOK_URL}, événements whatsapp.message.*, whatsapp.conversation.ended, whatsapp.contact.* ; collez le secret dans Paramètres → Intégrations, puis envoyez un message de test au numéro.`, { label: "Voir", tab: "automatisations", anchor: "wa-connection" }),
    step("enabled", "Activer les envois", !!conn?.enabled, "Interrupteur général des envois WhatsApp (désactivé par défaut).", { label: "Activer", tab: "automatisations", anchor: "wa-connection" }, { blocked: !keyOk || !ids, reason: "Clé et identifiants d'abord." }),
    step("templates", "Soumettre les modèles à Meta", approved.length > 0, approved.length ? `${approved.length} modèle(s) approuvé(s) sur ${templates.length}.` : "Créez les modèles proposés (onglet Modèles) dans Kapso ou WhatsApp Manager, puis synchronisez.", { label: "Modèles", tab: "templates" }),
    step("triggers", "Brancher les déclencheurs", ready.length > 0, active.length ? `${ready.length} déclencheur(s) prêt(s) sur ${active.length} activé(s).` : "Choisissez un modèle approuvé pour chaque notification et activez-la.", { label: "Automatisations", tab: "automatisations", anchor: "wa-triggers" }),
    ...assistant,
  ];
}
