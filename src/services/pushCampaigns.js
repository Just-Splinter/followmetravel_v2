// Module dashboard « Notifications push » (campagnes vers les visiteurs et
// clients abonnés) : appels à l'API et fonctions pures (testées dans
// pushCampaigns.test.js) — statuts, segments, liens et images du catalogue,
// heure du Maroc, droits (le conseiller prépare, l'admin valide et envoie).
import { request } from "./api";

const BASE = "/v1/push";

export const listCampaigns = () => request("GET", `${BASE}/campaigns`).then((r) => (Array.isArray(r?.campaigns) ? r.campaigns : []));
export const getAudience = () => request("GET", `${BASE}/audience`);
export const countAudience = (segment) => request("POST", `${BASE}/audience/count`, { body: { segment } }).then((r) => Number(r?.subscribers) || 0);
export const createCampaign = (body) => request("POST", `${BASE}/campaigns`, { body });
export const updateCampaign = (id, body) => request("PUT", `${BASE}/campaigns/${encodeURIComponent(id)}`, { body });
export const deleteCampaign = (id) => request("DELETE", `${BASE}/campaigns/${encodeURIComponent(id)}`);
export const submitCampaign = (id) => request("POST", `${BASE}/campaigns/${encodeURIComponent(id)}/submit`);
export const approveCampaign = (id, scheduledLocal) => request("POST", `${BASE}/campaigns/${encodeURIComponent(id)}/approve`, { body: scheduledLocal ? { scheduledLocal } : {} });
export const cancelCampaign = (id) => request("POST", `${BASE}/campaigns/${encodeURIComponent(id)}/cancel`);
export const testCampaign = (id) => request("POST", `${BASE}/campaigns/${encodeURIComponent(id)}/test`);

export const TITLE_MAX = 60;
export const BODY_MAX = 160;

export const CAMPAIGN_STATUS = {
  draft: { label: "Brouillon", cls: "muted" },
  pending: { label: "À valider", cls: "warn" },
  scheduled: { label: "Programmée", cls: "info" },
  sending: { label: "Envoi en cours", cls: "info" },
  sent: { label: "Envoyée", cls: "ok" },
  failed: { label: "Échec", cls: "danger" },
  cancelled: { label: "Annulée", cls: "muted" },
};

export const LANG_LABELS = { fr: "Français", en: "English", ar: "العربية" };

/** Campagne vide (nouveau brouillon). */
export const emptyCampaign = () => ({ title: "", body: "", image: "", linkPath: "/", segment: { kind: "all", langs: [] } });

/** Ce que l'utilisateur peut faire sur une campagne. */
export function campaignActions(c, { isAdmin, userId }) {
  const status = c?.status || "new";
  const mine = !c?.createdById || c.createdById === userId;
  const editable = status === "new" || ((["draft", "pending"].includes(status) && (isAdmin || mine)) || (status === "scheduled" && isAdmin));
  return {
    edit: editable,
    save: editable,
    submit: !isAdmin && (status === "new" || (status === "draft" && mine)),
    approve: isAdmin && ["new", "draft", "pending"].includes(status),
    cancel: (status === "scheduled" && isAdmin) || (status === "pending" && (isAdmin || mine)),
    remove: ["draft", "cancelled"].includes(status) && (isAdmin || mine),
    test: status !== "new",
  };
}

/** Erreurs de saisie avant l'envoi à l'API (mêmes règles que l'API). */
export function validateCampaign(c) {
  const errors = {};
  const title = String(c.title || "").trim();
  if (!title) errors.title = "Titre obligatoire.";
  else if (title.length > TITLE_MAX) errors.title = `${TITLE_MAX} caractères au plus.`;
  if (String(c.body || "").trim().length > BODY_MAX) errors.body = `${BODY_MAX} caractères au plus.`;
  const path = String(c.linkPath || "");
  if (!path.startsWith("/") || path.startsWith("//") || /\s/.test(path)) errors.linkPath = "Une page du site est attendue (ex. /omra).";
  if (c.image && !/^https:\/\//.test(c.image)) errors.image = "Image : URL https:// attendue.";
  const s = c.segment || {};
  if (s.kind === "destination" && !(s.destinations || []).length) errors.segment = "Choisissez au moins une destination.";
  if (s.kind === "departure" && !(s.packageId && s.travelStart)) errors.segment = "Choisissez un départ.";
  return errors;
}

/** Nom d'une destination suivie : catalogue, sinon « pays:cote-d-ivoire » → « Cote d ivoire ». */
export function destinationLabel(id, names = new Map()) {
  if (names.get(id)) return names.get(id);
  const raw = String(id || "").replace(/^pays:/, "").replace(/-/g, " ");
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Libellé court d'un segment (tableau des campagnes). */
export function segmentLabel(seg, names = new Map()) {
  const s = seg || {};
  const langs = (s.langs || []).length ? ` · ${s.langs.map((l) => l.toUpperCase()).join(", ")}` : "";
  switch (s.kind) {
    case "omra":
      return `Intéressés par l'Omra${langs}`;
    case "destination":
      return `${(s.destinations || []).map((d) => destinationLabel(d, names)).join(", ")}${langs}`;
    case "departure":
      return `Clients du départ du ${frDay(s.travelStart)}${langs}`;
    default:
      return `Tous les abonnés aux offres${langs}`;
  }
}

const frDay = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

/** Pages du site proposées comme lien : accueil, Omra, recherche, puis les pages de l'API SEO. */
export function linkOptions(seo) {
  const base = [
    { path: "/", label: "Accueil" },
    { path: "/omra", label: "Omra" },
    { path: "/search", label: "Tous les voyages" },
  ];
  const pages = (seo?.pages || [])
    .filter((p) => p?.path && !base.some((b) => b.path === p.path))
    .map((p) => ({ path: p.path, label: `${p.type === "destination" ? "Destination" : p.type === "package" ? "Voyage" : "Page"} · ${p.label || p.path}` }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
  return [...base, ...pages];
}

const parseJson = (v) => {
  try {
    return typeof v === "string" ? JSON.parse(v) : v || {};
  } catch {
    return {};
  }
};

/** Images du catalogue (voyages, destinations) en https, sans doublon. */
export function catalogueImages(packages = [], destinations = []) {
  const out = [];
  const seen = new Set();
  const add = (url, label) => {
    if (typeof url !== "string" || !/^https:\/\//.test(url) || seen.has(url)) return;
    seen.add(url);
    out.push({ url, label });
  };
  for (const d of destinations) add(d?.emoji || d?.image, d?.name || "Destination");
  for (const p of packages) {
    const data = parseJson(p?.data);
    add(data.heroBg || p?.image, p?.title || data.destination || "Voyage");
  }
  return out.slice(0, 60);
}

/** Noms des destinations suivies (id du catalogue ou page SEO → nom). */
export function destinationNames(destinations = [], seo = null) {
  const m = new Map();
  for (const d of destinations) if (d?.$id && d.name) m.set(d.$id, d.name);
  for (const p of seo?.destinations || []) if (p.entityId && p.label) m.set(p.entityId, p.label);
  return m;
}

/** « AAAA-MM-JJTHH:mm » à l'heure du Maroc, maintenant + `minutes`. */
export function moroccoLocal(minutes = 0, now = Date.now()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Casablanca", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(now + minutes * 60_000))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Date affichée (heure du Maroc). */
export function moroccoDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("fr-FR", { timeZone: "Africa/Casablanca", dateStyle: "medium", timeStyle: "short" });
}

/** Taux en %, arrondi (0 si pas de base). */
export const rate = (n, base) => (base > 0 ? Math.round((n / base) * 100) : 0);
