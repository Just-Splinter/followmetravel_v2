// Messages whatsapp-web.js → événements envoyés à l'API (fonctions pures).
//
// Seules les conversations individuelles passent : jamais les groupes, les
// statuts, les listes de diffusion ni les chaînes. L'API reçoit :
//   { event: "message",  id, from, lid, name, timestamp, type, body, hasMedia }
//   { event: "outgoing", id, to, lid, timestamp, type, body }  (envoyé depuis le téléphone)
//   { event: "ack",      id, status, timestamp }
//   { event: "state",    state, reason, timestamp }

const BLOCKED_SUFFIXES = ["@g.us", "@broadcast", "@newsletter", "@call"];

/** Type de conversation d'un identifiant WhatsApp (jid). */
export function chatKind(jid) {
  const j = String(jid ?? "");
  if (!j) return "unknown";
  if (j === "status@broadcast") return "status";
  if (BLOCKED_SUFFIXES.some((s) => j.endsWith(s))) return "group";
  if (j.endsWith("@c.us") || j.endsWith("@s.whatsapp.net")) return "user";
  if (j.endsWith("@lid")) return "lid";
  return "unknown";
}

/** « 212612345678@c.us » → « 212612345678 » (sinon null). */
export function jidToPhone(jid) {
  const m = /^(\d{6,15})@(c\.us|s\.whatsapp\.net)$/.exec(String(jid ?? ""));
  return m ? m[1] : null;
}

/** « 123456789012345@lid » → « lid:123456789012345 » (sinon null). */
export function jidToLid(jid) {
  const m = /^(\d{5,25})@lid$/.exec(String(jid ?? ""));
  return m ? `lid:${m[1]}` : null;
}

// Types techniques de WhatsApp Web, jamais transmis.
const TECHNICAL = new Set(["e2e_notification", "notification", "notification_template", "gp2", "protocol", "call_log", "ciphertext", "revoked", "broadcast_notification", "debug", "pinned_message", "reaction"]);

const TYPE_MAP = { chat: "text", image: "image", video: "video", audio: "audio", ptt: "audio", document: "document", sticker: "sticker", location: "location", vcard: "contacts", multi_vcard: "contacts", buttons_response: "button", list_response: "interactive", poll_creation: "poll" };

export const mapType = (t) => TYPE_MAP[t] ?? "other";

/** Le message entre-t-il dans le fil de l'agence ? (conversation individuelle, pas un événement technique) */
export function isForwardable(msg, { fromMe = false } = {}) {
  if (!msg || typeof msg !== "object") return false;
  if (!!msg.fromMe !== fromMe) return false;
  if (msg.isStatus || msg.broadcast) return false;
  if (TECHNICAL.has(msg.type)) return false;
  const jid = fromMe ? msg.to : msg.from;
  const kind = chatKind(jid);
  return kind === "user" || kind === "lid";
}

const idOf = (msg) => String(msg?.id?._serialized ?? msg?.id?.id ?? "");
const ms = (ts) => {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : Date.now();
};

function textOf(msg) {
  if (msg.type === "location" && msg.location) {
    const l = msg.location;
    return [l.description, l.address, l.latitude !== undefined ? `${l.latitude}, ${l.longitude}` : null].filter(Boolean).join(" — ");
  }
  if (msg.type === "vcard" || msg.type === "multi_vcard") return "";
  return String(msg.body ?? "").slice(0, 4096);
}

/** Message reçu → événement « message ». `who` : numéro (chiffres) et/ou identifiant LID résolus. */
export function toInboundEvent(msg, who = {}) {
  return {
    event: "message",
    id: idOf(msg),
    from: who.phone ?? jidToPhone(msg.from),
    lid: who.lid ?? jidToLid(msg.from),
    name: who.name ? String(who.name).slice(0, 120) : null,
    timestamp: ms(msg.timestamp),
    type: mapType(msg.type),
    body: textOf(msg),
    hasMedia: !!msg.hasMedia,
  };
}

/** Message écrit depuis le téléphone de l'agence (pas par l'API) → événement « outgoing ». */
export function toOutgoingEvent(msg, who = {}) {
  return {
    event: "outgoing",
    id: idOf(msg),
    to: who.phone ?? jidToPhone(msg.to),
    lid: who.lid ?? jidToLid(msg.to),
    timestamp: ms(msg.timestamp),
    type: mapType(msg.type),
    body: textOf(msg),
  };
}

export const ACK_STATUS = { "-1": "failed", 0: "pending", 1: "sent", 2: "delivered", 3: "read", 4: "read" };

/** Accusé (envoyé, distribué, lu) d'un message sortant → événement « ack » (null : à ignorer). */
export function toAckEvent(msg, ack, now = Date.now()) {
  const status = ACK_STATUS[String(ack)];
  if (!status || status === "pending" || !msg?.fromMe) return null;
  const kind = chatKind(msg.to);
  if (kind !== "user" && kind !== "lid") return null;
  return { event: "ack", id: idOf(msg), status, timestamp: now };
}
