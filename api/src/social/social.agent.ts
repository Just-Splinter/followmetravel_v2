import { BeforeApplicationShutdown, HttpException, Inject, Injectable, Logger, OnApplicationBootstrap, Optional } from "@nestjs/common";
import { AiService } from "../ai/ai.service";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { CONFIG, type Config } from "../config";
import { DbService } from "../db/db.service";
import { PushService } from "../push/push.service";
import type { SeoModel } from "../seo/seo.core";
import { SeoService } from "../seo/seo.service";
import {
  GOAL_TEXT, LAST_SEATS_MAX, SLOT_LEAD_MS, allIssues, allowedNumbers, assembleFinal, buildContext, checkDraft, isFree, mainNetwork, nextFreeSlot,
  parseComposeInput, pickResults, planSlots, readDraft, selectTopics, spreadSlots, subjectOf, weekPosts, weeklyDue,
  type ComposeInput, type Fact, type Goal, type Lang, type NetworkResult, type Subject, type Topic,
} from "./social.ai";
import { DAY_MS, NETWORK_LABELS, normalizeLinkUrl, scrub, type Network } from "./social.core";
import { SocialPublisher } from "./social.publisher";
import { SocialService } from "./social.service";
import { insertSql, run, selectSql, updateSql } from "./social.sql";
import { VideoService } from "./video/video.service";
import type { Prefill } from "./video/video.core";

/* ── Formes renvoyées ─────────────────────────────────────────────────── */

export interface ComposeResult {
  /** Titre interne du post (jamais publié). */
  title: string;
  /** Page du site ciblée (URL absolue, sans UTM), ou null. */
  linkUrl: string | null;
  /** fr / ar : textes rédigés ; final : légende prête pour la cible (FR puis AR, « {lien} », hashtags). */
  captions: Partial<Record<Network, { fr?: string; ar?: string; final: string }>>;
  hashtags: Partial<Record<Network, string[]>>;
  /** Photos du catalogue (MEDIA_PUBLIC_URL) acceptées par les réseaux choisis. */
  media: string[];
  /** Prochain créneau libre du plan du réseau principal (ISO, UTC), ou null. */
  suggestedScheduledAt: string | null;
  video: { suggested: boolean; prefill: Prefill | null };
  facts: Fact[];
  warnings: string[];
  /** Modèle qui a rédigé (Paramètres → Intégrations → Modèles IA → « Agent Réseaux »). */
  ai: { provider: string; model: string; attempts: number };
}

export interface AgentRunRow {
  id: string;
  status: "running" | "done" | "failed";
  step: "topics" | "writing" | "drafts" | "done";
  kind: "manual" | "weekly";
  week_key: string | null;
  done: number;
  total: number;
  summary: Record<string, any>;
  errors: string[];
  created_by: string | null;
  created_by_name: string | null;
  started_at: Date;
  finished_at: Date | null;
}

export const NO_AI_MESSAGE =
  "IA indisponible pour les posts : configurez un modèle dans Paramètres → Intégrations → Modèles IA (fonction « Agent Réseaux », DeepSeek par défaut) et la clé de son fournisseur.";
export const INTERRUPTED_RUN = "Proposition interrompue (redémarrage de l'API) : relancez-la.";
export const BUSY_MESSAGE = "Une proposition de posts est déjà en cours.";
/** Auteur des brouillons proposés (social_posts.created_by) : jamais un membre de l'équipe. */
export const AGENT_CALLER: Caller = { id: "social-agent", name: "Agent Réseaux (IA)", roles: [], isAdmin: false, isStaff: true };
/** Photos reprises dans un brouillon proposé. */
export const AGENT_MEDIA = 4;
/** Historique des posts lu pour la non-répétition et les destinations peu mises en avant (jours). */
export const HISTORY_DAYS = 60;

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const parse = (raw: unknown, fallback: any) => {
  if (typeof raw !== "string") return raw ?? fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};
const messageOf = (e: unknown) =>
  e instanceof HttpException ? String((e.getResponse() as Record<string, unknown>)?.message ?? e.message) : (e as Error)?.message || String(e);

/**
 * IA pour créer les posts :
 *  - « Créer avec l'IA » : POST /v1/social/ai/compose (rien n'est enregistré) ;
 *  - Agent Réseaux : exécutions suivies (social_agent_runs), une à la fois,
 *    qui proposent les posts de la semaine en BROUILLONS (source
 *    « agent:<id> », justification, créneaux du plan) — jamais soumis ni
 *    publiés automatiquement ; lancement à la main ou chaque semaine
 *    (weeklyTick, appelé par le planificateur Réseaux ; verrou SQL : une
 *    exécution automatique par semaine), puis notification push
 *    « Posts proposés à valider ».
 * Faits : catalogue réel (SeoService.model, mêmes chiffres que le SEO et le
 * pré-remplissage vidéo) ; légendes validées (social.ai.ts) avant d'être
 * proposées. Aucun secret dans les réponses ni dans les journaux.
 */
@Injectable()
export class SocialAgentService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SocialAgentService.name);
  private activeId: string | null = null;
  /** Exécution en cours (attendue par les tests). */
  running: Promise<void> = Promise.resolve();
  now = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly social: SocialService,
    private readonly seo: SeoService,
    private readonly ai: AiService,
    private readonly video: VideoService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly push?: PushService,
    /** Planificateur Réseaux : appelle weeklyTick à chaque passage (chaque minute). */
    @Optional() publisher?: SocialPublisher,
  ) {
    if (publisher) publisher.onTick = () => this.weeklyTick();
  }

  private get siteUrl() {
    return this.config.seo.siteUrl;
  }

  async onApplicationBootstrap() {
    try {
      await run(this.db, updateSql("social_agent_runs", { status: "failed", step: "done", errors: [INTERRUPTED_RUN], finished_at: new Date(this.now()) }, { status: "running" }));
    } catch (e) {
      this.logger.warn(`propositions interrompues non marquées : ${scrub((e as Error).message)}`);
    }
  }

  async beforeApplicationShutdown() {
    if (!this.activeId) return;
    await run(this.db, updateSql("social_agent_runs", { status: "failed", step: "done", errors: [INTERRUPTED_RUN], finished_at: new Date(this.now()) }, { id: this.activeId, status: "running" })).catch(() => {});
  }

  private async requireAi() {
    if (!(await this.ai.available("socialAgent"))) throw new ApiError(503, "ai_unavailable", NO_AI_MESSAGE);
  }

  /* ── « Créer avec l'IA » ──────────────────────────────────────────── */

  /** POST /v1/social/ai/compose. */
  async compose(body: unknown): Promise<ComposeResult> {
    const input = parseComposeInput(body);
    if ("error" in input) throw badRequest(input.error);
    await this.requireAi();
    const model = await this.seo.model();
    let linkUrl: string | null = null;
    let linkPath: string | null = null;
    if (input.source.linkUrl) {
      const l = normalizeLinkUrl(input.source.linkUrl, this.siteUrl);
      if (typeof l !== "string") throw badRequest(l.error);
      linkUrl = l;
      linkPath = new URL(l).pathname;
      try {
        linkPath = decodeURI(linkPath);
      } catch {
        /* chemin laissé encodé */
      }
    }
    const subject = this.subject(model, input, linkPath);
    if (!linkUrl && subject.path) linkUrl = normalizeLinkUrl(subject.path, this.siteUrl) as string;
    const { result } = await this.write(model, input, subject, linkUrl, { suggestSlot: true });
    return result;
  }

  private subject(model: SeoModel, input: ComposeInput, linkPath: string | null): Subject {
    try {
      return subjectOf(model, input.source, { departureDate: input.departureDate, mediaPublicUrl: this.config.s3.publicUrl, linkPath });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404) throw notFound("social_ai_subject_not_found", (e as Error).message);
      if (status === 400) throw badRequest((e as Error).message);
      throw e;
    }
  }

  /**
   * Rédaction d'un post (compose et agent) : un appel au modèle, validation,
   * puis une seule nouvelle rédaction si une légende est rejetée ; ce qui
   * reste invalide est renvoyé avec un avertissement (compose) ou écarté
   * (agent, via `invalid`).
   */
  private async write(model: SeoModel, input: ComposeInput, subject: Subject, linkUrl: string | null, opts: { suggestSlot: boolean }) {
    const warnings = [...subject.warnings];
    let goal: Goal = input.goal;
    if (goal === "dernieres_places" && !subject.lastSeats) {
      warnings.push(
        subject.remaining === null
          ? "« Dernières places » non retenu : places restantes inconnues (capacité du départ non saisie dans le package)."
          : `« Dernières places » non retenu : ${subject.remaining} places restantes (seuil : ${LAST_SEATS_MAX} au plus).`,
      );
      goal = subject.type === "omra" ? "omra" : "nouveau_depart";
    }
    const check = { allowed: allowedNumbers(subject.facts, model.year), lastSeats: subject.lastSeats };
    const base = { today: model.today, year: model.year, siteUrl: this.siteUrl, goal };

    const first = await this.ai.socialAgent(buildContext(subject, input, base));
    let results = checkDraft(readDraft(first.json, input.networks, input.languages), input, check, this.siteUrl);
    let answered = { provider: String(first.provider), model: first.model, attempts: 1 };
    const issues = allIssues(results);
    if (issues.length) {
      try {
        const second = await this.ai.socialAgent(buildContext(subject, input, { ...base, previousIssues: issues }));
        results = pickResults(results, checkDraft(readDraft(second.json, input.networks, input.languages), input, check, this.siteUrl), input.networks);
        answered = { provider: String(second.provider), model: second.model, attempts: 2 };
      } catch (e) {
        warnings.push(`Seconde rédaction impossible (${scrub(messageOf(e), 200)}) : légendes de la première rédaction.`);
      }
    }

    const captions: ComposeResult["captions"] = {};
    const hashtags: ComposeResult["hashtags"] = {};
    const invalid = {} as Record<Network, string[]>;
    for (const n of input.networks) {
      const r: NetworkResult = results[n];
      const built = assembleFinal(n, input.languages, r.texts, r.hashtags, { hasLink: !!linkUrl, siteUrl: this.siteUrl });
      captions[n] = { ...(r.texts.fr ? { fr: r.texts.fr } : {}), ...(r.texts.ar ? { ar: r.texts.ar } : {}), final: built.final };
      hashtags[n] = built.hashtags;
      invalid[n] = r.issues;
      for (const issue of r.issues) warnings.push(`${issue} — à corriger avant de publier.`);
      if (built.clamped) warnings.push(`${NETWORK_LABELS[n]} : légende raccourcie à la limite du réseau (lien compris).`);
    }

    const media = await this.social.usableMedia(subject.media, input.networks);
    if (media.dropped) {
      warnings.push(`${media.dropped} photo${media.dropped > 1 ? "s" : ""} du catalogue écartée${media.dropped > 1 ? "s" : ""} (format non accepté${input.networks.includes("instagram") ? " — Instagram : JPEG uniquement" : ""}).`);
    }

    let suggestedScheduledAt: string | null = null;
    if (opts.suggestSlot) {
      const main = input.networks[0];
      const [plans, tz] = await Promise.all([this.social.plans(), this.social.timezone()]);
      const now = this.now();
      const taken = await this.social.scheduledTimes(main, new Date(now), new Date(now + 15 * DAY_MS));
      const slot = nextFreeSlot(plans[main], now, taken, tz);
      suggestedScheduledAt = slot === null ? null : new Date(slot).toISOString();
    }

    const wantsVideo = input.networks.some((n) => n === "tiktok" || n === "youtube" || n === "instagram");
    let prefill: Prefill | null = null;
    if (wantsVideo && linkUrl && subject.type !== "free") {
      const language = input.languages.length === 1 && input.languages[0] === "ar" ? "ar" : "fr";
      prefill = await this.video.prefill({ linkUrl, language }).catch(() => null);
    }
    if (prefill && prefill.images.length < 2) warnings.push("Vidéo : moins de 2 photos du catalogue — ajoutez-en dans l'assistant vidéo.");
    if (input.networks.some((n) => n === "tiktok" || n === "youtube") && !prefill) {
      warnings.push("TikTok / YouTube : une vidéo est nécessaire — créez-la avec l'assistant vidéo.");
    }

    const brief = input.source.brief.replace(/\s+/g, " ").slice(0, 60);
    const title = (subject.type === "free" ? `Post · ${brief || "sujet libre"}` : `${subject.label} · ${GOAL_TEXT[goal].label}`).slice(0, 160);
    const result: ComposeResult = {
      title,
      linkUrl,
      captions,
      hashtags,
      media: media.urls,
      suggestedScheduledAt,
      video: { suggested: wantsVideo && !!prefill, prefill },
      facts: subject.facts,
      warnings: [...new Set(warnings)],
      ai: answered,
    };
    return { result, invalid };
  }

  /* ── Agent Réseaux : exécutions ───────────────────────────────────── */

  view(r: AgentRunRow) {
    const summary = parse(r.summary, {}) || {};
    return {
      id: r.id,
      status: r.status,
      step: r.step,
      kind: r.kind,
      weekKey: r.week_key,
      progress: { done: r.done, total: r.total },
      summary: {
        topics: Array.isArray(summary.topics) ? summary.topics : [],
        posts: Array.isArray(summary.posts) ? summary.posts : [],
        created: Number(summary.created) || 0,
        model: summary.model ?? null,
      },
      errors: (Array.isArray(parse(r.errors, [])) ? parse(r.errors, []) : []) as string[],
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
      createdBy: r.created_by,
      createdByName: r.created_by_name,
    };
  }

  async listRuns() {
    const rows = await run<AgentRunRow>(this.db, selectSql("social_agent_runs", {}, { order: "started_at", desc: true, limit: 10 }));
    return { total: rows.length, runs: rows.map((r) => this.view(r)) };
  }

  async getRun(id: string) {
    const [row] = await run<AgentRunRow>(this.db, selectSql("social_agent_runs", { id: String(id ?? "") }));
    if (!row) throw notFound("social_agent_run_not_found", "Proposition introuvable.");
    return this.view(row);
  }

  /** POST /v1/social/agent/runs → 202 : une exécution à la fois (409 sinon). */
  async startRun(caller: Caller | null, opts: { kind: "manual" | "weekly"; weekKey?: string } = { kind: "manual" }) {
    if (this.activeId) throw new ApiError(409, "social_agent_busy", BUSY_MESSAGE);
    await this.requireAi();
    const id = uniqueId();
    this.activeId = id; // réservé avant toute attente : deux clics simultanés ne lancent qu'une exécution
    let row: AgentRunRow;
    try {
      const running = await run(this.db, selectSql("social_agent_runs", { status: "running" }));
      if (running.length) throw new ApiError(409, "social_agent_busy", BUSY_MESSAGE);
      [row] = await run<AgentRunRow>(this.db, insertSql("social_agent_runs", {
        id,
        status: "running",
        step: "topics",
        kind: opts.kind,
        week_key: opts.weekKey ?? null,
        done: 0,
        total: 0,
        summary: {},
        errors: [],
        created_by: caller?.id ?? null,
        created_by_name: caller?.name ?? (opts.kind === "weekly" ? "Lancement automatique" : null),
        started_at: new Date(this.now()),
      }));
    } catch (e) {
      this.activeId = null;
      // Index unique : une autre exécution vient de démarrer (autre pod), ou la semaine est déjà faite.
      if ((e as { code?: string })?.code === "23505") throw new ApiError(409, "social_agent_busy", opts.weekKey ? "Proposition automatique déjà faite cette semaine." : BUSY_MESSAGE);
      throw e;
    }
    await this.audit.record({
      caller,
      collection: "social",
      documentId: `agent:${id}`,
      action: "create",
      message: opts.kind === "weekly" ? "Agent Réseaux : proposition automatique de la semaine lancée" : "Agent Réseaux : proposition des posts de la semaine lancée",
    });
    this.running = this.execute(id, opts.kind).finally(() => {
      if (this.activeId === id) this.activeId = null;
    });
    return this.view(row);
  }

  private async update(id: string, patch: Partial<Pick<AgentRunRow, "status" | "step" | "done" | "total" | "summary" | "errors">> & { finished?: boolean }) {
    const { finished, ...rest } = patch;
    await run(this.db, updateSql("social_agent_runs", { ...rest, ...(finished ? { finished_at: new Date(this.now()) } : {}) }, { id }));
  }

  private async execute(id: string, kind: "manual" | "weekly") {
    const errors: string[] = [];
    const summary: Record<string, any> = { topics: [], posts: [], created: 0, model: null };
    try {
      const [model, plans, tz] = await Promise.all([this.seo.model(), this.social.plans(), this.social.timezone()]);
      const week = weekPosts(plans);
      if (!week.length) {
        await this.update(id, { status: "failed", step: "done", errors: ["Plan vide : activez au moins un réseau avec des posts par semaine (onglet Plan)."], finished: true });
        return;
      }
      const now = this.now();
      const history = await this.social.recentPosts(new Date(now - HISTORY_DAYS * DAY_MS));
      const topics = selectTopics(model, history, now, week.length);
      summary.topics = topics.map((t) => ({ key: t.key, type: t.type, id: t.id, label: t.label, goal: t.goal, departureDate: t.departureDate, rationale: t.rationale }));
      if (!topics.length) {
        await this.update(id, { status: "done", step: "done", summary, errors: ["Aucun sujet à proposer : pas de départ dans 7 à 60 jours, de nouveauté ni de destination non mise en avant ces 14 derniers jours."], finished: true });
        return;
      }
      if (topics.length < week.length) errors.push(`${topics.length} sujet${topics.length > 1 ? "s" : ""} disponible${topics.length > 1 ? "s" : ""} pour ${week.length} posts prévus par le plan.`);

      // Créneaux : plan du réseau principal sur les 7 prochains jours, sans les créneaux déjà pris.
      const posts = topics.map((topic, i) => ({ topic, networks: week[i].networks }));
      const main = mainNetwork(plans, [...new Set(posts.flatMap((p) => p.networks))]);
      let slots: (number | null)[] = posts.map(() => null);
      if (main) {
        const to = now + 7 * DAY_MS;
        const taken = await this.social.scheduledTimes(main, new Date(now), new Date(to + DAY_MS));
        slots = spreadSlots(planSlots(plans[main], now + SLOT_LEAD_MS, to, tz).filter((at) => isFree(at, taken)), posts.length);
      }
      await this.update(id, { step: "writing", total: posts.length, summary });

      const written: { topic: Topic; networks: Network[]; slot: number | null; result: ComposeResult; invalid: Record<Network, string[]> }[] = [];
      for (let i = 0; i < posts.length; i++) {
        const { topic, networks } = posts[i];
        try {
          const lead = mainNetwork(plans, networks) ?? networks[0];
          const languages = (["fr", "ar"] as const).filter((l) => plans[lead].languages.includes(l)) as Lang[];
          const input: ComposeInput = {
            source: { type: topic.type, id: topic.id, linkUrl: null, brief: "" },
            goal: topic.goal,
            tone: "chaleureux",
            languages: languages.length ? languages : ["fr"],
            networks,
            departureDate: topic.departureDate,
          };
          const subject = this.subject(model, input, null);
          const linkUrl = subject.path ? (normalizeLinkUrl(subject.path, this.siteUrl) as string) : null;
          const { result, invalid } = await this.write(model, input, subject, linkUrl, { suggestSlot: false });
          summary.model = result.ai.model;
          written.push({ topic, networks, slot: slots[i], result, invalid });
        } catch (e) {
          errors.push(`${topic.label} : rédaction impossible — ${scrub(messageOf(e), 300)}`);
          // Aucun modèle configuré (clé retirée en cours de route) : inutile d'essayer les sujets suivants.
          if (e instanceof ApiError && e.getStatus() === 503) {
            await this.update(id, { done: i + 1 });
            break;
          }
        }
        await this.update(id, { done: i + 1 });
      }

      await this.update(id, { step: "drafts" });
      for (const w of written) {
        try {
          const valid = w.networks.filter((n) => {
            if (!w.invalid[n]?.length) return true;
            errors.push(`${w.topic.label} — ${NETWORK_LABELS[n]} écarté : ${w.invalid[n].join(" ; ")}`);
            return false;
          });
          const media = w.result.media.slice(0, AGENT_MEDIA);
          const { ok, skipped } = await this.social.draftNetworks(valid, media);
          for (const s of skipped) errors.push(`${w.topic.label} — ${s.reason}`);
          if (!ok.length) {
            errors.push(`${w.topic.label} : aucun réseau utilisable, brouillon non créé.`);
            continue;
          }
          const post = await this.social.createPost(
            {
              title: w.result.title,
              linkUrl: w.result.linkUrl,
              media,
              scheduledAt: w.slot === null ? null : new Date(w.slot).toISOString(),
              targets: ok.map((n) => ({ network: n, caption: w.result.captions[n]!.final })),
            },
            AGENT_CALLER,
            { source: `agent:${id}`, rationale: w.topic.rationale },
          );
          summary.posts.push({ postId: post.id, title: post.title, networks: ok, scheduledAt: post.scheduledAt, rationale: w.topic.rationale });
        } catch (e) {
          errors.push(`${w.topic.label} : brouillon non créé — ${scrub(messageOf(e), 300)}`);
        }
      }
      summary.created = summary.posts.length;
      const failed = !summary.created;
      await this.update(id, { status: failed ? "failed" : "done", step: "done", summary, errors, finished: true });
      this.logger.log(`Agent Réseaux ${id} : ${summary.created} brouillon(s) proposé(s), ${errors.length} remarque(s)`);
      if (kind === "weekly" && summary.created) {
        void this.push?.notifyStaff("social_drafts_ready", { count: summary.created, dedupeKey: `social-drafts:${id}` });
      }
    } catch (e) {
      const message = scrub(messageOf(e), 500);
      this.logger.warn(`Agent Réseaux ${id} en échec : ${message}`);
      await this.update(id, { status: "failed", step: "done", summary, errors: [...errors, message], finished: true }).catch(() => {});
    }
  }

  /* ── Lancement automatique hebdomadaire ───────────────────────────── */

  /**
   * Appelé par le planificateur Réseaux (chaque minute) : lance l'exécution
   * de la semaine à l'heure réglée (heure du Maroc), une seule fois par
   * semaine — verrou SQL : social_agent_runs.week_key unique. Ne lève jamais.
   * Renvoie l'id de l'exécution lancée, sinon null.
   */
  async weeklyTick(): Promise<string | null> {
    try {
      if (this.activeId) return null;
      const { setting, timezone } = await this.social.agentSchedule();
      const due = weeklyDue(setting, this.now(), timezone);
      if (!due) return null;
      const [done] = await run(this.db, selectSql("social_agent_runs", { week_key: due.weekKey }));
      if (done) return null;
      if (!(await this.ai.available("socialAgent"))) {
        // Visible dans le dashboard (onglet Posts) : la semaine est marquée, sans nouvel essai chaque minute.
        await run(this.db, insertSql("social_agent_runs", {
          id: uniqueId(), status: "failed", step: "done", kind: "weekly", week_key: due.weekKey, done: 0, total: 0, summary: {}, errors: [NO_AI_MESSAGE],
          created_by: null, created_by_name: "Lancement automatique", started_at: new Date(this.now()), finished_at: new Date(this.now()),
        })).catch(() => {});
        this.logger.warn("Agent Réseaux : lancement automatique impossible, aucun modèle IA configuré");
        return null;
      }
      const r = await this.startRun(null, { kind: "weekly", weekKey: due.weekKey });
      return r.id;
    } catch (e) {
      if (!(e instanceof ApiError && e.getStatus() === 409)) this.logger.warn(`Agent Réseaux (automatique) : ${scrub(messageOf(e))}`);
      return null;
    }
  }
}
