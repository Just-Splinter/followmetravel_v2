// Dashboard → Réseaux : règles d'interface de la publication TikTok (Content
// Posting API, en direct ou via Postiz). Fonctions pures, testées dans
// socialTiktok.test.js. Exigences reprises des « Content Sharing Guidelines »
// de TikTok (https://developers.tiktok.com/doc/content-sharing-guidelines/) :
// compte publiant affiché, confidentialité choisie par l'utilisateur (aucune
// valeur par défaut, options de creator_info), interactions décochées par
// défaut et grisées si le compte les interdit, divulgation du contenu
// commercial, durée maximale, aperçu, consentement explicite avant l'envoi.

/** Niveaux de confidentialité TikTok (valeurs de l'API) et libellés. */
export const TIKTOK_PRIVACY = {
  PUBLIC_TO_EVERYONE: "Tout le monde",
  MUTUAL_FOLLOW_FRIENDS: "Amis (abonnés que vous suivez aussi)",
  FOLLOWER_OF_CREATOR: "Abonnés",
  SELF_ONLY: "Moi uniquement (privé)",
};
export const PRIVACY_KEYS = Object.keys(TIKTOK_PRIVACY);

/** Modes de publication TikTok (réglage `tiktokMode`). */
export const TIKTOK_MODES = {
  inbox: {
    label: "Brouillon dans l'app TikTok",
    text: "La vidéo et la légende arrivent dans la boîte de réception de l'application TikTok du compte : vous choisissez la confidentialité, la musique et les mentions dans l'app, puis publiez. Fonctionne dès la connexion, sans audit de TikTok.",
  },
  direct: {
    label: "Publication directe",
    text: "La vidéo est publiée sur le profil à l'heure prévue, avec la confidentialité, les interactions et la divulgation choisies dans l'éditeur. Tant que TikTok n'a pas audité l'application, la vidéo reste privée (visible par vous seul).",
  },
};
export const TIKTOK_MODE_KEYS = Object.keys(TIKTOK_MODES);

export const TIKTOK_SCOPES = ["user.info.basic", "video.upload", "video.publish"];
export const TIKTOK_OPTIONAL_SCOPES = ["video.list"];

/** Pages légales à lier dans la déclaration (textes exigés par TikTok). */
export const TIKTOK_LINKS = {
  music: "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en",
  branded: "https://www.tiktok.com/legal/page/global/bc-policy/en",
};

/** Messages exigés par TikTok, traduits. */
export const TIKTOK_TEXTS = {
  needDisclosure: "Vous devez indiquer si votre contenu fait la promotion de vous-même, d'un tiers, ou des deux.",
  brandedNotPrivate: "La visibilité d'un contenu de marque ne peut pas être « privé ».",
  labelPromotional: "Votre vidéo sera étiquetée « Contenu promotionnel ».",
  labelPaid: "Votre vidéo sera étiquetée « Partenariat rémunéré ».",
  processing: "Après la publication, TikTok peut mettre quelques minutes à traiter la vidéo avant qu'elle n'apparaisse sur le profil.",
  inbox: "Vous finaliserez dans l'app TikTok : la vidéo arrive dans la boîte de réception du compte. Touchez la notification TikTok pour terminer l'édition (légende, confidentialité, musique, mentions) et publier.",
  inboxCaption: "La légende n'est pas transmise en mode brouillon : copiez-la, puis collez-la dans l'app TikTok au moment de publier.",
  branding: "Les règles de TikTok peuvent refuser une vidéo avec un logo, un filigrane ou un texte promotionnel ajouté (« Réservez sur… », lien) : pour TikTok, préférez une vidéo sans écran final de marque.",
};

const bool = (v) => v === true || v === "true" || v === 1;
const first = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

/**
 * Infos du créateur (GET /v1/social/tiktok/creator-info, d'après
 * /v2/post/publish/creator_info/query/), champs camelCase ou snake_case.
 */
export function normalizeCreatorInfo(raw) {
  const r = raw?.data && typeof raw.data === "object" ? raw.data : raw?.creatorInfo || raw || {};
  // API du module : { creator: { nickname, username, avatarUrl }, account: { name, username, avatar }, privacyLevelOptions, … }.
  const c = r.creator && typeof r.creator === "object" ? r.creator : {};
  const a = r.account && typeof r.account === "object" ? r.account : {};
  const options = first(r, "privacyLevelOptions", "privacy_level_options");
  const max = Number(first(r, "maxVideoPostDurationSec", "max_video_post_duration_sec"));
  const canPost = first(r, "canPost", "can_post");
  return {
    nickname: String(first(c, "nickname") ?? first(r, "creatorNickname", "creator_nickname", "nickname", "displayName", "display_name") ?? first(a, "name") ?? ""),
    username: String(first(c, "username") ?? first(r, "creatorUsername", "creator_username", "username") ?? first(a, "username") ?? "").replace(/^@/, ""),
    avatar: String(first(c, "avatarUrl", "avatar_url") ?? first(r, "creatorAvatarUrl", "creator_avatar_url", "avatarUrl", "avatar_url", "avatar") ?? first(a, "avatar") ?? ""),
    privacyOptions: (Array.isArray(options) ? options : []).filter((o) => PRIVACY_KEYS.includes(o)),
    commentDisabled: bool(first(r, "commentDisabled", "comment_disabled")),
    duetDisabled: bool(first(r, "duetDisabled", "duet_disabled")),
    stitchDisabled: bool(first(r, "stitchDisabled", "stitch_disabled")),
    maxDurationSec: Number.isFinite(max) && max > 0 ? max : null,
    canPost: canPost === undefined ? true : bool(canPost),
    reason: String(first(r, "reason", "message") || ""),
  };
}

/** Choix TikTok de l'éditeur, vides par défaut (exigence TikTok : rien de pré-coché). */
export const EMPTY_TIKTOK = Object.freeze({
  privacyLevel: "",
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  disclose: false,
  yourBrand: false,
  brandedContent: false,
  coverMs: 0,
  /** Contenu généré par IA (étiquette TikTok). */
  isAigc: false,
  /** Accord explicite avant l'envoi (exigence TikTok) : redemandé à chaque ouverture de l'éditeur, jamais enregistré. */
  consent: false,
});

/**
 * Choix TikTok enregistrés sur une cible (`tiktok`, `tiktokOptions`, `options`
 * ou `postInfo`), en camelCase ou snake_case (`disable_comment`, `privacy_level`…).
 */
export function normalizeTiktokOptions(raw) {
  const o = raw && typeof raw === "object" ? raw : null;
  if (!o) return { ...EMPTY_TIKTOK };
  const yes = (allowKeys, disableKeys) => {
    const a = first(o, ...allowKeys);
    if (a !== undefined) return bool(a);
    const d = first(o, ...disableKeys);
    return d === undefined ? false : !bool(d);
  };
  const yourBrand = bool(first(o, "brandOrganicToggle", "brand_organic_toggle", "yourBrand"));
  const brandedContent = bool(first(o, "brandContentToggle", "brand_content_toggle", "brandedContent"));
  const privacy = String(first(o, "privacyLevel", "privacy_level") || "");
  return {
    privacyLevel: PRIVACY_KEYS.includes(privacy) ? privacy : "",
    allowComment: yes(["allowComment", "comment"], ["disableComment", "disable_comment"]),
    allowDuet: yes(["allowDuet", "duet"], ["disableDuet", "disable_duet"]),
    allowStitch: yes(["allowStitch", "stitch"], ["disableStitch", "disable_stitch"]),
    disclose: yourBrand || brandedContent || bool(first(o, "disclose", "commercialContent")),
    yourBrand,
    brandedContent,
    coverMs: Math.max(0, Math.round(Number(first(o, "videoCoverTimestampMs", "video_cover_timestamp_ms", "coverMs")) || 0)),
    isAigc: bool(first(o, "isAigc", "is_aigc", "video_made_with_ai")),
    consent: bool(first(o, "consent", "userConsent")),
  };
}

/** Mode TikTok effectif : réglage `tiktokMode` (inbox par défaut). */
export const tiktokMode = (settings) => (settings?.tiktokMode === "direct" ? "direct" : "inbox");

/**
 * L'éditeur demande la confidentialité, les interactions et la divulgation :
 * publication directe (en direct ou via Postiz). En mode brouillon, tout se
 * choisit dans l'app TikTok.
 */
export const asksPostInfo = (mode) => mode === "direct";

/** En direct sans audit : TikTok force « Moi uniquement ». Via Postiz : l'app de Postiz est auditée. */
export const privateOnly = ({ provider, audited }) => provider === "direct" && !audited;

/**
 * Options du sélecteur de confidentialité : celles de creator_info (en direct),
 * toutes via Postiz ; « Moi uniquement » seul si l'application n'est pas
 * auditée ; « Moi uniquement » grisé si « Contenu de marque » est coché.
 * → [{ value, label, disabled, reason }]
 */
export function privacyChoices({ creator = null, provider = "direct", audited = false, brandedContent = false } = {}) {
  let keys = provider === "postiz" ? PRIVACY_KEYS : creator?.privacyOptions?.length ? creator.privacyOptions : [];
  if (privateOnly({ provider, audited })) keys = keys.length ? keys.filter((k) => k === "SELF_ONLY") : ["SELF_ONLY"];
  return keys.map((value) => {
    const blocked = brandedContent && value === "SELF_ONLY";
    return { value, label: TIKTOK_PRIVACY[value], disabled: blocked, reason: blocked ? TIKTOK_TEXTS.brandedNotPrivate : "" };
  });
}

/** Interrupteurs d'interaction : grisés si le compte les interdit (creator_info). */
export function interactionChoices(creator) {
  return [
    { key: "allowComment", label: "Autoriser les commentaires", disabled: !!creator?.commentDisabled },
    { key: "allowDuet", label: "Autoriser les duos", disabled: !!creator?.duetDisabled },
    { key: "allowStitch", label: "Autoriser les collages (Stitch)", disabled: !!creator?.stitchDisabled },
  ];
}

/**
 * « Contenu de marque » impossible : seul « Moi uniquement » est possible
 * (application non auditée) ou il est déjà choisi. → raison, ou "".
 */
export function brandedBlockedReason(opts, ctx = {}) {
  if (privateOnly(ctx)) return "Indisponible tant que l'application TikTok n'est pas auditée : un contenu de marque ne peut pas être privé.";
  if (opts?.privacyLevel === "SELF_ONLY") return `${TIKTOK_TEXTS.brandedNotPrivate} Choisissez une autre visibilité pour le cocher.`;
  return "";
}

/** Étiquette annoncée par TikTok selon la divulgation (null : aucune). */
export function disclosureLabel(opts) {
  if (!opts?.disclose) return null;
  if (opts.brandedContent) return TIKTOK_TEXTS.labelPaid;
  if (opts.yourBrand) return TIKTOK_TEXTS.labelPromotional;
  return null;
}

/** Déclaration avant le bouton : « music » (aucune divulgation ou « Votre marque » seule) ou « branded » (contenu de marque). */
export const declarationKind = (opts) => (opts?.disclose && opts.brandedContent ? "branded" : "music");

/**
 * Choix après une modification : décocher la divulgation efface les deux
 * cases ; les interactions interdites par le compte sont décochées.
 */
export function sanitizeTiktok(opts, creator = null) {
  const o = { ...EMPTY_TIKTOK, ...(opts || {}) };
  if (!o.disclose) {
    o.yourBrand = false;
    o.brandedContent = false;
  }
  if (creator?.commentDisabled) o.allowComment = false;
  if (creator?.duetDisabled) o.allowDuet = false;
  if (creator?.stitchDisabled) o.allowStitch = false;
  return o;
}

/**
 * Erreurs bloquantes d'une cible TikTok publiée automatiquement.
 * @param {object} opts  choix TikTok de l'éditeur
 * @param {object} ctx
 * @param {"direct"|"postiz"} ctx.provider
 * @param {"inbox"|"direct"} ctx.mode
 * @param {boolean} ctx.audited
 * @param {object|null} ctx.creator  infos du créateur (en direct)
 * @param {string} ctx.creatorError  lecture de creator_info en échec (en direct)
 * @param {boolean} ctx.hasVideo  le post contient une vidéo
 * @param {number|null} ctx.durationSec  durée de la vidéo
 * @param {boolean} ctx.hasImages
 */
export function tiktokErrors(opts, ctx = {}) {
  const o = opts || EMPTY_TIKTOK;
  const { provider = "direct", mode = "inbox", creator = null, creatorError = "", hasVideo = false, durationSec = null, hasImages = false } = ctx;
  const e = [];
  if (!hasVideo) e.push(hasImages ? "TikTok (automatique) publie une vidéo, pas des images : remplacez les images par une vidéo (« Créer une vidéo »)." : "TikTok : ajoutez une vidéo (« Créer une vidéo »).");
  if (provider === "direct") {
    if (creatorError) e.push(`TikTok : ${creatorError}`);
    else if (creator && !creator.canPost) e.push("TikTok n'accepte pas de nouvelle publication de ce compte pour le moment : réessayez plus tard.");
    if (creator?.maxDurationSec && durationSec && durationSec > creator.maxDurationSec) {
      e.push(`TikTok : vidéo trop longue pour ce compte (${Math.round(durationSec)} s, ${creator.maxDurationSec} s au plus).`);
    }
  }
  if (asksPostInfo(mode)) {
    if (!o.privacyLevel) e.push("TikTok : choisissez qui peut voir la vidéo.");
    else if (privateOnly(ctx) && o.privacyLevel !== "SELF_ONLY") e.push("TikTok : application non auditée, seule la visibilité « Moi uniquement » est possible.");
    if (o.disclose && !o.yourBrand && !o.brandedContent) e.push(`TikTok : ${TIKTOK_TEXTS.needDisclosure}`);
    if (o.disclose && o.brandedContent && o.privacyLevel === "SELF_ONLY") e.push(`TikTok : ${TIKTOK_TEXTS.brandedNotPrivate}`);
  }
  if (!o.consent) e.push("TikTok : cochez l'accord d'envoi de la vidéo vers le compte TikTok.");
  return e;
}

/**
 * Avertissements non bloquants (l'API tranche) : vidéo absente de la liste
 * des vidéos créées ici, application non auditée, compte à surveiller.
 * `moduleVideo` : la vidéo du post figure parmi les rendus du module (null : inconnu).
 */
export function tiktokWarnings({ provider = "direct", mode = "inbox", audited = false, hasVideo = false, moduleVideo = null } = {}) {
  const w = [];
  if (hasVideo && provider === "direct" && moduleVideo === false) {
    w.push("Cette vidéo ne figure pas parmi les vidéos créées ici : TikTok n'accepte que les vidéos générées par « Créer une vidéo ».");
  }
  if (provider === "direct" && mode === "direct" && !audited) {
    w.push("Application TikTok non auditée : la vidéo sera publiée en privé (« Moi uniquement ») et TikTok exige que le compte soit lui-même privé au moment de la publication.");
  }
  return w;
}

/**
 * Réglages TikTok envoyés avec la cible (`targets[].options`), aux noms de la
 * Content Posting API en camelCase (api/src/social/social.core.ts →
 * sanitizeTargetOptions). En mode brouillon, TikTok ignore le reste : tout
 * se choisit dans l'app. L'accord n'est pas envoyé (contrôlé ici, avant l'envoi).
 */
export function tiktokPayload(opts) {
  const o = sanitizeTiktok(opts);
  return {
    privacyLevel: o.privacyLevel || null,
    disableComment: !o.allowComment,
    disableDuet: !o.allowDuet,
    disableStitch: !o.allowStitch,
    brandOrganicToggle: !!(o.disclose && o.yourBrand),
    brandContentToggle: !!(o.disclose && o.brandedContent),
    videoCoverTimestampMs: o.coverMs || 0,
    isAigc: !!o.isAigc,
  };
}

/* ─── Connexion (OAuth) ─────────────────────────────────────────────────── */

/** Messages du retour de TikTok en erreur (?tiktok=error&reason=…). */
export const TIKTOK_OAUTH_ERRORS = {
  state: "La connexion a expiré ou a été lancée depuis une autre session. Relancez « Connecter TikTok » depuis cette page, en restant connecté au dashboard.",
  denied: "Autorisation refusée dans TikTok. Relancez la connexion et acceptez toutes les autorisations demandées.",
  scope: "TikTok n'a pas accordé toutes les autorisations (user.info.basic, video.upload, video.publish) : relancez la connexion et laissez-les toutes activées, et vérifiez qu'elles sont ajoutées à l'application (Scopes).",
  config: "Client key ou Client secret manquant ou incorrect : vérifiez-les dans le portail TikTok (Manage apps → votre app → Credentials), enregistrez-les ci-dessous puis relancez la connexion.",
  exchange: "TikTok n'a pas validé la connexion (échange du code refusé). Vérifiez que l'URI de redirection est collée à l'identique dans Login Kit → Redirect URI, puis réessayez.",
};
export const tiktokOauthErrorText = (reason) => TIKTOK_OAUTH_ERRORS[reason] || "La connexion TikTok a échoué ou a été annulée. Réessayez.";

/** Client key TikTok : lettres et chiffres (16 à 20 en général). */
export const clientKeyError = (v) => (v && !/^[A-Za-z0-9]{8,64}$/.test(String(v).trim()) ? "La Client key ne contient que des lettres et des chiffres, sans espace." : null);
export const clientSecretError = (v) => (v && !/^[\x21-\x7E]{16,128}$/.test(String(v).trim()) ? "Client secret invalide : 32 caractères en général, sans espace." : null);

/** URI de redirection TikTok quand l'API ne la donne pas encore : `<API_PUBLIC_URL>/v1/social/tiktok/callback`. */
export const tiktokRedirectFallback = (apiUrl) => `${String(apiUrl || "").replace(/\/$/, "")}/v1/social/tiktok/callback`;

/** Compte qui reçoit la vidéo : infos du créateur (en direct), sinon compte connecté ou compte Postiz du chemin de publication. */
export function tiktokAccount(route, creator) {
  const i = creator?.info;
  if (i && (i.nickname || i.username)) return { name: i.nickname || i.username, username: i.username, avatar: i.avatar };
  return route?.account || null;
}
