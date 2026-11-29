import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { HttpException } from "@nestjs/common";
import { AiService } from "../ai/ai.service";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { ApiError, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { slugify } from "../common/slug";
import { DbService } from "../db/db.service";
import {
  CONTACT_ADDRESS, FIELD_NAMES, PartialFields, SeoFields, SeoModel, SeoPage, VISA_SENTENCE, compactFields, isEmptyValue, sameValue, sanitizeFields,
} from "./seo.core";
import { AdminSeoPage, SeoService, variablesView } from "./seo.service";
import { convertFields, resolveFields, resolveSentences, token, unknownVariables } from "./seo.vars";

/* ════════════════════════════════════════════════════════════════════
 * Étape 1 — recherche de mots-clés (autocomplétion Google, Maroc)
 * Une requête suggérée est tapée par assez de monde pour que Google la
 * propose ; sa position (0 = première) indique sa popularité relative.
 * ════════════════════════════════════════════════════════════════════ */

export const SUGGEST_URL = "http://suggestqueries.google.com/complete/search";
export const MAX_RESEARCH_QUERIES = 150;
export const RESEARCH_DELAY_MS = 250;
const SUGGEST_TIMEOUT_MS = 5_000;
const MAX_KEYWORDS = 200;
/**
 * Pages envoyées au modèle par appel : chaque page appelle une proposition complète (titre,
 * description, H1, intro, FAQ, mots-clés) ; 6 pages tiennent sous la limite de 8 000 jetons de sortie.
 */
export const AGENT_PAGES_PER_CALL = 6;

export type Lang = "fr" | "ar";

export interface KeywordHit {
  query: string;
  lang: Lang;
  score: number;
  cluster: string;
}

export const suggestUrl = (q: string, hl: Lang) =>
  `${SUGGEST_URL}?${new URLSearchParams({ client: "firefox", hl, gl: "ma", oe: "utf-8", q }).toString()}`;

/** Destinations connues (nom affiché → arabe) : clusters et opportunités hors catalogue. */
export const KNOWN_DESTINATIONS: Record<string, string> = {
  "Thaïlande": "تايلاند", "Bali": "بالي", "Indonésie": "إندونيسيا", "Singapour": "سنغافورة", "Malaisie": "ماليزيا",
  "Turquie": "تركيا", "Istanbul": "إسطنبول", "Antalya": "أنطاليا", "Cappadoce": "كابادوكيا", "Égypte": "مصر",
  "Dubaï": "دبي", "Émirats": "الإمارات", "Kerala": "كيرلا", "Inde": "الهند", "Maldives": "المالديف",
  "Zanzibar": "زنجبار", "Tanzanie": "تنزانيا", "Kenya": "كينيا", "Vietnam": "فيتنام", "Japon": "اليابان",
  "Chine": "الصين", "Corée du Sud": "كوريا الجنوبية", "Sri Lanka": "سريلانكا", "Philippines": "الفلبين",
  "Espagne": "إسبانيا", "Italie": "إيطاليا", "Grèce": "اليونان", "Portugal": "البرتغال", "France": "فرنسا",
  "Londres": "لندن", "Paris": "باريس", "Suisse": "سويسرا", "Russie": "روسيا", "Azerbaïdjan": "أذربيجان",
  "Géorgie": "جورجيا", "Ouzbékistan": "أوزبكستان", "Maurice": "موريشيوس", "Seychelles": "سيشل",
  "Brésil": "البرازيل", "Mexique": "المكسيك", "Cuba": "كوبا", "Cap-Vert": "الرأس الأخضر", "Sénégal": "السنغال",
  "Jordanie": "الأردن", "Qatar": "قطر", "Oman": "عمان", "Bosnie": "البوسنة", "Albanie": "ألبانيا",
  "Croatie": "كرواتيا", "Monténégro": "الجبل الأسود", "Tunisie": "تونس", "Chypre": "قبرص", "Bodrum": "بودروم",
};

const words = (s: string) => ` ${slugify(s).replace(/-/g, " ")} `;

interface Place {
  name: string;
  ar: string;
  inCatalog: boolean;
}

/** Destinations et pays du catalogue, puis les destinations connues (pour repérer les manques). */
export function placesOf(model: SeoModel): Place[] {
  const out = new Map<string, Place>();
  const add = (name: string, inCatalog: boolean) => {
    const key = slugify(name);
    if (!key || out.has(key)) return;
    const known = Object.entries(KNOWN_DESTINATIONS).find(([n]) => slugify(n) === key);
    out.set(key, { name: known?.[0] || name, ar: known?.[1] || "", inCatalog });
  };
  for (const d of model.destinations) add(d.name, true);
  for (const p of model.packages) if (p.country) add(p.country, true);
  for (const name of Object.keys(KNOWN_DESTINATIONS)) add(name, false);
  return [...out.values()];
}

/** Graines de recherche, des plus importantes aux moins importantes (coupées à `max`). */
export function researchSeeds(model: SeoModel, max = MAX_RESEARCH_QUERIES): { q: string; hl: Lang }[] {
  const y = model.year;
  const places = placesOf(model).filter((p) => p.inCatalog);
  const fr = (q: string) => ({ q, hl: "fr" as Lang });
  const ar = (q: string) => ({ q, hl: "ar" as Lang });
  const lower = (s: string) => s.toLowerCase();
  const perPlace = (templates: ((p: string) => string)[]) => templates.flatMap((t) => places.map((p) => fr(t(lower(p.name)))));
  const seeds = [
    ...["voyage organisé", "agence de voyage casablanca", "agence de voyage maroc", "omra", "circuit", "séjour",
      "voyage organisé maroc", "voyage organisé départ casablanca", "voyage organisé depuis le maroc", "voyage pas cher",
      "voyage de noces", `omra ${y}`, `omra ${y + 1}`, "omra prix", `prix omra ${y} maroc`, "omra ramadan", "omra casablanca",
      `voyage organisé ${y}`, `voyage organisé ${y + 1}`, "voyage paiement en plusieurs fois maroc"].map(fr),
    ...["عمرة", `عمرة ${y}`, `عمرة ${y + 1}`, "ثمن العمرة", "عمرة رمضان", "وكالة أسفار الدار البيضاء", "رحلة منظمة", "رحلات سياحية من المغرب"].map(ar),
    ...perPlace([(p) => `voyage organisé ${p}`, (p) => `voyage ${p} depuis le maroc`, (p) => `voyage organisé ${p} départ casablanca`, (p) => `voyage ${p} prix`]),
    ...places.filter((p) => p.ar).map((p) => ar(`رحلة إلى ${p.ar}`)),
    // Longue traîne : « voyage organisé a… z » fait remonter les destinations demandées.
    ..."abcdefghijklmnopqrstuvwxyz".split("").map((c) => fr(`voyage organisé ${c}`)),
    ...perPlace([(p) => `circuit ${p}`, (p) => `séjour ${p}`, (p) => `voyage ${p} ${y}`, (p) => `voyage ${p} ${y + 1}`, (p) => `voyage ${p} maroc`, (p) => `visa ${p} maroc`]),
    ...places.filter((p) => p.ar).map((p) => ar(`رحلة منظمة ${p.ar}`)),
  ];
  const seen = new Set<string>();
  return seeds.filter((s) => {
    const k = `${s.hl}|${s.q}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, max);
}

/** Cluster d'une requête : omra, visa, destination, voyage de noces, agence locale, prix, général. */
export function clusterOf(query: string, places: Place[]): string {
  const q = query.toLowerCase();
  const w = words(query);
  if (/omra|umra|عمرة|العمرة|عمره/.test(q)) return "omra";
  if (/visa|فيزا|تأشيرة|تاشيرة/.test(q)) return "visa";
  for (const p of places) {
    if (w.includes(words(p.name)) || (p.ar && q.includes(p.ar))) return p.name;
  }
  if (/noces|lune de miel|شهر العسل/.test(q)) return "voyage de noces";
  if (/agence|وكالة|casablanca|\bcasa\b|rabat|marrakech|tanger|fes|الدار البيضاء/.test(q)) return "agence locale";
  if (/prix|pas cher|promo|tarif|offre|ثمن|سعر|أثمنة/.test(q)) return "prix";
  return "général";
}

/** Suggestions par graine → mots-clés scorés : somme de (10 − position) sur toutes les graines. */
export function scoreSuggestions(results: { q: string; hl: Lang; suggestions: string[] }[], model: SeoModel): KeywordHit[] {
  const places = placesOf(model);
  const map = new Map<string, KeywordHit>();
  for (const r of results) {
    r.suggestions.slice(0, 10).forEach((s, i) => {
      const query = String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!query || query.length > 120) return;
      const hit = map.get(query) || { query, lang: /[؀-ۿ]/.test(query) ? "ar" : "fr", score: 0, cluster: clusterOf(query, places) };
      hit.score += 10 - i;
      map.set(query, hit);
    });
  }
  return [...map.values()].sort((a, b) => b.score - a.score || a.query.localeCompare(b.query)).slice(0, MAX_KEYWORDS);
}

/** Top des mots-clés par cluster (clusters triés par score total). */
export function topByCluster(keywords: KeywordHit[], perCluster = 12, maxClusters = 25) {
  const groups = new Map<string, KeywordHit[]>();
  for (const k of keywords) groups.set(k.cluster, [...(groups.get(k.cluster) || []), k]);
  return [...groups.entries()]
    .map(([cluster, list]) => ({ cluster, total: list.reduce((s, k) => s + k.score, 0), list }))
    .sort((a, b) => b.total - a.total)
    .slice(0, maxClusters)
    .map(({ cluster, total, list }) => ({ cluster, total, queries: list.slice(0, perCluster).map((k) => ({ q: k.query, score: k.score })) }));
}

export interface Opportunity {
  title: string;
  detail: string;
}

/** Destinations demandées absentes du catalogue (sans IA). */
export function heuristicOpportunities(keywords: KeywordHit[], model: SeoModel): Opportunity[] {
  const missing = new Set(placesOf(model).filter((p) => !p.inCatalog).map((p) => p.name));
  return topByCluster(keywords, 4, 100)
    .filter((c) => missing.has(c.cluster) && c.total >= 20)
    .slice(0, 6)
    .map((c) => ({
      title: `Destination demandée absente du catalogue : ${c.cluster}`,
      detail: `Requêtes : ${c.queries.map((k) => `« ${k.q} » (${k.score})`).join(", ")} — score total ${c.total}.`,
    }));
}

/* ════════════════════════════════════════════════════════════════════
 * Étape 2 — propositions (un appel LLM), validées avant d'être montrées
 * ════════════════════════════════════════════════════════════════════ */

type Json = Record<string, any>;

/** Faits réels d'une page : envoyés au modèle et seule source autorisée des nombres. */
export function pageContext(page: SeoPage, model: SeoModel): Json {
  const brief = (p: SeoModel["packages"][number]) => ({ title: p.title, country: p.country, duration: p.duration, price: p.price });
  const deps = (list: SeoModel["departures"], n = 10) => list.slice(0, n).map((d) => ({ start: d.start, end: d.end, price: d.price, closed: d.closed }));
  if (page.type === "package") {
    const p = model.packages.find((x) => x.id === page.entityId);
    if (!p) return {};
    const dest = model.destinations.find((d) => d.packages.some((x) => x.id === p.id));
    return {
      ...brief(p),
      lead: p.lead,
      destination: dest?.name || "",
      steps: p.days.slice(0, 15).map((d) => d.title),
      included: p.included.slice(0, 12),
      departures: deps(model.depsByPkg.get(p.id) || []),
    };
  }
  if (page.type === "destination") {
    const d = model.destinations.find((x) => x.id === page.entityId);
    if (!d) return {};
    return { name: d.name, minPrice: d.minPrice, packages: d.packages.map(brief), departures: deps(d.departures) };
  }
  if (page.key === "omra") return model.omra ? { ...model.omra, updatedAt: undefined } : {};
  if (page.key === "contact") {
    return { city: model.agency.city || "Casablanca", address: CONTACT_ADDRESS, phones: model.agency.phones || [], email: model.agency.email || "" };
  }
  return {
    packages: model.packages.map(brief),
    destinations: model.destinations.map((d) => d.name),
    nextDepartures: model.departures.slice(0, 10).map((d) => ({ title: d.title, start: d.start, price: d.price })),
    omraFrom: model.omra?.minPrice || 0,
  };
}

const NUMBER = /\d{1,3}(?:[   .]\d{3})+(?!\d)|\d+(?:[.,]\d+)?/g;

/** Nombres d'un texte, normalisés (« 13 900 » → 13900, « 03 » → 3, « 4,5 » → 4.5). */
export function numbersIn(text: string): string[] {
  return (String(text ?? "").match(NUMBER) || []).map((raw) => {
    const thousands = /^\d{1,3}(?:[   .]\d{3})+$/.test(raw);
    const n = Number(thousands ? raw.replace(/[   .]/g, "") : raw.replace(",", "."));
    return String(n);
  });
}

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "number") out.push(String(value));
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
}

/** Nombres autorisés dans une proposition : contexte réel + champs actuels/par défaut (publiés) + valeurs des variables + année en cours et suivante. */
export function allowedNumbers(page: SeoPage, model: SeoModel): Set<string> {
  const set = new Set<string>([String(model.year), String(model.year + 1)]);
  for (const s of strings([pageContext(page, model), page.effective, page.rendered, page.vars.values])) for (const n of numbersIn(s)) set.add(n);
  return set;
}

/** Textes d'une proposition, unité par unité (la FAQ question et réponse séparément). */
function textUnits(fields: PartialFields): { text: string; question: boolean }[] {
  const units: { text: string; question: boolean }[] = [];
  for (const k of ["title", "description", "h1"] as const) if (fields[k]) units.push({ text: fields[k]!, question: false });
  for (const p of (fields.intro || "").split(/\n\s*\n/)) if (p.trim()) units.push({ text: p, question: false });
  for (const f of fields.faq || []) units.push({ text: f.q, question: true }, { text: f.a, question: false });
  for (const k of fields.keywords || []) units.push({ text: k, question: true });
  return units;
}

const VISA_WORD = /visa|فيزا|تأشيرة|formalit/i;

export interface ValidProposal {
  key: string;
  proposed: PartialFields;
  rationale: string;
  targetKeywords: string[];
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * Sortie du modèle → propositions applicables. Écartée : clé inconnue,
 * champs invalides, variable inconnue de la page, aucun changement, nombre
 * absent du catalogue de la page, affirmation sur les visas autre que la
 * phrase autorisée. Un prix ou une date du catalogue écrit en dur est d'abord
 * converti en variable ({prix}, {prochain_depart}, {dates}, {duree}) quand
 * c'est sans ambiguïté — même conversion que les propositions déjà en base.
 */
export function validateAgentOutput(raw: unknown, model: SeoModel) {
  const proposals: ValidProposal[] = [];
  const rejected: { key: string; reason: string }[] = [];
  const out = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Json) : {};
  const seen = new Set<string>();
  for (const item of Array.isArray(out.proposals) ? out.proposals.slice(0, 100) : []) {
    const key = typeof item?.key === "string" ? item.key : "";
    const page = model.byKey.get(key);
    if (!page) {
      rejected.push({ key: key || "?", reason: "page inconnue" });
      continue;
    }
    if (seen.has(key)) {
      rejected.push({ key, reason: "proposition en double pour cette page" });
      continue;
    }
    let fields: PartialFields;
    try {
      const input = item.fields && typeof item.fields === "object" ? { ...item.fields } : {};
      delete input.noindex; // jamais décidé par l'agent
      fields = compactFields(sanitizeFields(input));
    } catch (e) {
      rejected.push({ key, reason: `champs invalides (${(e as HttpException).message})` });
      continue;
    }
    const unknown = unknownVariables(fields, page.vars.values);
    if (unknown.length) {
      rejected.push({ key, reason: `variable inconnue : ${unknown.map(token).join(", ")}` });
      continue;
    }
    fields = convertFields(fields, page.vars);
    if (fields.description && resolveSentences(fields.description, page.vars.values).length > 160) delete fields.description;
    for (const name of FIELD_NAMES) {
      if (!(name in fields)) continue;
      // Aucun changement : même texte brut, ou (champ non personnalisé) même texte publié —
      // recopier le défaut avec ses dates en dur le figerait sans rien améliorer.
      const visible = resolveFields({ ...page.effective, [name]: fields[name] }, page.vars.values, page.rendered)[name as keyof SeoFields];
      const unchanged = sameValue(fields[name], page.effective[name as keyof SeoFields]) ||
        (isEmptyValue(page.override?.[name]) && sameValue(visible, page.rendered[name as keyof SeoFields]));
      if (unchanged) delete fields[name];
    }
    if (!Object.keys(fields).length) {
      rejected.push({ key, reason: "aucun changement" });
      continue;
    }
    const allowed = allowedNumbers(page, model);
    const units = textUnits(fields);
    const invented = [...new Set(units.flatMap((u) => numbersIn(u.text)).filter((n) => !allowed.has(n)))];
    if (invented.length) {
      rejected.push({ key, reason: `nombre absent du catalogue : ${invented.join(", ")}` });
      continue;
    }
    const visaClaim = units.find((u) => !u.question && VISA_WORD.test(u.text) && !u.text.includes(VISA_SENTENCE));
    if (visaClaim) {
      rejected.push({ key, reason: "affirmation sur les visas ou formalités" });
      continue;
    }
    seen.add(key);
    proposals.push({
      key,
      proposed: fields,
      rationale: str(item.rationale, 800),
      targetKeywords: [...new Set((Array.isArray(item.targetKeywords) ? item.targetKeywords : []).map((k: unknown) => str(k, 80).toLowerCase()).filter(Boolean))].slice(0, 8) as string[],
    });
  }
  const opportunities: Opportunity[] = (Array.isArray(out.opportunities) ? out.opportunities : [])
    .map((o: Json) => ({ title: str(o?.title, 160), detail: str(o?.detail, 800) }))
    .filter((o: Opportunity) => o.title)
    .slice(0, 8);
  return { proposals, opportunities, rejected };
}

/** Contexte JSON envoyé au modèle (catalogue réel, pages, mots-clés par cluster). */
export function buildAgentContext(model: SeoModel, keywords: KeywordHit[], maxChars = 140_000): string {
  const build = (perCluster: number, maxPages: number) =>
    JSON.stringify({
      today: model.today,
      year: [model.year, model.year + 1],
      brand: "Asfari Voyage (ajoutée automatiquement au titre)",
      pages: model.pages.slice(0, maxPages).map((p) => {
        const { noindex: _noindex, ...fields } = p.effective;
        // fields : textes bruts (avec variables) ; variables : valeurs du jour (null = sans valeur, phrase retirée).
        const variables = Object.fromEntries(Object.entries(p.vars.values).map(([n, v]) => [token(n), v]));
        return { key: p.key, type: p.type, path: p.path, label: p.label, fields, variables, context: pageContext(p, model) };
      }),
      keywords: topByCluster(keywords, perCluster),
    });
  let json = build(12, 200);
  if (json.length > maxChars) json = build(6, 80);
  if (json.length > maxChars) json = build(4, 40);
  return json;
}

/* ════════════════════════════════════════════════════════════════════
 * Service : exécutions (asynchrones, en mémoire, suivies en base)
 * ════════════════════════════════════════════════════════════════════ */

export const NO_AI_MESSAGE = "Propositions IA indisponibles : configurez la clé du fournisseur de l'agent SEO (DeepSeek par défaut) dans Paramètres → Intégrations.";
export const INTERRUPTED_MESSAGE = "Analyse interrompue (redémarrage de l'API) : relancez-la.";

interface RunRow {
  id: string;
  status: string;
  step: string;
  research: Json;
  opportunities: Opportunity[];
  error: string | null;
  started_at: Date;
  finished_at: Date | null;
  created_by: string | null;
}

interface ProposalRow {
  id: string;
  run_id: string;
  key: string;
  current: SeoFields;
  proposed: PartialFields;
  rationale: string;
  target_keywords: string[];
  status: string;
  created_at: Date;
  decided_at: Date | null;
  decided_by: string | null;
}

export const PROPOSAL_STATUSES = ["pending", "accepted", "rejected"];

@Injectable()
export class SeoAgentService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SeoAgentService.name);
  private activeId: string | null = null;
  /** Exécution en cours (attendue par les tests). */
  running: Promise<void> = Promise.resolve();
  /** Remplacés dans les tests. */
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  delayMs = RESEARCH_DELAY_MS;

  constructor(
    private readonly db: DbService,
    private readonly seo: SeoService,
    private readonly ai: AiService,
    private readonly audit: AuditService,
  ) {}

  /** Une exécution « running » au démarrage vient d'un processus disparu : impossible à reprendre. */
  async onApplicationBootstrap() {
    try {
      await this.db.query(
        "UPDATE seo_agent_runs SET status = 'failed', error = $1, finished_at = now() WHERE status = 'running'",
        [INTERRUPTED_MESSAGE],
      );
    } catch (e) {
      this.logger.warn(`exécutions SEO interrompues non marquées : ${(e as Error).message}`);
    }
  }

  async beforeApplicationShutdown() {
    if (!this.activeId) return;
    await this.db
      .query("UPDATE seo_agent_runs SET status = 'failed', error = $2, finished_at = now() WHERE id = $1 AND status = 'running'", [this.activeId, INTERRUPTED_MESSAGE])
      .catch(() => {});
  }

  /* ── Exécutions ───────────────────────────────────────────────────── */

  async startRun(caller: Caller | null): Promise<{ id: string }> {
    if (this.activeId) throw new ApiError(409, "seo_agent_busy", "Une analyse SEO est déjà en cours.");
    const id = uniqueId();
    this.activeId = id; // réservé avant toute attente : deux clics simultanés ne lancent qu'une analyse
    try {
      const { rows } = await this.db.query<{ id: string }>("SELECT id FROM seo_agent_runs WHERE status = 'running' LIMIT 1");
      if (rows.length) throw new ApiError(409, "seo_agent_busy", "Une analyse SEO est déjà en cours.");
      await this.db.query(
        "INSERT INTO seo_agent_runs (id, status, step, research, created_by) VALUES ($1, 'running', 'research', $2::jsonb, $3)",
        [id, JSON.stringify({ keywords: [], progress: { done: 0, total: 0 } }), caller?.name ?? null],
      );
    } catch (e) {
      this.activeId = null;
      throw e;
    }
    await this.audit.record({ caller, collection: "seo", documentId: `run:${id}`, action: "create", message: "Analyse SEO lancée" });
    this.running = this.execute(id).finally(() => {
      if (this.activeId === id) this.activeId = null;
    });
    return { id };
  }

  private async update(id: string, patch: Partial<Record<"status" | "step" | "error", string | null> & { research: Json; opportunities: Opportunity[]; finished: boolean }>) {
    const sets: string[] = [];
    const params: unknown[] = [id];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      sets.push(`${sql} = $${params.length}${sql === "research" || sql === "opportunities" ? "::jsonb" : ""}`);
    };
    if (patch.status !== undefined) add("status", patch.status);
    if (patch.step !== undefined) add("step", patch.step);
    if (patch.error !== undefined) add("error", patch.error);
    if (patch.research !== undefined) add("research", JSON.stringify(patch.research));
    if (patch.opportunities !== undefined) add("opportunities", JSON.stringify(patch.opportunities));
    if (patch.finished) sets.push("finished_at = now()");
    if (sets.length) await this.db.query(`UPDATE seo_agent_runs SET ${sets.join(", ")} WHERE id = $1`, params);
  }

  private async suggest(q: string, hl: Lang): Promise<string[]> {
    const res = await this.fetchImpl(suggestUrl(q, hl), {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; seo-keyword-research)", Accept: "application/json" },
      signal: AbortSignal.timeout(SUGGEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = JSON.parse(new TextDecoder("utf-8").decode(await res.arrayBuffer()));
    return Array.isArray(data?.[1]) ? data[1].filter((s: unknown) => typeof s === "string") : [];
  }

  async research(model: SeoModel, onProgress: (done: number, total: number) => Promise<void> = async () => {}) {
    const seeds = researchSeeds(model);
    const results: { q: string; hl: Lang; suggestions: string[] }[] = [];
    let failed = 0;
    let consecutive = 0;
    for (let i = 0; i < seeds.length; i++) {
      if (i) await this.sleep(this.delayMs);
      try {
        results.push({ ...seeds[i], suggestions: await this.suggest(seeds[i].q, seeds[i].hl) });
        consecutive = 0;
      } catch {
        failed++;
        if (++consecutive >= 8) break; // Google bloque ou réseau coupé : inutile d'insister
      }
      if ((i + 1) % 10 === 0) await onProgress(i + 1, seeds.length);
    }
    return { keywords: scoreSuggestions(results, model), queries: results.length, failed, total: seeds.length };
  }

  private async execute(id: string) {
    let research: Json = { keywords: [] };
    try {
      const model = await this.seo.model();
      const r = await this.research(model, (done, total) => this.update(id, { research: { keywords: [], progress: { done, total } } }));
      research = { keywords: r.keywords, queries: r.queries, failed: r.failed, progress: { done: r.total, total: r.total } };
      const notes: string[] = [];
      if (!r.queries) notes.push("Recherche de mots-clés impossible (autocomplétion Google injoignable).");
      await this.update(id, { step: "proposals", research });
      const fallback = heuristicOpportunities(r.keywords, model);

      if (!(await this.ai.available("seoAgent"))) {
        await this.update(id, { status: "done", step: "done", opportunities: fallback, error: [...notes, NO_AI_MESSAGE].join(" "), finished: true });
        return;
      }

      // Pages analysées par lots : une seule réponse pour tout le site dépassait la limite de
      // jetons du modèle (JSON tronqué, « réponse illisible »). Un lot en échec n'annule pas les autres.
      const batches: (typeof model.pages)[] = [];
      for (let i = 0; i < model.pages.length; i += AGENT_PAGES_PER_CALL) batches.push(model.pages.slice(i, i + AGENT_PAGES_PER_CALL));
      if (!batches.length) batches.push([]);
      const out: ReturnType<typeof validateAgentOutput> = { proposals: [], opportunities: [], rejected: [] };
      const failedPages: string[] = [];
      let llm = "";
      let lastError: unknown = null;
      for (const pages of batches) {
        try {
          const res = await this.ai.seoAgent(buildAgentContext({ ...model, pages }, r.keywords));
          llm = res.model;
          const part = validateAgentOutput(res.json, model);
          // Seules les pages du lot comptent (une proposition hors lot serait faite sans leur contexte).
          const inBatch = new Set(pages.map((p) => p.key));
          for (const p of part.proposals) if (inBatch.has(p.key) && !out.proposals.some((x) => x.key === p.key)) out.proposals.push(p);
          out.rejected.push(...part.rejected.filter((x) => inBatch.has(x.key)));
          for (const o of part.opportunities) if (!out.opportunities.some((x) => slugify(x.title) === slugify(o.title))) out.opportunities.push(o);
        } catch (err) {
          lastError = err;
          failedPages.push(...pages.map((p) => p.label || p.key));
          this.logger.warn(`analyse SEO ${id} : lot de ${pages.length} page(s) en échec (${(err as Error).message})`);
        }
      }
      if (failedPages.length && failedPages.length >= model.pages.length) throw lastError;
      if (failedPages.length) notes.push(`${failedPages.length} page(s) non analysée(s), à relancer : ${failedPages.slice(0, 6).join(", ")}${failedPages.length > 6 ? "…" : ""}.`);
      await this.db.transaction(async (client) => {
        // Les propositions en attente d'une analyse précédente sur les mêmes pages sont remplacées.
        if (out.proposals.length) {
          await client.query(
            "UPDATE seo_proposals SET status = 'rejected', decided_at = now(), decided_by = $2 WHERE status = 'pending' AND key = ANY($1::text[])",
            [out.proposals.map((p) => p.key), "Remplacée par une nouvelle analyse"],
          );
        }
        for (const p of out.proposals) {
          await client.query(
            `INSERT INTO seo_proposals (id, run_id, key, current, proposed, rationale, target_keywords)
             VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::jsonb)`,
            [uniqueId(), id, p.key, JSON.stringify(model.byKey.get(p.key)!.effective), JSON.stringify(p.proposed), p.rationale, JSON.stringify(p.targetKeywords)],
          );
        }
      });
      const titles = new Set(out.opportunities.map((o) => slugify(o.title)));
      const opportunities = [...out.opportunities, ...fallback.filter((o) => !titles.has(slugify(o.title)))].slice(0, 12);
      await this.update(id, {
        status: "done",
        step: "done",
        research: { ...research, model: llm, proposals: out.proposals.length, rejected: out.rejected },
        opportunities,
        error: notes.length ? notes.join(" ") : null,
        finished: true,
      });
      this.logger.log(`analyse SEO ${id} : ${out.proposals.length} proposition(s), ${out.rejected.length} écartée(s)`);
    } catch (e) {
      const message = e instanceof HttpException ? String((e.getResponse() as Json)?.message ?? e.message) : (e as Error)?.message || String(e);
      this.logger.warn(`analyse SEO ${id} en échec : ${message}`);
      await this.update(id, { status: "failed", research, error: message.slice(0, 500), finished: true }).catch(() => {});
    }
  }

  private runView(r: RunRow) {
    const research = r.research || {};
    return {
      id: r.id,
      status: r.status,
      step: r.step,
      startedAt: r.started_at.toISOString(),
      finishedAt: r.finished_at?.toISOString() ?? null,
      createdBy: r.created_by,
      research: { keywords: Array.isArray(research.keywords) ? research.keywords : [] },
      progress: research.progress ?? null,
      rejected: Array.isArray(research.rejected) ? research.rejected : [],
      opportunities: Array.isArray(r.opportunities) ? r.opportunities : [],
      error: r.error,
    };
  }

  async listRuns() {
    const { rows } = await this.db.query<RunRow>("SELECT * FROM seo_agent_runs ORDER BY started_at DESC LIMIT 10");
    return rows.map((r) => this.runView(r));
  }

  async getRun(id: string) {
    const { rows } = await this.db.query<RunRow>("SELECT * FROM seo_agent_runs WHERE id = $1", [id]);
    if (!rows.length) throw notFound("seo_run_not_found", "Analyse introuvable.");
    return this.runView(rows[0]);
  }

  /* ── Propositions ─────────────────────────────────────────────────── */

  /**
   * Proposition affichée : prix et dates du catalogue écrits en dur (propositions
   * enregistrées avant les variables) convertis en variables, à l'affichage
   * comme à l'acceptation — la base n'est pas réécrite.
   */
  private proposalView(r: ProposalRow, model: SeoModel) {
    const page = model.byKey.get(r.key);
    return {
      id: r.id,
      runId: r.run_id,
      key: r.key,
      path: page?.path ?? "",
      label: page?.label ?? r.key,
      current: page ? convertFields(r.current, page.vars) : r.current,
      proposed: page ? convertFields(r.proposed || {}, page.vars) : r.proposed,
      variables: page ? variablesView(page) : [],
      rationale: r.rationale,
      targetKeywords: r.target_keywords || [],
      status: r.status,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
      decidedBy: r.decided_by,
    };
  }

  async listProposals(status?: string) {
    const params: unknown[] = [];
    let where = "";
    if (status) {
      if (!PROPOSAL_STATUSES.includes(status)) throw new ApiError(400, "general_argument_invalid", "status : pending, accepted ou rejected.");
      params.push(status);
      where = "WHERE status = $1";
    }
    const [{ rows }, model] = await Promise.all([
      this.db.query<ProposalRow>(`SELECT * FROM seo_proposals ${where} ORDER BY created_at DESC LIMIT 200`, params),
      this.seo.model(),
    ]);
    return rows.map((r) => this.proposalView(r, model));
  }

  private async pending(id: string): Promise<ProposalRow> {
    const { rows } = await this.db.query<ProposalRow>("SELECT * FROM seo_proposals WHERE id = $1", [id]);
    if (!rows.length) throw notFound("seo_proposal_not_found", "Proposition introuvable.");
    if (rows[0].status !== "pending") throw new ApiError(409, "seo_proposal_decided", "Proposition déjà traitée.");
    return rows[0];
  }

  /** Accepter = même chemin qu'un PUT de surcharge, avec les retouches éventuelles de l'équipe. */
  async accept(id: string, edits: unknown, caller: Caller | null): Promise<{ proposal: ReturnType<SeoAgentService["proposalView"]>; page: AdminSeoPage }> {
    const row = await this.pending(id);
    const target = (await this.seo.model()).byKey.get(row.key);
    const proposed = target ? convertFields(row.proposed || {}, target.vars) : row.proposed || {};
    const fields = { ...proposed, ...sanitizeFields(edits) };
    const page = await this.seo.saveOverride(row.key, fields, caller, "accept");
    const { rows } = await this.db.query<ProposalRow>(
      "UPDATE seo_proposals SET status = 'accepted', decided_at = now(), decided_by = $2 WHERE id = $1 RETURNING *",
      [id, caller?.name ?? null],
    );
    return { proposal: this.proposalView(rows[0], await this.seo.model()), page };
  }

  async reject(id: string, caller: Caller | null) {
    const row = await this.pending(id);
    const { rows } = await this.db.query<ProposalRow>(
      "UPDATE seo_proposals SET status = 'rejected', decided_at = now(), decided_by = $2 WHERE id = $1 AND status = 'pending' RETURNING *",
      [id, caller?.name ?? null],
    );
    if (!rows.length) throw new ApiError(409, "seo_proposal_decided", "Proposition déjà traitée.");
    await this.audit.record({ caller, collection: "seo", documentId: row.key, action: "reject", message: `Proposition SEO refusée (${row.key})` });
    return this.proposalView(rows[0], await this.seo.model());
  }
}
