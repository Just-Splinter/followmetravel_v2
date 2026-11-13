// Dashboard → SEO : appels de l'API (routes /v1/seo/admin/* et
// /v1/seo/agent/*, rôles admin + agent) et fonctions pures de la page
// (compteurs, comparaison avant/après, surcharge à enregistrer).
import { request } from "./api";

const enc = encodeURIComponent;

export const getSeoAdminPages = () => request("GET", "/v1/seo/admin/pages");
export const saveSeoPage = (key, fields) => request("PUT", `/v1/seo/admin/pages/${enc(key)}`, { body: fields });
export const resetSeoPage = (key) => request("DELETE", `/v1/seo/admin/pages/${enc(key)}`);
export const getSeoIndexing = () => request("GET", "/v1/seo/admin/indexing");

export const startSeoAgentRun = () => request("POST", "/v1/seo/agent/runs");
export const listSeoAgentRuns = () => request("GET", "/v1/seo/agent/runs");
export const getSeoAgentRun = (id) => request("GET", `/v1/seo/agent/runs/${enc(id)}`);
export const listSeoProposals = (status = "pending") => request("GET", "/v1/seo/agent/proposals", { query: { status } });
export const acceptSeoProposal = (id, edits) => request("POST", `/v1/seo/agent/proposals/${enc(id)}/accept`, { body: edits ? { edits } : {} });
export const rejectSeoProposal = (id) => request("POST", `/v1/seo/agent/proposals/${enc(id)}/reject`);

/** L'API en service n'a pas encore ces routes. */
export const isUnavailable = (e) => e?.code === 404;

export const FIELD_ORDER = ["title", "description", "h1", "intro", "faq", "keywords", "noindex"];
export const FIELD_LABELS = {
  title: "Titre",
  description: "Description",
  h1: "Titre de la page (H1)",
  intro: "Introduction",
  faq: "FAQ",
  keywords: "Mots-clés",
  noindex: "Non indexée",
};

export const TYPE_LABELS = { static: "Page fixe", package: "Voyage", destination: "Destination" };

/** Longueurs conseillées (mêmes seuils que les contrôles de l'API). */
export const LIMITS = { title: [30, 65], description: [70, 160] };
export const BRAND = "Follow Me Travel";

/** Titre affiché par Google : « titre | Follow Me Travel » si le total tient en 65 caractères. */
export function fullTitleOf(title) {
  const t = String(title || "").trim();
  if (!t) return BRAND;
  if (t.includes(BRAND)) return t;
  const full = `${t} | ${BRAND}`;
  return full.length <= 65 ? full : t;
}

/** "ok" | "warn" | "error" pour un compteur de caractères. */
export function lengthTone(field, length) {
  const [min, max] = LIMITS[field] || [0, Infinity];
  if (!length) return "error";
  if (length > max) return field === "description" && length <= max + 20 ? "warn" : "error";
  if (length < min) return "warn";
  return "ok";
}

/** Niveau le plus grave d'une liste de contrôles. */
export function worstLevel(checks) {
  const levels = (checks || []).map((c) => c.level);
  if (levels.includes("error")) return "error";
  if (levels.includes("warn")) return "warn";
  return "ok";
}

const cleanFaq = (faq) =>
  (Array.isArray(faq) ? faq : [])
    .map((x) => ({ q: String(x?.q || "").trim(), a: String(x?.a || "").trim() }))
    .filter((x) => x.q && x.a);

const cleanKeywords = (v) =>
  (Array.isArray(v) ? v : String(v || "").split(","))
    .map((k) => String(k).trim())
    .filter(Boolean);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Valeur normalisée d'un champ (comparaisons, enregistrement). */
export function normalizeField(field, value) {
  if (field === "faq") return cleanFaq(value);
  if (field === "keywords") return cleanKeywords(value);
  if (field === "noindex") return !!value;
  if (field === "intro") return String(value ?? "").replace(/\r\n/g, "\n").trim();
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Corps du PUT : tous les champs, une valeur égale à la valeur par défaut est
 * envoyée vide (« vide = valeur par défaut ») — le résultat est le même que
 * l'API remplace ou fusionne la surcharge.
 */
export function overridePayload(form, defaults) {
  const out = {};
  for (const f of FIELD_ORDER) {
    const v = normalizeField(f, form?.[f]);
    const d = normalizeField(f, defaults?.[f]);
    if (f === "noindex") out[f] = v;
    else if (same(v, d)) out[f] = Array.isArray(v) ? [] : "";
    else out[f] = v;
  }
  return out;
}

/** Champs modifiés par rapport aux valeurs par défaut. */
export function changedFields(form, defaults) {
  return FIELD_ORDER.filter((f) => !same(normalizeField(f, form?.[f]), normalizeField(f, defaults?.[f])));
}

/**
 * Comparaison avant/après d'une proposition de l'agent, champ par champ :
 * seulement les champs proposés qui changent réellement.
 */
export function diffFields(current, proposed) {
  return FIELD_ORDER.filter((f) => proposed && Object.prototype.hasOwnProperty.call(proposed, f))
    .map((f) => ({ field: f, label: FIELD_LABELS[f], before: current?.[f], after: proposed[f] }))
    .filter((d) => !same(normalizeField(d.field, d.before), normalizeField(d.field, d.after)));
}

/** Formulaire d'édition depuis des champs (FAQ copiée, mots-clés en texte). */
export function toForm(fields) {
  return {
    title: fields?.title || "",
    description: fields?.description || "",
    h1: fields?.h1 || "",
    intro: fields?.intro || "",
    faq: cleanFaq(fields?.faq).map((x) => ({ ...x })),
    keywords: cleanKeywords(fields?.keywords).join(", "),
    noindex: !!fields?.noindex,
  };
}

/** Champs partiels d'un formulaire, limités à `keys` (édition d'une proposition). */
export function pickFields(form, keys) {
  return Object.fromEntries(keys.map((k) => [k, normalizeField(k, form?.[k])]));
}

/** Étapes d'une analyse de l'agent (champ `step` de l'API). */
export const AGENT_STEPS = [
  { key: "research", label: "Recherche des mots-clés" },
  { key: "proposals", label: "Rédaction des propositions" },
  { key: "done", label: "Terminée" },
];

/** Libellé de l'étape en cours, avec l'avancement de la recherche (« 3/12 »). */
export function stepLabel(run) {
  if (!run) return "";
  if (run.status === "failed") return "Échec de l'analyse";
  const step = AGENT_STEPS.find((s) => s.key === run.step);
  const label = step?.label || run.step || "";
  const p = run.progress;
  if (run.status === "running" && run.step === "research" && p?.total > 0) return `${label} (${p.done}/${p.total})`;
  return label;
}

/** « followmetravel.ma › voyages-organises › thailande » (aperçu Google). */
export function breadcrumbUrl(siteUrl, path) {
  const host = String(siteUrl || "https://www.followmetravel.ma").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const parts = String(path || "/").split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
  return [host, ...parts].join(" › ");
}
