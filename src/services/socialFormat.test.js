import { describe, expect, it } from "vitest";
import {
  captionCounters,
  casaToUtc,
  charCount,
  filterPosts,
  groupByDay,
  mediaWarnings,
  monthGrid,
  networkMode,
  nextSlots,
  normalizeAccount,
  normalizePost,
  normalizeStats,
  offsetLabel,
  planCapacity,
  postActions,
  postPayload,
  postToForm,
  approvalMessage,
  canMarkPublished,
  enabledNetworks,
  externalUrlError,
  normalizeSettings,
  oauthErrorText,
  stripLink,
  utcToCasa,
  validatePost,
  weekKeys,
  withLink,
} from "./socialFormat";

// Dates de 2025 : le décalage du Maroc y est le même dans toutes les versions de
// la base des fuseaux (Node, navigateurs) ; les règles postérieures peuvent changer.
describe("heure du Maroc ↔ UTC", () => {
  it("convertit l'heure du Maroc (GMT+1) en UTC", () => {
    expect(casaToUtc("2025-11-20", "19:30")).toBe("2025-11-20T18:30:00.000Z");
    expect(casaToUtc("2025-01-01", "00:30")).toBe("2024-12-31T23:30:00.000Z");
  });
  it("tient compte du passage à GMT pendant le Ramadan", () => {
    expect(casaToUtc("2025-03-10", "12:00")).toBe("2025-03-10T12:00:00.000Z");
    expect(offsetLabel(new Date("2025-03-10T12:00:00Z"))).toBe("GMT");
    expect(offsetLabel(new Date("2025-11-13T12:00:00Z"))).toBe("GMT+1");
  });
  it("aller-retour UTC → heure du Maroc", () => {
    expect(utcToCasa("2025-11-20T18:30:00.000Z")).toEqual({ date: "2025-11-20", time: "19:30" });
    expect(utcToCasa("2025-11-20T23:15:00Z")).toEqual({ date: "2025-11-21", time: "00:15" });
    expect(utcToCasa(casaToUtc("2026-07-14", "08:05"))).toEqual({ date: "2026-07-14", time: "08:05" });
  });
  it("refuse une date ou une heure invalide", () => {
    expect(casaToUtc("2025-11-20", "25:00")).toBeNull();
    expect(casaToUtc("", "10:00")).toBeNull();
  });
});

describe("créneaux du plan → prochaines dates", () => {
  // Vendredi 14 nov. 2025, 18:00 au Maroc.
  const now = new Date("2025-11-14T17:00:00Z");
  const plan = { enabled: true, slots: ["19:00", "12:30"], days: [2, 4, 6] };
  it("propose les créneaux suivants dans l'ordre (mardi, jeudi, samedi)", () => {
    expect(nextSlots(plan, { from: now, count: 3 })).toEqual([
      "2025-11-15T11:30:00.000Z", // samedi 12:30
      "2025-11-15T18:00:00.000Z", // samedi 19:00
      "2025-11-18T11:30:00.000Z", // mardi 12:30
    ]);
  });
  it("garde un créneau du jour s'il reste assez de temps, saute les créneaux pris", () => {
    const friday = { slots: ["18:10", "18:30", "20:00"], days: [5] };
    expect(nextSlots(friday, { from: now, count: 2, taken: ["2025-11-14T19:00:00.000Z"] })).toEqual(["2025-11-14T17:30:00.000Z", "2025-11-21T17:10:00.000Z"]);
  });
  it("fusionne plusieurs plans sans doublon, rien sans créneau", () => {
    const a = { slots: ["12:30"], days: [6] };
    const b = { slots: ["12:30", "09:00"], days: [6] };
    expect(nextSlots([a, b], { from: now, count: 2 })).toEqual(["2025-11-15T08:00:00.000Z", "2025-11-15T11:30:00.000Z"]);
    expect(nextSlots({ slots: [], days: [1] }, { from: now })).toEqual([]);
    expect(planCapacity(plan)).toBe(6);
  });
});

describe("légendes : lien court et compteurs", () => {
  const link = "https://www.followmetravel.ma/go/aZ3k9Qx";
  it("remplace {lien} ou ajoute le lien en fin de légende", () => {
    expect(withLink("Départ le 12 déc. Réservez ici : {lien}", "facebook", link)).toBe(`Départ le 12 déc. Réservez ici : ${link}`);
    expect(withLink("Bali 2026", "facebook", link)).toBe(`Bali 2026\n\n${link}`);
    expect(withLink("", "x", link)).toBe(link);
    expect(withLink(`Déjà là ${link}`, "facebook", link)).toBe(`Déjà là ${link}`);
  });
  it("Instagram : mention « lien dans la bio » + lien court", () => {
    expect(withLink("Bali 2026", "instagram", link)).toBe(`Bali 2026\n\nLien dans la bio · ${link}`);
  });
  it("retire le lien d'une légende enregistrée pour l'éditer, puis le remet à l'identique", () => {
    const fb = withLink("Bali 2026", "facebook", link);
    const ig = withLink("Bali 2026", "instagram", link);
    const placed = withLink("Réservez : {lien} !", "facebook", link);
    expect(stripLink(fb, "facebook", link)).toBe("Bali 2026");
    expect(stripLink(ig, "instagram", link)).toBe("Bali 2026");
    expect(stripLink(placed, "facebook", link)).toBe("Réservez : {lien} !");
    expect(withLink(stripLink(placed, "facebook", link), "facebook", link)).toBe(placed);
    expect(stripLink(link, "x", link)).toBe("");
    expect(stripLink("Sans lien", "x", "")).toBe("Sans lien");
  });
  it("sans lien : {lien} est retiré", () => {
    expect(withLink("Infos : {lien}", "facebook", "")).toBe("Infos :");
  });
  it("compte les caractères comme l'API (longueur de la légende finale, lien compris)", () => {
    expect(charCount("Bali 🌴")).toBe(7);
    expect(charCount(`Voir ${link}`)).toBe(5 + link.length);
    const [x] = captionCounters("a".repeat(281), "x");
    expect(x).toMatchObject({ count: 281, limit: 280, tone: "error" });
    expect(captionCounters("a".repeat(2000), "instagram")[0].tone).toBe("warn");
    expect(captionCounters("a".repeat(100), "linkedin")[0]).toMatchObject({ limit: 3000, tone: "ok" });
  });
  it("YouTube : titre (1re ligne, 100) et texte complet (5000)", () => {
    const [t, d] = captionCounters(`${"T".repeat(101)}\nDescription`, "youtube");
    expect(t).toMatchObject({ label: "Titre", count: 101, limit: 100, tone: "error" });
    expect(d).toMatchObject({ label: "Total", count: 113, limit: 5000, tone: "ok" });
  });
});

describe("posts", () => {
  const fbLink = "https://www.followmetravel.ma/go/AAAAAAA";
  const igLink = "https://www.followmetravel.ma/go/BBBBBBB";
  // Forme réelle de l'API (api/src/social/social.service.ts → postView).
  const raw = {
    id: "p1",
    title: "Bali décembre",
    status: "pending",
    scheduledAt: "2025-11-21T18:30:00.000Z",
    createdBy: "u-salma",
    createdByName: "Salma",
    rejectionReason: null,
    media: ["https://media.example/a"],
    linkUrl: "https://www.followmetravel.ma/voyages/x/bali",
    networks: ["facebook", "instagram"],
    targets: [
      { id: "t1", network: "facebook", caption: `Commune\n\n${fbLink}`, format: "landscape", status: "pending", mode: "auto", shortUrl: fbLink, shortCode: "AAAAAAA" },
      { id: "t2", network: "instagram", caption: `Spéciale IG\n\nLien dans la bio · ${igLink}`, format: "square", status: "pending", mode: "manual", shortUrl: igLink },
    ],
  };
  it("normalise la réponse de l'API (et le snake_case)", () => {
    const p = normalizePost(raw);
    expect(p).toMatchObject({ id: "p1", createdBy: "Salma", createdById: "u-salma", scheduledAt: raw.scheduledAt, linkUrl: raw.linkUrl, media: ["https://media.example/a"] });
    expect(p.targets[1]).toMatchObject({ id: "t2", network: "instagram", mode: "manual", shortUrl: igLink });
    expect(normalizePost({ id: "x", scheduled_at: "2026-01-01T00:00:00Z", rejection_reason: "Prix", targets: [] })).toMatchObject({ scheduledAt: "2026-01-01T00:00:00Z", rejectReason: "Prix" });
  });
  it("formulaire (liens retirés) ↔ corps de requête", () => {
    const form = postToForm(raw);
    expect(form).toMatchObject({ id: "p1", networks: ["facebook", "instagram"], caption: "Commune", captions: { instagram: "Spéciale IG" }, date: "2025-11-21", time: "19:30" });
    expect(postPayload(form)).toEqual({
      title: "Bali décembre",
      scheduledAt: "2025-11-21T18:30:00.000Z",
      linkUrl: raw.linkUrl,
      media: ["https://media.example/a"],
      caption: "Commune",
      targets: [
        { network: "facebook", caption: "Commune", format: "landscape" },
        { network: "instagram", caption: "Spéciale IG", format: "square" },
      ],
    });
    const dup = postToForm(raw, { duplicate: true });
    expect(dup).toMatchObject({ id: null, title: "Bali décembre (copie)", date: "", time: "", caption: "Commune" });
  });
  it("actions selon le statut et le rôle (règles de l'API)", () => {
    expect(postActions({ status: "draft" })).toEqual(["edit", "submit", "duplicate", "delete"]);
    // Suppression : jamais publiés pour tous ; publiés pour l'admin ; en cours jamais.
    expect(postActions({ status: "cancelled" })).toContain("delete");
    expect(postActions({ status: "failed" })).toContain("delete");
    expect(postActions({ status: "published" })).not.toContain("delete");
    expect(postActions({ status: "published" }, { isAdmin: true })).toContain("delete");
    expect(postActions({ status: "sent_to_inbox" }, { isAdmin: true })).toContain("delete");
    expect(postActions({ status: "scheduled" }, { isAdmin: true })).not.toContain("delete");
    expect(postActions({ status: "approved" }, { isAdmin: true })).not.toContain("delete");
    expect(postActions({ status: "pending" })).toEqual(["edit", "duplicate"]);
    expect(postActions({ status: "pending", createdById: "u1" }, { userId: "u1" })).toEqual(["edit", "cancel", "duplicate"]);
    expect(postActions({ status: "scheduled", createdById: "u1" }, { userId: "u1" })).toEqual(["duplicate"]);
    expect(postActions({ status: "pending" }, { isAdmin: true })).toEqual(["edit", "approve", "reject", "cancel", "duplicate"]);
    expect(postActions({ status: "failed" }, { isAdmin: true })).toEqual(["retry", "cancel", "duplicate", "delete"]);
    expect(postActions({ status: "scheduled" }, { isAdmin: true })).toEqual(["cancel", "duplicate"]);
    expect(postActions({ status: "published" }, { isAdmin: true })).toEqual(["duplicate", "delete"]);
    const p = normalizePost(raw);
    expect(canMarkPublished(p, p.targets[1])).toBe(false); // pas encore validé
    const approved = { ...p, status: "approved", targets: [p.targets[0], { ...p.targets[1], status: "approved" }] };
    expect(canMarkPublished(approved, approved.targets[1])).toBe(true);
    expect(canMarkPublished({ ...p, status: "scheduled" }, { ...p.targets[0], status: "scheduled" })).toBe(false); // automatique prévue
    expect(canMarkPublished({ ...p, status: "failed" }, { ...p.targets[0], status: "failed" })).toBe(true); // échec : publication à la main possible
  });
  it("adresse d'un post publié à la main", () => {
    expect(externalUrlError("https://www.instagram.com/p/abc/", "instagram")).toBeNull();
    expect(externalUrlError("https://m.facebook.com/story.php?id=1", "facebook")).toBeNull();
    expect(externalUrlError("http://www.instagram.com/p/abc/", "instagram")).toMatch(/https Instagram/);
    expect(externalUrlError("https://evil-instagram.com/p", "instagram")).toMatch(/instagram\.com/);
    expect(externalUrlError("", "x")).toBe("Collez l'adresse du post publié.");
  });
  it("validation avant soumission", () => {
    const now = new Date("2026-11-13T12:00:00Z");
    const ok = { title: "T", networks: ["facebook"], media: [], caption: "Texte", date: "2026-11-20", time: "10:00" };
    expect(validatePost(ok, { now, submit: true })).toEqual([]);
    expect(validatePost({ ...ok, networks: ["instagram"] }, { now })).toContain("Instagram exige au moins une image ou une vidéo.");
    expect(validatePost({ ...ok, date: "2026-11-01" }, { now })).toContain("La date de programmation est passée.");
    expect(validatePost({ ...ok, networks: ["x"], caption: "a".repeat(300) }, { now })).toContain("Légende X trop longue.");
    expect(validatePost({ ...ok, networks: ["x"], caption: "a".repeat(240), linkUrl: "https://www.followmetravel.ma/" }, { now })).toContain("Légende X trop longue."); // lien compris
    expect(validatePost({ ...ok, caption: "" }, { now, submit: true })).toContain("Écrivez une légende.");
  });
  it("règles des médias (Instagram JPEG, Facebook JPEG/PNG/GIF)", () => {
    expect(mediaWarnings(["https://m/a.png"], ["instagram"])).toEqual(["Instagram n'accepte que le JPEG : une image est en PNG, GIF ou WebP, exportez-la en JPEG."]);
    expect(mediaWarnings(["https://s3.example/bucket/6ad49efe620ea6748928"], ["instagram", "facebook"])).toEqual([]);
    expect(mediaWarnings(["https://s3.example/b/x"], ["facebook"], { "https://s3.example/b/x": "image/webp" })).toEqual(["Facebook accepte les images JPEG, PNG ou GIF : une image est dans un autre format (WebP…)."]);
    expect(mediaWarnings(["https://s3.example/b/x"], ["facebook"], { "https://s3.example/b/x": "image/png" })).toEqual([]);
  });
  it("vidéo : une seule par post, sans image ; acceptée par Instagram", () => {
    const v = "https://s3.example/b/video-1.mp4";
    expect(mediaWarnings([v], ["instagram", "facebook"])).toEqual([]);
    expect(mediaWarnings([v, "https://s3.example/b/a.jpg"], ["facebook"])).toEqual(["Un post contient soit une vidéo, soit des images : retirez les images ou la vidéo."]);
    expect(mediaWarnings([v, "https://s3.example/b/v2.mp4"], [])).toEqual(["Une seule vidéo par post."]);
    expect(mediaWarnings(["https://s3.example/b/x"], ["instagram"], { "https://s3.example/b/x": "video/mp4" })).toEqual([]);
    const now = new Date("2026-11-13T12:00:00Z");
    const ok = { title: "T", networks: ["instagram"], media: [v], caption: "Texte" };
    expect(validatePost(ok, { now, submit: true })).toEqual([]);
    expect(validatePost({ ...ok, media: [v, "https://s3.example/b/a.jpg"] }, { now })).toContain("Un post contient soit une vidéo, soit des images, pas les deux.");
    expect(validatePost({ ...ok, media: [v, "https://s3.example/b/v2.mp4"] }, { now })).toContain("Une seule vidéo par post.");
  });
  it("filtre et regroupe par jour (heure du Maroc)", () => {
    const posts = [
      normalizePost(raw),
      normalizePost({ id: "p2", title: "Omra", status: "draft", scheduledAt: "2025-11-21T23:30:00Z", targets: [{ network: "x", caption: "omra" }] }),
    ];
    expect(filterPosts(posts, { network: "x" }).map((p) => p.id)).toEqual(["p2"]);
    expect(filterPosts(posts, { q: "spéciale" }).map((p) => p.id)).toEqual(["p1"]);
    const days = groupByDay(posts);
    expect([...days.keys()]).toEqual(["2025-11-21", "2025-11-22"]);
  });
});

describe("calendrier", () => {
  it("semaine du lundi au dimanche et grille du mois", () => {
    expect(weekKeys("2026-11-13")).toEqual(["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"]);
    const grid = monthGrid("2026-11-13");
    expect(grid[0][0]).toEqual({ key: "2026-10-26", inMonth: false });
    expect(grid.at(-1).at(-1)).toEqual({ key: "2026-12-06", inMonth: false });
    expect(grid.length).toBe(6);
  });
});

describe("comptes, réglages et mesure", () => {
  it("compte qui expire bientôt et mode du réseau", () => {
    const a = normalizeAccount({ id: "a1", network: "facebook", status: "connected", expiresSoon: true, expiresAt: "2026-11-20T00:00:00.000Z", username: null });
    expect(a).toMatchObject({ displayStatus: "expiring", expiresAt: "2026-11-20T00:00:00.000Z" });
    expect(networkMode("facebook", [a])).toBe("auto");
    expect(networkMode("instagram", [a])).toBe("manual");
    // TikTok : publication en direct possible une fois le compte connecté.
    expect(networkMode("tiktok", [{ network: "tiktok", status: "connected" }])).toBe("auto");
    expect(networkMode("tiktok", [])).toBe("manual");
    // YouTube, LinkedIn, X : à la main, ou via Postiz avec un compte choisi.
    expect(networkMode("youtube", [])).toBe("manual");
    const viaPostiz = normalizeSettings({ postizApiKeySet: true, providers: { youtube: { provider: "postiz", postizIntegrationId: "i-yt" } } });
    expect(networkMode("youtube", [], viaPostiz)).toBe("auto");
    expect(networkMode("youtube", [], viaPostiz, [])).toBe("manual");
    expect(networkMode("facebook", [a], normalizeSettings({ providers: { facebook: { provider: "manual" } } }))).toBe("manual");
  });

  it("réglages TikTok et Postiz : secrets jamais renvoyés, valeurs par défaut", () => {
    const empty = normalizeSettings({});
    expect(empty).toMatchObject({ tiktokMode: "inbox", tiktokAudited: false, tiktokSupported: false, postizSupported: false, providersSupported: false, postizBaseUrl: "https://api.postiz.com/public/v1" });
    expect(empty.providers).toMatchObject({ facebook: { provider: "direct" }, tiktok: { provider: "direct" }, youtube: { provider: "manual" }, x: { provider: "manual" } });
    const s = normalizeSettings({
      tiktokClientKey: "awx123",
      tiktokClientSecretSet: true,
      tiktokClientSecretLast4: "9f3a",
      tiktokMode: "direct",
      tiktokAudited: true,
      postizApiKeySet: true,
      postizBaseUrl: "https://postiz.agence.ma/api/public/v1",
      providers: { linkedin: { provider: "postiz", postizIntegrationId: "i-li" }, facebook: { provider: "bizarre" } },
    });
    expect(s).toMatchObject({ tiktokClientKey: "awx123", tiktokClientSecretSet: true, tiktokMode: "direct", tiktokAudited: true, tiktokSupported: true, postizSupported: true, providersSupported: true });
    expect(s.providers.linkedin).toMatchObject({ provider: "postiz", postizIntegrationId: "i-li" });
    expect(s.providers.facebook.provider).toBe("direct");
    expect(JSON.stringify(s)).not.toMatch(/tiktokClientSecret"|postizApiKey"/);
  });

  it("cible TikTok : choix enregistrés et statut « dans l'app TikTok »", () => {
    const p = normalizePost({
      id: "p1",
      status: "published",
      targets: [{ id: "t1", network: "tiktok", mode: "auto", status: "sent_to_inbox", tiktok: { privacy_level: "SELF_ONLY", disable_comment: false, disable_duet: true, brand_organic_toggle: true, consent: true } }],
    });
    const t = p.targets[0];
    expect(t).toMatchObject({ provider: "direct", status: "sent_to_inbox" });
    expect(t.tiktok).toMatchObject({ privacyLevel: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: false, disclose: true, yourBrand: true, brandedContent: false, consent: true });
    expect(canMarkPublished(p, t)).toBe(true);
    const form = postToForm(p);
    expect(form.tiktok.privacyLevel).toBe("SELF_ONLY");
    // L'accord est redemandé à chaque ouverture de l'éditeur.
    expect(form.tiktok.consent).toBe(false);
    const body = postPayload({ ...form, networks: ["tiktok", "facebook", "youtube"], youtube: { visibility: "unlisted" }, caption: "Bali en vidéo\nSuite" });
    expect(body.targets[0].options).toEqual({ privacyLevel: "SELF_ONLY", disableComment: false, disableDuet: true, disableStitch: true, brandOrganicToggle: true, brandContentToggle: false, videoCoverTimestampMs: 0, isAigc: false });
    expect(body.targets[1].options).toBeUndefined();
    expect(body.targets[2].options).toEqual({ title: "Bali en vidéo", visibility: "unlisted" });
  });
  it("réseaux proposés : ceux activés dans le plan", () => {
    const s = normalizeSettings({ plans: { facebook: { enabled: true, slots: ["12:30"], days: [1] }, x: { enabled: true } }, appDomain: "api.example", metaAppSecretUnreadable: true });
    expect(enabledNetworks(s)).toEqual(["facebook", "x"]);
    expect(s).toMatchObject({ appDomain: "api.example", metaAppSecretUnreadable: true });
    expect(enabledNetworks(normalizeSettings({}))).toEqual([]);
    const m = normalizeSettings({ music: [{ url: "https://s3.example/b/ete.mp3", title: " Été ", credit: "Licence X" }, { url: "", title: "vide" }, { url: "https://s3.example/b/b.mp3" }] });
    expect(m.music).toEqual([{ url: "https://s3.example/b/ete.mp3", title: "Été", credit: "Licence X" }]);
    expect(m.musicSupported).toBe(true);
    expect(normalizeSettings({}).musicSupported).toBe(false);
    expect(enabledNetworks(null)).toHaveLength(6);
    expect(oauthErrorText("no_pages")).toMatch(/Aucune Page/);
    expect(oauthErrorText("??")).toMatch(/échoué/);
  });
  it("statistiques (forme de l'API) : réseaux actifs, totaux, plateforme, notes", () => {
    const s = normalizeStats({
      from: "2026-10-14T00:00:00.000Z",
      to: "2026-11-13T00:00:00.000Z",
      totals: { posts: 5, clicks: 80, visits: 60, leads: 5, reservations: 1 },
      networks: [
        { network: "facebook", label: "Facebook", posts: 3, clicks: 50, visits: 40, visitsOther: 4, leads: 3, leadsOther: 0, reservations: 0, reservationsOther: 0, metrics: null },
        { network: "instagram", label: "Instagram", posts: 2, clicks: 30, visits: 20, visitsOther: 0, leads: 2, leadsOther: 0, reservations: 1, reservationsOther: 0, metrics: { impressions: 900, reach: 700, likes: 40, comments: null, shares: null, saves: 3, clicks: null } },
        { network: "x", label: "X", posts: 0, clicks: 0, visits: 0, visitsOther: 0, leads: 0, leadsOther: 0, reservations: 0, reservationsOther: 0, metrics: null },
      ],
      posts: [{ id: "b", title: "B", networks: ["instagram"], clicks: 40, visits: 30, leads: 2, reservations: 1, byNetwork: {} }],
      daily: [{ day: "2026-11-12", clicks: 7, byNetwork: { facebook: 7 } }],
      notes: ["Attribution par session."],
    });
    expect(s.networks.map((n) => [n.network, n.active])).toEqual([["facebook", true], ["instagram", true], ["x", false]]);
    expect(s.totals).toMatchObject({ posts: 5, clicks: 80, reservations: 1, visitsOther: 4, hasPlatform: true });
    expect(s.networks[1].platform).toMatchObject({ impressions: 900, likes: 40, comments: null });
    expect(s.posts[0]).toMatchObject({ id: "b", reservations: 1 });
    expect(s.daily).toEqual([{ day: "2026-11-12", clicks: 7, byNetwork: { facebook: 7 } }]);
    expect(s.notes).toEqual(["Attribution par session."]);
  });
});

describe("message après validation", () => {
  it("distingue publication automatique programmée et publication manuelle", () => {
    const now = new Date("2025-11-14T12:00:00Z");
    const post = {
      scheduledAt: "2025-11-15T18:00:00.000Z",
      targets: [
        { network: "facebook", mode: "auto", status: "scheduled" },
        { network: "tiktok", mode: "manual", status: "approved" },
      ],
    };
    expect(approvalMessage(post, now)).toBe(
      "Post validé : publication automatique le sam. 15 nov., 19:00 (heure du Maroc) sur Facebook ; à publier à la main sur TikTok (ouvrez le post : visuel, légende, puis « Marquer comme publié »)."
    );
    expect(approvalMessage({ targets: [{ network: "x", mode: "manual", status: "approved" }] }, now)).toMatch(/^Post validé : à publier à la main sur X/);
  });
});
