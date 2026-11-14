import { describe, expect, it } from "vitest";
import {
  agentPercent,
  agentSettingsErrors,
  agentSettingsPayload,
  agentStepIndex,
  agentStepLabel,
  agentWeeklyVolume,
  aiErrorText,
  applyCompose,
  cleanTag,
  composeErrors,
  composePayload,
  filterSources,
  initialCompose,
  isAgentPost,
  isAiNotConfigured,
  joinCaption,
  languagesKey,
  nextAgentRun,
  normalizeAgentRun,
  normalizeAgentRuns,
  normalizeAgentSettings,
  normalizeCompose,
  splitTrailingHashtags,
} from "./socialAi";
import { filterPosts, normalizePost, normalizeSettings, postToForm } from "./socialFormat";
import { socialSetupSteps } from "./socialSetup";

const base = { source: { type: "package", id: "pkg-1", linkUrl: "https://www.followmetravel.ma/voyages/pkg-1/bali", brief: "" }, departureDate: "", goal: "nouveau_depart", tone: "chaleureux", languages: ["fr"], networks: ["facebook", "instagram"] };

describe("demande « Créer avec l'IA »", () => {
  it("part des réseaux du post et des langues du plan du 1er réseau", () => {
    const f = initialCompose({ networks: ["instagram"], enabled: ["facebook", "instagram"], plans: { instagram: { enabled: true, languages: ["ar", "fr"] } } });
    expect(f.networks).toEqual(["instagram"]);
    expect(f.languages).toEqual(["ar", "fr"]);
    expect(initialCompose({ networks: [], enabled: ["facebook"] }).networks).toEqual(["facebook"]);
  });

  it("refuse une demande incomplète", () => {
    expect(composeErrors(base)).toEqual([]);
    expect(composeErrors({ ...base, source: { type: "package", id: "" } })).toContain("Choisissez un voyage du catalogue.");
    expect(composeErrors({ ...base, source: { type: "destination", id: "" } })).toContain("Choisissez une destination.");
    expect(composeErrors({ ...base, source: { type: "free", brief: "court" } })[0]).toMatch(/Décrivez/);
    expect(composeErrors({ ...base, source: { type: "omra", id: "" } })).toEqual([]);
    expect(composeErrors({ ...base, networks: [] })).toContain("Choisissez au moins un réseau.");
  });

  it("construit le corps de l'API (date de départ seulement pour un voyage)", () => {
    expect(composePayload({ ...base, departureDate: "2026-12-12" })).toEqual({
      source: { type: "package", id: "pkg-1", linkUrl: base.source.linkUrl },
      goal: "nouveau_depart",
      tone: "chaleureux",
      languages: ["fr"],
      networks: ["facebook", "instagram"],
      departureDate: "2026-12-12",
    });
    const free = composePayload({ ...base, source: { type: "free", id: "x", brief: "  Conseils pour un premier voyage  " }, departureDate: "2026-12-12", goal: "libre" });
    expect(free.source).toEqual({ type: "free", brief: "Conseils pour un premier voyage" });
    expect(free.departureDate).toBeUndefined();
  });

  it("langues : FR, AR ou bilingue", () => {
    expect(languagesKey(["fr"])).toBe("fr");
    expect(languagesKey(["ar"])).toBe("ar");
    expect(languagesKey(["ar", "fr"])).toBe("fr-ar");
  });

  it("cherche dans le catalogue sans tenir compte des accents", () => {
    const opts = [{ id: 1, label: "Thaïlande", sub: "Asie" }, { id: 2, label: "Bali", sub: "Indonésie · 9 jours" }, { id: 3, label: "Turquie" }];
    expect(filterSources(opts, "thai").map((o) => o.id)).toEqual([1]);
    expect(filterSources(opts, "indonesie 9").map((o) => o.id)).toEqual([2]);
    expect(filterSources(opts, "").length).toBe(3);
    expect(filterSources(opts, "", 2).length).toBe(2);
  });
});

describe("résultat de l'IA", () => {
  const raw = {
    title: "Bali — départ du 12 décembre",
    linkUrl: "https://www.followmetravel.ma/voyages/pkg-1/bali",
    captions: {
      instagram: { fr: "Bali 🌴", final: "Bali en décembre 🌴 Dès 14 900 DH.\n{lien}\n\n#Bali #Voyage" },
      facebook: { final: "Bali en décembre : 9 jours, dès 14 900 DH. {lien}" },
      linkedin: "Séminaire à Bali",
      inconnu: { final: "x" },
    },
    hashtags: { instagram: ["Bali", "#Indonésie", "voyage organisé"], facebook: [] },
    media: ["https://s3.example/a", { url: "https://s3.example/b" }, "pas-une-url", "https://s3.example/a"],
    suggestedScheduledAt: "2026-11-17T18:00:00.000Z",
    video: { suggested: true, prefill: { texts: { title: "Bali" } } },
    facts: [{ label: "Prix à partir de", value: "14 900 DH", source: "catalogue" }, { value: "" }, null],
    warnings: ["Places restantes : 9, « dernières places » non retenu.", { message: "Légende X régénérée" }, ""],
  };

  it("normalise les légendes, hashtags, médias, faits et avertissements", () => {
    const r = normalizeCompose(raw, { networks: ["facebook", "instagram"] });
    expect(r.networks).toEqual(["facebook", "instagram", "linkedin"]);
    expect(r.captions.instagram.text).toBe("Bali en décembre 🌴 Dès 14 900 DH.\n{lien}");
    expect(r.captions.instagram.tags).toEqual(["#Bali", "#Indonésie", "#voyageorganisé", "#Voyage"]);
    expect(r.captions.facebook.tags).toEqual([]);
    expect(r.captions.linkedin.text).toBe("Séminaire à Bali");
    expect(r.media).toEqual(["https://s3.example/a", "https://s3.example/b"]);
    expect(r.facts).toEqual([{ label: "Prix à partir de", value: "14 900 DH", source: "catalogue" }]);
    expect(r.warnings).toEqual(["Places restantes : 9, « dernières places » non retenu.", "Légende X régénérée"]);
    expect(r.video.suggested).toBe(true);
    expect(r.suggestedScheduledAt).toBe("2026-11-17T18:00:00.000Z");
  });

  it("réponse vide : rien d'inventé", () => {
    const r = normalizeCompose(null);
    expect(r).toMatchObject({ title: "", linkUrl: "", networks: [], media: [], facts: [], warnings: [], suggestedScheduledAt: null, video: { suggested: false, prefill: null } });
  });

  it("bilingue sans `final` : FR puis AR", () => {
    const r = normalizeCompose({ captions: { facebook: { fr: "Bonjour", ar: "مرحبا" } } });
    expect(r.captions.facebook.text).toBe("Bonjour\n\nمرحبا");
  });

  it("hashtags : nettoyage, bloc de fin détaché, pas de doublon", () => {
    expect(cleanTag("voyage organisé!")).toBe("#voyageorganisé");
    expect(cleanTag("#")).toBe("");
    expect(splitTrailingHashtags("Texte\n\n#A #B ")).toEqual({ text: "Texte", tags: ["#A", "#B"] });
    expect(splitTrailingHashtags("Le #1 du voyage")).toEqual({ text: "Le #1 du voyage", tags: [] });
    expect(joinCaption("Bali #Bali", ["#Bali", "Voyage"])).toBe("Bali #Bali\n\n#Voyage");
    // Comme l'API : texte, ligne du lien, puis hashtags en dernier paragraphe.
    expect(joinCaption("Bali\n\n{lien}", ["#Bali"])).toBe("Bali\n\n{lien}\n\n#Bali");
    expect(joinCaption("", ["#A"])).toBe("#A");
    expect(joinCaption("Texte", [])).toBe("Texte");
  });

  it("« Utiliser » remplit l'éditeur : titre, lien, médias, légendes par réseau, créneau", () => {
    const r = normalizeCompose(raw, { networks: ["facebook", "instagram"] });
    const form = { ...postToForm(null), networks: ["facebook"], formats: {} };
    const edits = { instagram: { text: "IG modifié", tags: ["#Bali"] } };
    const f = applyCompose(form, r, { edits, media: ["https://s3.example/b"] });
    expect(f.title).toBe(raw.title);
    expect(f.linkUrl).toBe(raw.linkUrl);
    expect(f.networks).toEqual(["facebook", "instagram", "linkedin"]);
    expect(f.media).toEqual(["https://s3.example/b"]);
    expect(f.caption).toBe("Bali en décembre : 9 jours, dès 14 900 DH. {lien}");
    expect(f.captions).toEqual({ instagram: "IG modifié\n\n#Bali", linkedin: "Séminaire à Bali" });
    expect(f.formats).toEqual({ facebook: "square", instagram: "square", linkedin: "landscape" });
    expect(f.date).toBe("2026-11-17");
    expect(f.time).toBe("19:00");
    // Puce retirée : le hashtag disparaît aussi de la légende finale (pas de doublon avec le bloc de l'API).
    const ig = r.captions.instagram;
    const removed = applyCompose(form, r, { edits: { instagram: { text: ig.text, tags: ig.tags.filter((x) => x !== "#Indonésie") } } });
    expect(removed.captions.instagram).toBe("Bali en décembre 🌴 Dès 14 900 DH.\n{lien}\n\n#Bali #voyageorganisé #Voyage");
    expect(normalizeCompose({ ai: { provider: "deepseek", model: "deepseek-chat", attempts: 2 } }).ai).toEqual({ provider: "deepseek", model: "deepseek-chat", attempts: 2 });
    const noSlot = applyCompose({ ...form, date: "", time: "" }, r, { useSlot: false, media: [] });
    expect(noSlot.date).toBe("");
    expect(noSlot.media).toEqual(form.media);
  });
});

describe("Agent Réseaux", () => {
  it("normalise une exécution (étapes, progression, résumé, erreurs)", () => {
    const r = normalizeAgentRun({ id: "r1", status: "running", step: "writing", progress: { done: 2, total: 5 }, startedAt: "2026-11-13T08:00:00Z" });
    expect(agentStepIndex(r.step)).toBe(1);
    expect(agentStepLabel(r)).toBe("Rédaction des légendes (2/5)");
    expect(agentPercent(r)).toBe(47);
    const d = normalizeAgentRun({ id: "r2", status: "done", step: "done", summary: { created: 4 }, errors: [{ message: "Sujet ignoré : complet" }], error: "note" });
    expect(d.summary.created).toBe(4);
    expect(d.errors).toEqual(["Sujet ignoré : complet", "note"]);
    expect(agentPercent(d)).toBe(100);
    expect(agentStepLabel(normalizeAgentRun({ status: "failed" }))).toBe("Échec de la proposition");
    expect(normalizeAgentRun({ postIds: ["a", "b"] }).summary.created).toBe(2);
    // Forme de l'API (social.agent.ts → view).
    const api = normalizeAgentRun({
      id: "r3", status: "done", step: "done", kind: "weekly", progress: { done: 3, total: 3 },
      summary: { topics: [{ label: "Bali" }], posts: [{ postId: "p1", title: "Bali" }, { postId: "p2" }], created: 2, model: "deepseek-chat" },
      errors: [], createdBy: null, createdByName: "Lancement automatique",
    });
    expect(api).toMatchObject({ trigger: "auto", postIds: ["p1", "p2"], createdBy: "Lancement automatique", summary: { created: 2, topics: ["Bali"] } });
    expect(agentStepIndex("selection")).toBe(0);
    expect(agentStepIndex("create")).toBe(2);
    expect(normalizeAgentRuns({ runs: [{ id: "x" }] })[0].id).toBe("x");
    expect(normalizeAgentRuns(null)).toEqual([]);
  });

  it("repère les posts proposés par l'agent et les filtre", () => {
    const posts = [
      normalizePost({ id: "a", status: "draft", source: "agent:r1", rationale: "Départ dans 12 jours, 3 places", targets: [] }),
      normalizePost({ id: "b", status: "draft", source: "manual", targets: [] }),
    ];
    expect(isAgentPost(posts[0])).toBe(true);
    expect(isAgentPost(posts[1])).toBe(false);
    expect(posts[0].rationale).toBe("Départ dans 12 jours, 3 places");
    expect(filterPosts(posts, { origin: "ai" }).map((p) => p.id)).toEqual(["a"]);
    expect(filterPosts(posts, {}).length).toBe(2);
  });

  it("réglage hebdomadaire : lecture, contrôle, corps, prochain lancement", () => {
    expect(normalizeAgentSettings({})).toEqual({ supported: false, autoWeekly: false, day: 7, hour: "18:00" });
    const a = normalizeAgentSettings({ socialAgent: { autoWeekly: true, day: 5, hour: "09:30" } });
    expect(a).toEqual({ supported: true, autoWeekly: true, day: 5, hour: "09:30" });
    expect(normalizeAgentSettings({ socialAgent: { day: 9, hour: "25:00" } })).toMatchObject({ day: 7, hour: "18:00" });
    expect(agentSettingsErrors({ day: 3, hour: "9h" })).toEqual(["Heure invalide (HH:MM)."]);
    expect(agentSettingsPayload(a)).toEqual({ socialAgent: { autoWeekly: true, day: 5, hour: "09:30" } });
    // Vendredi 13 novembre 2026, 10:00 au Maroc (UTC+1) : vendredi 09:30 passé → vendredi suivant.
    const now = new Date("2026-11-13T09:00:00Z");
    expect(nextAgentRun(a, now)).toBe("2026-11-20T08:30:00.000Z");
    expect(nextAgentRun({ ...a, hour: "18:00" }, now)).toBe("2026-11-13T17:00:00.000Z");
    expect(nextAgentRun({ ...a, autoWeekly: false }, now)).toBeNull();
    expect(normalizeSettings({ socialAgent: { autoWeekly: true } }).socialAgent).toEqual({ autoWeekly: true });
    expect(normalizeSettings({}).socialAgent).toBeNull();
  });

  it("volume de la semaine selon le plan", () => {
    const v = agentWeeklyVolume({ facebook: { enabled: true, postsPerWeek: 3 }, instagram: { enabled: true, postsPerWeek: 4 }, x: { enabled: false, postsPerWeek: 5 } });
    expect(v).toEqual({ networks: ["facebook", "instagram"], publications: 7, posts: 4 });
    expect(agentWeeklyVolume({ facebook: { enabled: true, postsPerWeek: 20 } })).toMatchObject({ posts: 14, publications: 14 });
    expect(agentWeeklyVolume({}).posts).toBe(0);
  });
});

describe("erreurs et mise en route", () => {
  it("messages lisibles (API pas à jour, modèle non configuré, exécution en cours)", () => {
    expect(aiErrorText({ code: 404 })).toBe("Disponible après la mise à jour de l'API.");
    expect(aiErrorText({ code: 404, type: "social_ai_subject_not_found", message: "Package introuvable ou non publié." })).toBe("Package introuvable ou non publié.");
    const noKey = { code: 503, type: "ai_unavailable", message: "Agent Réseaux : aucune clé DeepSeek configurée" };
    expect(isAiNotConfigured(noKey)).toBe(true);
    expect(aiErrorText(noKey)).toMatch(/configurez un modèle dans Paramètres → Intégrations/);
    expect(aiErrorText({ code: 409, message: "Une exécution est déjà en cours." })).toBe("Une exécution est déjà en cours.");
    expect(aiErrorText({ code: 500 })).toBe("Génération impossible : réessayez.");
  });

  it("étape facultative « Essayer la création avec l'IA »", () => {
    const step = (o) => socialSetupSteps(o).find((s) => s.key === "try-ai");
    expect(step({}).state).toBe("todo");
    expect(step({}).optional).toBe(true);
    expect(step({ aiAvailable: false }).state).toBe("blocked");
    expect(step({ aiTried: true }).state).toBe("done");
    expect(step({ posts: [{ status: "draft", source: "agent:r1", targets: [] }] }).state).toBe("done");
    expect(step({}).action).toEqual({ label: "Créer avec l'IA", tab: "posts", anchor: "new-ai" });
  });
});
