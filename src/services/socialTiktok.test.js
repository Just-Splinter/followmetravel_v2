import { describe, expect, it } from "vitest";
import {
  EMPTY_TIKTOK,
  TIKTOK_TEXTS,
  brandedBlockedReason,
  clientKeyError,
  clientSecretError,
  declarationKind,
  disclosureLabel,
  interactionChoices,
  normalizeCreatorInfo,
  normalizeTiktokOptions,
  privacyChoices,
  sanitizeTiktok,
  tiktokAccount,
  tiktokErrors,
  tiktokMode,
  tiktokOauthErrorText,
  tiktokPayload,
  tiktokRedirectFallback,
  tiktokWarnings,
} from "./socialTiktok";

const CREATOR = {
  creator_nickname: "Follow Me Travel",
  creator_username: "followmetravel",
  creator_avatar_url: "https://p16.tiktokcdn.com/a.jpeg",
  privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY", "INCONNU"],
  comment_disabled: false,
  duet_disabled: true,
  stitch_disabled: false,
  max_video_post_duration_sec: 300,
};

describe("TikTok : infos du créateur", () => {
  it("snake_case (réponse TikTok) ou camelCase (API), options inconnues écartées", () => {
    const a = normalizeCreatorInfo({ data: CREATOR });
    expect(a).toMatchObject({ nickname: "Follow Me Travel", username: "followmetravel", privacyOptions: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], duetDisabled: true, maxDurationSec: 300, canPost: true });
    const b = normalizeCreatorInfo({ creatorNickname: "FMT", privacyLevelOptions: ["SELF_ONLY"], commentDisabled: true, canPost: false, reason: "spam_risk_too_many_posts" });
    expect(b).toMatchObject({ nickname: "FMT", privacyOptions: ["SELF_ONLY"], commentDisabled: true, canPost: false, maxDurationSec: null });
    // Forme de l'API du module (GET /v1/social/tiktok/creator-info).
    const api = normalizeCreatorInfo({
      mode: "direct",
      account: { name: "FMT", username: "fmt", avatar: "https://x/a.jpg" },
      canPost: true,
      creator: { nickname: "Follow Me", username: "followme", avatarUrl: "https://x/c.jpg" },
      privacyLevelOptions: ["FOLLOWER_OF_CREATOR", "SELF_ONLY"],
      maxVideoPostDurationSec: 600,
    });
    expect(api).toMatchObject({ nickname: "Follow Me", username: "followme", avatar: "https://x/c.jpg", privacyOptions: ["FOLLOWER_OF_CREATOR", "SELF_ONLY"], maxDurationSec: 600 });
    expect(normalizeCreatorInfo({ account: { name: "FMT" }, creator: null, canPost: false, reason: "TikTok indisponible." })).toMatchObject({ nickname: "FMT", canPost: false, reason: "TikTok indisponible." });
    expect(tiktokAccount({ account: { name: "Compte" } }, { info: a })).toEqual({ name: "Follow Me Travel", username: "followmetravel", avatar: "https://p16.tiktokcdn.com/a.jpeg" });
    expect(tiktokAccount({ account: { name: "Compte" } }, null)).toEqual({ name: "Compte" });
  });
});

describe("TikTok : exigences d'interface (Content Sharing Guidelines)", () => {
  const creator = normalizeCreatorInfo(CREATOR);

  it("rien n'est pré-sélectionné", () => {
    expect(EMPTY_TIKTOK).toMatchObject({ privacyLevel: "", allowComment: false, allowDuet: false, allowStitch: false, disclose: false, consent: false });
    expect(normalizeTiktokOptions(null)).toEqual({ ...EMPTY_TIKTOK });
  });

  it("confidentialité : options de creator_info ; « Moi uniquement » seul sans audit ; toutes via Postiz", () => {
    expect(privacyChoices({ creator, provider: "direct", audited: true }).map((c) => c.value)).toEqual(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"]);
    expect(privacyChoices({ creator, provider: "direct", audited: false }).map((c) => c.value)).toEqual(["SELF_ONLY"]);
    expect(privacyChoices({ creator: null, provider: "direct", audited: true })).toEqual([]);
    expect(privacyChoices({ provider: "postiz" }).map((c) => c.value)).toEqual(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]);
  });

  it("contenu de marque : « Moi uniquement » grisé, et inversement", () => {
    const c = privacyChoices({ creator, provider: "direct", audited: true, brandedContent: true }).find((x) => x.value === "SELF_ONLY");
    expect(c).toMatchObject({ disabled: true, reason: TIKTOK_TEXTS.brandedNotPrivate });
    expect(brandedBlockedReason({ privacyLevel: "SELF_ONLY" }, { provider: "direct", audited: true })).toMatch(/ne peut pas être « privé »/);
    expect(brandedBlockedReason({ privacyLevel: "PUBLIC_TO_EVERYONE" }, { provider: "direct", audited: true })).toBe("");
    expect(brandedBlockedReason({ privacyLevel: "" }, { provider: "direct", audited: false })).toMatch(/auditée/);
  });

  it("interactions grisées si le compte les interdit, décochées par sanitizeTiktok", () => {
    expect(interactionChoices(creator).map((c) => c.disabled)).toEqual([false, true, false]);
    expect(sanitizeTiktok({ allowDuet: true, allowComment: true }, creator)).toMatchObject({ allowDuet: false, allowComment: true });
    expect(sanitizeTiktok({ disclose: false, yourBrand: true, brandedContent: true })).toMatchObject({ yourBrand: false, brandedContent: false });
  });

  it("étiquettes et déclaration selon la divulgation", () => {
    expect(disclosureLabel({ disclose: false, yourBrand: true })).toBeNull();
    expect(disclosureLabel({ disclose: true, yourBrand: true })).toBe("Votre vidéo sera étiquetée « Contenu promotionnel ».");
    expect(disclosureLabel({ disclose: true, brandedContent: true })).toBe("Votre vidéo sera étiquetée « Partenariat rémunéré ».");
    expect(disclosureLabel({ disclose: true, yourBrand: true, brandedContent: true })).toBe("Votre vidéo sera étiquetée « Partenariat rémunéré ».");
    expect(declarationKind({ disclose: true, yourBrand: true })).toBe("music");
    expect(declarationKind({ disclose: true, brandedContent: true })).toBe("branded");
    expect(declarationKind(EMPTY_TIKTOK)).toBe("music");
  });

  it("erreurs bloquantes en publication directe", () => {
    const ctx = { provider: "direct", mode: "direct", audited: true, creator, hasVideo: true, durationSec: 20 };
    expect(tiktokErrors(EMPTY_TIKTOK, ctx)).toEqual(["TikTok : choisissez qui peut voir la vidéo.", "TikTok : cochez l'accord d'envoi de la vidéo vers le compte TikTok."]);
    const ok = { ...EMPTY_TIKTOK, privacyLevel: "PUBLIC_TO_EVERYONE", consent: true };
    expect(tiktokErrors(ok, ctx)).toEqual([]);
    expect(tiktokErrors({ ...ok, disclose: true }, ctx)).toEqual([`TikTok : ${TIKTOK_TEXTS.needDisclosure}`]);
    expect(tiktokErrors({ ...ok, privacyLevel: "SELF_ONLY", disclose: true, brandedContent: true }, ctx)).toEqual([`TikTok : ${TIKTOK_TEXTS.brandedNotPrivate}`]);
    expect(tiktokErrors(ok, { ...ctx, durationSec: 400 })).toEqual(["TikTok : vidéo trop longue pour ce compte (400 s, 300 s au plus)."]);
    expect(tiktokErrors(ok, { ...ctx, audited: false })).toEqual(["TikTok : application non auditée, seule la visibilité « Moi uniquement » est possible."]);
    expect(tiktokErrors(ok, { ...ctx, creator: { ...creator, canPost: false } })[0]).toMatch(/pour le moment/);
    expect(tiktokErrors(ok, { ...ctx, creator: null, creatorError: "lecture impossible." })).toEqual(["TikTok : lecture impossible."]);
    expect(tiktokErrors(ok, { ...ctx, hasVideo: false, hasImages: true })[0]).toMatch(/pas des images/);
  });

  it("mode brouillon : seuls la vidéo et l'accord comptent ; Postiz sans creator_info", () => {
    expect(tiktokErrors(EMPTY_TIKTOK, { provider: "direct", mode: "inbox", hasVideo: true })).toEqual(["TikTok : cochez l'accord d'envoi de la vidéo vers le compte TikTok."]);
    expect(tiktokErrors({ ...EMPTY_TIKTOK, consent: true }, { provider: "postiz", mode: "inbox", hasVideo: false })).toEqual(["TikTok : ajoutez une vidéo (« Créer une vidéo »)."]);
    expect(tiktokErrors({ ...EMPTY_TIKTOK, consent: true, privacyLevel: "PUBLIC_TO_EVERYONE" }, { provider: "postiz", mode: "direct", audited: false, hasVideo: true })).toEqual([]);
  });

  it("avertissements non bloquants", () => {
    expect(tiktokWarnings({ provider: "direct", mode: "direct", audited: false, hasVideo: true, moduleVideo: false })).toHaveLength(2);
    expect(tiktokWarnings({ provider: "postiz", mode: "direct", audited: false, hasVideo: true, moduleVideo: false })).toEqual([]);
    expect(tiktokWarnings({ provider: "direct", mode: "inbox", hasVideo: true, moduleVideo: null })).toEqual([]);
  });
});

describe("TikTok : enregistrement et connexion", () => {
  it("charge utile : interactions inversées, divulgation seulement si activée", () => {
    expect(tiktokPayload({ privacyLevel: "MUTUAL_FOLLOW_FRIENDS", allowComment: true, disclose: false, yourBrand: true, consent: true })).toEqual({
      privacyLevel: "MUTUAL_FOLLOW_FRIENDS",
      disableComment: false,
      disableDuet: true,
      disableStitch: true,
      brandOrganicToggle: false,
      brandContentToggle: false,
      videoCoverTimestampMs: 0,
      isAigc: false,
    });
    expect(tiktokPayload(EMPTY_TIKTOK).privacyLevel).toBeNull();
    // Aller-retour : ce qui est envoyé se relit à l'identique.
    const o = { ...EMPTY_TIKTOK, privacyLevel: "PUBLIC_TO_EVERYONE", allowStitch: true, disclose: true, brandedContent: true, isAigc: true };
    expect(normalizeTiktokOptions(tiktokPayload(o))).toEqual(o);
  });

  it("mode, URI de redirection, messages d'erreur OAuth, identifiants", () => {
    expect(tiktokMode(null)).toBe("inbox");
    expect(tiktokMode({ tiktokMode: "direct" })).toBe("direct");
    expect(tiktokRedirectFallback("https://api.example.ma/")).toBe("https://api.example.ma/v1/social/tiktok/callback");
    for (const r of ["state", "denied", "config", "exchange", "scope"]) expect(tiktokOauthErrorText(r)).not.toMatch(/a échoué ou a été annulée/);
    expect(tiktokOauthErrorText("???")).toMatch(/a échoué ou a été annulée/);
    expect(clientKeyError("awx1y2z3a4b5c6d7")).toBeNull();
    expect(clientKeyError("aw x1")).toMatch(/lettres et des chiffres/);
    expect(clientSecretError("a".repeat(32))).toBeNull();
    expect(clientSecretError("court")).toMatch(/invalide/);
  });
});
