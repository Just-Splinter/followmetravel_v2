// Dashboard → SEO → Agent IA : fonctions pures du tableau de bord (couverture
// des mots-clés par les pages du site, priorité et type des opportunités,
// agrégats des indicateurs, tri et filtres du classement). Sans navigateur.
import { diffFields } from "./seoAdmin";

/* ─── Mots significatifs (même règle que containsKeyword de l'API) ───────── */

const STOPWORDS = new Set([
  "de", "du", "des", "la", "le", "les", "en", "au", "aux", "a", "et", "pour", "un", "une", "d", "l", "depuis", "avec",
  "sur", "par", "ou", "à", "the", "of", "in", "to",
]);

/** Minuscules, sans accents ni ponctuation (lettres arabes conservées). */
export function normalizeQuery(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Mots significatifs : sans mots vides, pluriel en -s / -x retiré (« voyages » = « voyage »). */
export function significantWords(text) {
  return normalizeQuery(text)
    .split(" ")
    .filter((w) => w && !STOPWORDS.has(w))
    .map((w) => (w.length > 3 ? w.replace(/(s|x)$/, "") : w));
}

/* ─── Couverture : quelle page du site cible une requête ───────────────── */

const WHERE = [
  ["title", 3, "titre"],
  ["keywords", 2, "mots-clés"],
  ["description", 1, "description"],
];

/** Index des textes des pages publiques (GET /v1/seo/pages : fullTitle, fields.description, fields.keywords). */
export function indexPages(pages) {
  return (Array.isArray(pages) ? pages : []).map((p) => {
    const raw = { title: p.fullTitle || p.fields?.title || "", keywords: (p.fields?.keywords || []).join(" | "), description: p.fields?.description || "" };
    const fields = {};
    for (const [name] of WHERE) {
      const norm = normalizeQuery(raw[name]);
      fields[name] = { norm, words: new Set(significantWords(raw[name])), size: significantWords(raw[name]).length };
    }
    return { key: p.key, label: p.label, path: p.path, type: p.type, fields };
  });
}

/**
 * Page qui couvre une requête : son titre, ses mots-clés ou sa description
 * contiennent la requête, ou tous ses mots significatifs. La meilleure : titre
 * avant mots-clés avant description, expression exacte, titre qui commence par
 * la requête, texte le plus ciblé. null si aucune page ne la couvre.
 * `indexed` : résultat de indexPages (ou la liste brute des pages).
 */
export function coverageOf(query, indexed) {
  const list = indexed?.[0]?.fields?.title?.words ? indexed : indexPages(indexed);
  const phrase = normalizeQuery(query);
  const words = significantWords(query);
  if (!words.length) return null;
  let best = null;
  for (const p of list) {
    for (const [name, weight, label] of WHERE) {
      const f = p.fields[name];
      if (!f.norm) continue;
      const exact = ` ${f.norm} `.includes(` ${phrase} `);
      if (!exact && !words.every((w) => f.words.has(w))) continue;
      const score = weight * 10 + (exact ? 3 : 0) + (f.norm.startsWith(phrase) ? 2 : 0) + words.length / Math.max(f.size, 1);
      if (!best || score > best.score) best = { key: p.key, label: p.label, path: p.path, type: p.type, where: label, score };
    }
  }
  return best;
}

/** Mots-clés classés (score décroissant) avec rang et page qui les couvre. */
export function rankKeywords(keywords, pages) {
  const indexed = indexPages(pages);
  return [...(Array.isArray(keywords) ? keywords : [])]
    .filter((k) => k?.query)
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || String(a.query).localeCompare(String(b.query)))
    .map((k, i) => ({ ...k, score: Number(k.score) || 0, lang: k.lang === "ar" ? "ar" : "fr", cluster: k.cluster || "Autres", rank: i + 1, coverage: coverageOf(k.query, indexed) }));
}

/** Score total et nombre de mots-clés par thématique, du plus fort au plus faible. */
export function clusterTotals(keywords) {
  const map = new Map();
  for (const k of keywords || []) {
    const c = k.cluster || "Autres";
    const cur = map.get(c) || { cluster: c, total: 0, count: 0 };
    cur.total += Number(k.score) || 0;
    cur.count += 1;
    map.set(c, cur);
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.cluster.localeCompare(b.cluster));
}

/* ─── Classement : filtres, tri, pages ─────────────────────────────────── */

/** filters : { cluster, lang: "" | "fr" | "ar", coverage: "" | "covered" | "uncovered", q } */
export function filterKeywords(list, { cluster = "", lang = "", coverage = "", q = "" } = {}) {
  const needle = normalizeQuery(q);
  return (list || []).filter(
    (k) =>
      (!cluster || k.cluster === cluster) &&
      (!lang || k.lang === lang) &&
      (!coverage || (coverage === "covered" ? !!k.coverage : !k.coverage)) &&
      (!needle || normalizeQuery(`${k.query} ${k.cluster} ${k.coverage?.label || ""}`).includes(needle)),
  );
}

const SORTERS = {
  rank: (a, b) => a.rank - b.rank,
  query: (a, b) => a.query.localeCompare(b.query, "fr"),
  lang: (a, b) => a.lang.localeCompare(b.lang) || a.rank - b.rank,
  cluster: (a, b) => a.cluster.localeCompare(b.cluster, "fr") || a.rank - b.rank,
  score: (a, b) => a.score - b.score || b.rank - a.rank,
  coverage: (a, b) => (a.coverage?.label || "").localeCompare(b.coverage?.label || "", "fr") || a.rank - b.rank,
};

/** Tri par colonne ; dir "asc" | "desc". Les non couverts finissent en tête du tri « couverture » croissant. */
export function sortKeywords(list, by = "rank", dir = "asc") {
  const cmp = SORTERS[by] || SORTERS.rank;
  const out = [...(list || [])].sort(cmp);
  return dir === "desc" ? out.reverse() : out;
}

/** Page `page` (1…) de `size` lignes, bornée. */
export function paginate(list, page = 1, size = 25) {
  const pages = Math.max(1, Math.ceil((list?.length || 0) / size));
  const current = Math.min(Math.max(1, page), pages);
  return { rows: (list || []).slice((current - 1) * size, current * size), page: current, pages, total: list?.length || 0 };
}

/* ─── Opportunités : mots-clés liés, priorité, type, action ────────────── */

export const OPPORTUNITY_TYPES = {
  missing: "Destination ou produit absent",
  create: "Page à créer",
  enrich: "Contenu à enrichir",
};

/** Thématiques trop générales pour rattacher une opportunité par son seul nom. */
const GENERIC_CLUSTERS = new Set(["general", "prix", "autres"]);
const ENRICH = /enrichi|compl[eé]t|amélior|ajout|optimis|retravaill/i;
const ABSENT = /absent|hors catalogue|pas (?:encore )?au catalogue|manque|aucun (?:voyage|circuit|produit|séjour)|n'existe pas|non proposé/i;

/**
 * Mots-clés d'une opportunité : requêtes citées entre « », puis ceux de la
 * thématique nommée dans le titre ou le détail (« Égypte », « omra »…). Score décroissant.
 */
export function linkedKeywords(opportunity, keywords, max = 8) {
  const text = `${opportunity?.title || ""} ${opportunity?.detail || ""}`;
  const quoted = new Set([...text.matchAll(/«\s*([^»]+?)\s*»/g)].map((m) => normalizeQuery(m[1])));
  const hay = ` ${normalizeQuery(text)} `;
  const clusters = new Set(
    (keywords || [])
      .map((k) => k.cluster)
      .filter((c) => c && !GENERIC_CLUSTERS.has(normalizeQuery(c)) && hay.includes(` ${normalizeQuery(c)} `)),
  );
  const seen = new Set();
  return (keywords || [])
    .filter((k) => quoted.has(normalizeQuery(k.query)) || clusters.has(k.cluster))
    .filter((k) => !seen.has(k.query) && seen.add(k.query))
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
    .slice(0, max);
}

/**
 * Opportunités de l'analyse → cartes : mots-clés liés, priorité (somme de
 * leurs scores), type et action suggérée. Triées par priorité décroissante.
 *  - enrich : la plupart des mots-clés liés sont déjà couverts par une page (ou le texte
 *    parle d'enrichir / compléter et une page en couvre au moins un) → éditer la page la plus citée ;
 *  - missing : le texte parle d'un produit absent du catalogue → créer le voyage ;
 *  - create : sinon, aucune page ne répond → rattacher un voyage (la page destination est créée avec lui).
 * `keywords` : rankKeywords (avec couverture).
 */
export function rankOpportunities(opportunities, keywords) {
  return (Array.isArray(opportunities) ? opportunities : [])
    .filter((o) => o?.title)
    .map((o, i) => {
      const linked = linkedKeywords(o, keywords);
      const priority = linked.reduce((s, k) => s + (Number(k.score) || 0), 0);
      const covered = linked.filter((k) => k.coverage);
      const text = `${o.title} ${o.detail || ""}`;
      let type = "create";
      let action;
      // Contenu à enrichir : la plupart des mots-clés liés ont déjà une page, ou l'opportunité le dit (« enrichir la page Omra »).
      if (covered.length && (covered.length * 2 >= linked.length || ENRICH.test(text))) {
        const counts = new Map();
        for (const k of covered) counts.set(k.coverage.key, [...(counts.get(k.coverage.key) || []), k.coverage]);
        const page = [...counts.values()].sort((a, b) => b.length - a.length)[0][0];
        type = "enrich";
        action = { label: `Enrichir la page « ${page.label} »`, to: `/dashboard/seo?page=${encodeURIComponent(page.key)}` };
      } else if (ABSENT.test(text)) {
        type = "missing";
        action = { label: "Créer le voyage dans le catalogue", to: "/dashboard/packages?new=1" };
      } else {
        action = { label: "Rattacher un voyage publié (la page est créée avec lui)", to: "/dashboard/packages" };
      }
      return { ...o, id: `opp-${i}`, linked, priority, type, typeLabel: OPPORTUNITY_TYPES[type], action };
    })
    .sort((a, b) => b.priority - a.priority);
}

/* ─── Propositions et indicateurs ──────────────────────────────────────── */

const PAGE_TYPES = { package: "Voyage", destination: "Destination" };

/** Statut d'une proposition → badge. */
export const PROPOSAL_STATUS = {
  pending: { cls: "warn", label: "En attente" },
  accepted: { cls: "ok", label: "Acceptée" },
  rejected: { cls: "muted", label: "Refusée" },
};

/** Ligne de la liste des propositions : type de page, champs réellement modifiés. */
export function proposalSummary(p) {
  const prefix = String(p?.key || "").split(":")[0];
  const changed = diffFields(p?.current, p?.proposed);
  return { ...p, pageType: PAGE_TYPES[prefix] || "Page fixe", changed: changed.map((d) => d.field), changedCount: changed.length };
}

/** Indicateurs du bandeau : mots-clés, thématiques, couverture, opportunités, propositions. */
export function agentKpis({ keywords = [], opportunities = [], proposals = [] } = {}) {
  const count = (status) => proposals.filter((p) => p.status === status).length;
  const covered = keywords.filter((k) => k.coverage).length;
  return {
    keywords: keywords.length,
    fr: keywords.filter((k) => k.lang !== "ar").length,
    ar: keywords.filter((k) => k.lang === "ar").length,
    clusters: new Set(keywords.map((k) => k.cluster || "Autres")).size,
    covered,
    uncovered: keywords.length - covered,
    coverageRate: keywords.length ? Math.round((covered / keywords.length) * 100) : 0,
    opportunities: opportunities.length,
    pending: count("pending"),
    accepted: count("accepted"),
    rejected: count("rejected"),
  };
}
