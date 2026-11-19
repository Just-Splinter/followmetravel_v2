import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark, Check as CheckIcon, Copy, Download, ExternalLink, Film, Globe, Heart, Images, MessageCircle, Repeat2, Send, Sparkles, ThumbsUp, Trash2, Upload, X,
} from "lucide-react";
import { Badge, ErrorNote } from "../../components/ops/OpsUI";
import { AdminThumbsSkeleton } from "../../components/skeleton/AdminSkeletons";
import { useTravelDataOptional } from "../../context/TravelDataContext";
import { SITE_URL, packagePath, packageSeo } from "../../marketing/seo";
import { destinationPath, isOmraDestination, isPublicPackage } from "../../marketing/destinations";
import StorageService from "../../services/storage";
import {
  approveSocialPost,
  copyText,
  createSocialPost,
  downloadImage,
  exportTarget,
  getTiktokCreatorInfo,
  isUnavailable,
  markTargetPublished,
  rejectSocialPost,
  socialError,
  submitSocialPost,
  updateSocialPost,
} from "../../services/social";
import {
  FORMATS,
  LINK_TOKEN,
  NETWORK_KEYS,
  SAMPLE_SHORT_URL,
  approvalMessage,
  canMarkPublished,
  externalUrlError,
  captionCounters,
  captionFor,
  enabledNetworks,
  formatCasa,
  mediaWarnings,
  networkOf,
  nextSlots,
  offsetLabel,
  postPayload,
  postToForm,
  splitYoutube,
  utcToCasa,
  validatePost,
  withLink,
} from "../../services/socialFormat";
import { VIDEO_FORMATS, VIDEO_STATUS, formatSeconds, isActiveVideo, isVideoUrl } from "../../services/socialVideo";
import { PROVIDERS, integrationLabel, networkRoute, routeShort } from "../../services/socialProviders";
import { normalizeCreatorInfo, tiktokAccount, tiktokErrors, tiktokMode, tiktokPayload, tiktokWarnings } from "../../services/socialTiktok";
import { applyCompose, isAgentPost } from "../../services/socialAi";
import { Dialog, Field, Help, NetworkDot, PostStatus } from "./SocialShared";
import SocialVideoWizard from "./SocialVideoWizard";
import SocialTiktokPanel, { TiktokConsent } from "./SocialTiktokPanel";
import SocialAiComposer from "./SocialAiComposer";

/** Lien court d'exemple (code de 7 caractères, comme l'API) : le définitif est créé à l'enregistrement. */
const SHORT_PREVIEW = `${SITE_URL}/go/${SAMPLE_SHORT_URL.split("/go/")[1]}`;
/** Stockage public des médias : seules ses images sont acceptées par l'API. */
const MEDIA_BASE = (import.meta.env.VITE_MEDIA_URL || "").replace(/\/$/, "");
const inMediaStore = (url) => !MEDIA_BASE || String(url).startsWith(`${MEDIA_BASE}/`);
const HANDLE = "followmetravel";
const NETWORK_HOST_HINT = { facebook: "facebook.com", instagram: "instagram.com", tiktok: "tiktok.com", youtube: "youtube.com", linkedin: "linkedin.com", x: "x.com" };
const BRAND = "Follow Me Travel";

const STATIC_PAGES = [
  { url: `${SITE_URL}/`, label: "Accueil" },
  { url: `${SITE_URL}/omra`, label: "Omra" },
  { url: `${SITE_URL}/search`, label: "Recherche de voyages" },
  { url: `${SITE_URL}/contact`, label: "Contact" },
];

const isUrl = (v) => typeof v === "string" && /^https?:\/\//.test(v);

/**
 * Pages du site proposées comme lien (fixes, destinations, fiches voyage
 * publiées) ; images du catalogue (stockage public) et images de chaque page
 * (`byLink` : URL de la page → images), pour l'éditeur et l'assistant vidéo.
 */
function useLinkOptions() {
  const ctx = useTravelDataOptional();
  return useMemo(() => {
    const packages = (ctx?.packages || []).filter((p) => isPublicPackage(p));
    const dests = (ctx?.destinations || []).filter((d) => d?.name && d.status !== "draft" && !isOmraDestination(d));
    const byLink = {};
    for (const p of packages) byLink[`${SITE_URL}${packagePath(p.$id, p.title)}`] = packageSeo(p).images.filter(inMediaStore);
    for (const d of dests) {
      const own = [d.image, d.emoji].filter(isUrl).filter(inMediaStore);
      const fromPackages = packages
        .filter((p) => String(p.country || "").toLowerCase() === String(d.name).toLowerCase())
        .flatMap((p) => byLink[`${SITE_URL}${packagePath(p.$id, p.title)}`] || []);
      byLink[`${SITE_URL}${destinationPath(d.name)}`] = [...new Set([...own, ...fromPackages])].slice(0, 10);
    }
    const destImages = dests.flatMap((d) => [d.image, d.emoji].filter(isUrl).map((url) => ({ url, label: d.name })));
    return {
      byLink,
      groups: [
        { label: "Pages", items: STATIC_PAGES },
        { label: "Destinations", items: dests.map((d) => ({ url: `${SITE_URL}${destinationPath(d.name)}`, label: d.name })).sort((a, b) => a.label.localeCompare(b.label, "fr")) },
        { label: "Fiches voyage", items: packages.map((p) => ({ url: `${SITE_URL}${packagePath(p.$id, p.title)}`, label: p.title || p.$id })).sort((a, b) => a.label.localeCompare(b.label, "fr")) },
      ].filter((g) => g.items.length),
      images: [...packages.flatMap((p) => packageSeo(p).images.map((url) => ({ url, label: p.title || "" }))), ...destImages]
        .filter((x, i, all) => inMediaStore(x.url) && all.findIndex((y) => y.url === x.url) === i),
      loading: !!ctx && !ctx.ready,
    };
  }, [ctx]);
}

/* ─── Aperçus par réseau ────────────────────────────────────────────────── */

/** Vidéo de l'aperçu (muette, première image affichée). */
const PreviewVideo = ({ src }) => <video src={src} muted playsInline preload="metadata" aria-label="Vidéo du post" />;

function PreviewImage({ media, format, dark }) {
  const ratio = FORMATS[format]?.ratio || 1;
  const video = media[0] && isVideoUrl(media[0]);
  return (
    <div className={`soc-pv-img ${dark ? "dark" : ""}`} style={{ aspectRatio: String(ratio) }}>
      {video ? <PreviewVideo src={media[0]} /> : media[0] ? <img src={media[0]} alt="" /> : <span>Aucune image</span>}
      {video ? <em><Film size={11} aria-hidden="true" /> Vidéo</em> : media.length > 1 && <em>1/{media.length}</em>}
    </div>
  );
}

const Avatar = () => <span className="soc-pv-avatar" aria-hidden="true">F</span>;

function NetworkPreview({ network, caption, media, format, linkUrl, account, route }) {
  const host = linkUrl ? linkUrl.replace(/^https?:\/\//, "").split("/")[0] : "";
  if (network === "instagram") {
    return (
      <div className="soc-pv soc-pv-ig">
        <div className="soc-pv-head"><Avatar /><b>{HANDLE}</b></div>
        <PreviewImage media={media} format={format === "landscape" ? "square" : format} />
        <div className="soc-pv-icons" aria-hidden="true"><Heart size={18} /><MessageCircle size={18} /><Send size={18} /><Bookmark size={18} className="end" /></div>
        <p className="soc-pv-text clamp"><b>{HANDLE}</b> {caption || <span className="ops-muted">Légende…</span>}</p>
      </div>
    );
  }
  if (network === "facebook" || network === "linkedin") {
    return (
      <div className={`soc-pv soc-pv-fb ${network}`}>
        <div className="soc-pv-head">
          <Avatar />
          <span className="soc-pv-who">
            <b>{BRAND}</b>
            <span>{network === "linkedin" ? "Agence de voyages · Maintenant" : <>Maintenant · <Globe size={11} aria-hidden="true" /></>}</span>
          </span>
        </div>
        <p className="soc-pv-text clamp5">{caption || <span className="ops-muted">Légende…</span>}</p>
        {media.length ? (
          <PreviewImage media={media} format={format} />
        ) : linkUrl ? (
          <div className="soc-pv-link"><span>{host.toUpperCase()}</span><b>{BRAND}</b></div>
        ) : null}
        <div className="soc-pv-icons fb" aria-hidden="true"><ThumbsUp size={15} /> J'aime <MessageCircle size={15} /> Commenter <Repeat2 size={15} /> Partager</div>
      </div>
    );
  }
  if (network === "x") {
    return (
      <div className="soc-pv soc-pv-x">
        <Avatar />
        <div className="soc-pv-x-body">
          <span className="soc-pv-who"><b>{BRAND}</b> <span>@{HANDLE} · maintenant</span></span>
          <p className="soc-pv-text">{caption || <span className="ops-muted">Texte…</span>}</p>
          {media.length > 0 && <PreviewImage media={media} format={format} />}
        </div>
      </div>
    );
  }
  // TikTok / YouTube : vidéo verticale ou paysage, texte en surimpression.
  const yt = network === "youtube" ? splitYoutube(caption) : null;
  return (
    <div className={`soc-pv soc-pv-video ${network}`}>
      <div className="soc-pv-video-frame" style={{ aspectRatio: String(FORMATS[format]?.ratio || 9 / 16) }}>
        {media[0] ? isVideoUrl(media[0]) ? <PreviewVideo src={media[0]} /> : <img src={media[0]} alt="" /> : null}
        <div className="soc-pv-video-text">
          <b>@{(network === "tiktok" && account?.username) || HANDLE}</b>
          {yt ? <><strong>{yt.title || "Titre…"}</strong><span className="clamp">{yt.description}</span></> : <span className="clamp">{caption || "Légende…"}</span>}
        </div>
      </div>
      <p className="soc-hint">
        {network === "youtube"
          ? `YouTube : 1re ligne = titre, la suite = description. ${route?.mode === "auto" ? "Publication automatique via Postiz" : "Publication manuelle"} d'une vidéo (Shorts ou classique).`
          : route?.mode === "auto"
            ? route.inbox
              ? `TikTok : la vidéo est envoyée en brouillon ${route.provider === "postiz" ? "via Postiz " : ""}dans l'app TikTok du compte ${account?.name || account?.username ? `« ${account.name || account.username} »` : "connecté"} ; la légende se colle dans l'app.`
              : `TikTok : la vidéo et cette légende sont publiées ${route.provider === "postiz" ? "via Postiz" : "en direct"} sur le compte ${account?.name || account?.username ? `« ${account.name || account.username} »` : "TikTok connecté"}.`
            : "TikTok : publication manuelle depuis l'application (vidéo ou carrousel photo)."}
      </p>
    </div>
  );
}

/* ─── Outils du mode manuel ─────────────────────────────────────────────── */

function ManualTools({ post, form, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [marking, setMarking] = useState(null);
  const [url, setUrl] = useState("");
  // Cibles manuelles, et cibles automatiques en échec (publication à la main possible).
  const targets = post.targets.filter((t) => t.mode === "manual" || t.status === "failed" || t.status === "sent_to_inbox");
  if (!targets.length) return null;

  const exportOf = async (t) => {
    if (t.id) {
      try {
        const res = await exportTarget(t.id);
        if (res) return { caption: res.caption ?? "", mediaUrls: res.mediaUrls || post.media, link: res.link || t.shortUrl };
      } catch {
        /* repli sur les données locales */
      }
    }
    return { caption: withLink(captionFor(form, t.network), t.network, t.shortUrl), mediaUrls: post.media, link: t.shortUrl };
  };

  const copy = async (t) => {
    setBusy(`${t.network}:copy`);
    const ex = await exportOf(t);
    const ok = await copyText(ex.caption);
    setMsg({ tone: ok ? "ok" : "danger", text: ok ? `Légende ${networkOf(t.network).label} copiée (avec le lien court).` : "Copie impossible : sélectionnez le texte de l'aperçu." });
    setBusy(null);
  };
  const download = async (t) => {
    setBusy(`${t.network}:dl`);
    const ex = await exportOf(t);
    const urls = ex.mediaUrls || [];
    let opened = false;
    for (let i = 0; i < urls.length; i++) {
      const r = await downloadImage(urls[i], `${(post.title || "visuel").replace(/[^\w-]+/g, "-").toLowerCase()}-${t.network}-${i + 1}`);
      if (r === "opened") opened = true;
    }
    const video = urls.some((u) => isVideoUrl(u));
    setMsg({
      tone: "ok",
      text: !urls.length
        ? "Ce post n'a pas d'image."
        : opened
          ? `${video ? "Vidéo ouverte" : "Image(s) ouverte(s)"} dans un nouvel onglet : clic droit → Enregistrer ${video ? "la vidéo sous" : "l'image"}.`
          : video
            ? "Vidéo MP4 téléchargée."
            : `${urls.length} image(s) téléchargée(s).`,
    });
    setBusy(null);
  };
  const confirmMark = async () => {
    setBusy("mark");
    try {
      await markTargetPublished(marking.id, url.trim());
      setMarking(null);
      onChanged(`${networkOf(marking.network).label} : post marqué comme publié.`);
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e) });
      setMarking(null);
    } finally {
      setBusy(null);
    }
  };
  const urlError = marking && url.trim() ? externalUrlError(url, marking.network) : null;
  const validUrl = !!marking && !externalUrlError(url, marking.network);

  return (
    <section className="soc-section" aria-labelledby="soc-manual-title">
      <div className="soc-section-head">
        <h3 id="soc-manual-title">Publication manuelle</h3>
        <Help label="Aide : publication manuelle">
          Pour les réseaux sans connexion automatique (ou tant que Facebook / Instagram ne sont pas connectés) : une fois le post validé, téléchargez
          le visuel, copiez la légende (le lien court est déjà dedans), publiez depuis l'application du réseau, puis collez ici l'adresse du post
          publié (bouton « Partager » → « Copier le lien »). Les clics sur le lien court sont comptés dans l'onglet Mesure.
        </Help>
      </div>
      {msg && <p className={`soc-inline-msg ${msg.tone}`} role="status">{msg.text}</p>}
      <ul className="soc-manual">
        {targets.map((t) => (
          <li key={t.id || t.network}>
            <NetworkDot network={t.network} withLabel />
            <PostStatus status={t.status} />
            {t.externalUrl && <a className="soc-ext" href={t.externalUrl} target="_blank" rel="noreferrer">Voir le post <ExternalLink size={12} aria-hidden="true" /></a>}
            {t.notice && <span className="soc-hint soc-manual-notice">{t.notice}</span>}
            <span className="soc-manual-btns">
              <button type="button" className="res-btn small" onClick={() => download(t)} disabled={!!busy}><Download size={14} /> {busy === `${t.network}:dl` ? "…" : post.media.some((u) => isVideoUrl(u)) ? "Télécharger la vidéo" : "Télécharger le visuel"}</button>
              <button type="button" className="res-btn small" onClick={() => copy(t)} disabled={!!busy}><Copy size={14} /> {busy === `${t.network}:copy` ? "…" : "Copier la légende"}</button>
              {canMarkPublished(post, t) && (
                <button type="button" className="res-btn small primary" onClick={() => { setUrl(""); setMarking(t); }} disabled={!!busy}><CheckIcon size={14} /> Marquer comme publié</button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {["draft", "pending"].includes(post.status) && (
        <p className="soc-hint">« Marquer comme publié » apparaît une fois le post validé par un administrateur.</p>
      )}
      {marking && (
        <Dialog
          title={`Marquer comme publié sur ${networkOf(marking.network).label}`}
          busy={busy === "mark"}
          onClose={() => setMarking(null)}
          footer={
            <>
              <button type="button" className="res-btn" onClick={() => setMarking(null)} disabled={busy === "mark"}>Annuler</button>
              <button type="button" className="res-btn primary" onClick={confirmMark} disabled={busy === "mark" || !validUrl}>{busy === "mark" ? "Enregistrement…" : "Marquer comme publié"}</button>
            </>
          }
        >
          <label className="soc-field-label" htmlFor="soc-mark-url">Adresse du post publié</label>
          <input id="soc-mark-url" className="soc-input" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={`https://www.${NETWORK_HOST_HINT[marking.network] || "…"}/…`} autoFocus />
          {urlError && <p className="soc-inline-msg danger">{urlError}</p>}
          <p className="soc-hint">
            Sur le post publié : « Partager » (ou « … ») → « Copier le lien », puis collez-le ici. Adresse en https sur le domaine du réseau. Elle sert à
            retrouver le post et à relier ses statistiques.
          </p>
        </Dialog>
      )}
    </section>
  );
}

/* ─── Éditeur ───────────────────────────────────────────────────────────── */

function initialForm(post, duplicate, settings, preset) {
  const f = postToForm(post, { duplicate });
  if (!post) {
    const on = enabledNetworks(settings);
    const meta = on.filter((n) => n === "facebook" || n === "instagram");
    f.networks = meta.length ? meta : on.slice(0, 1);
  }
  // Nouveau post à partir d'une vidéo de la liste « Vidéos ».
  if (preset) {
    if (preset.title && !f.title) f.title = preset.title;
    if (preset.media?.length) f.media = [...preset.media];
    if (preset.format) for (const n of f.networks) if (networkOf(n).formats.includes(preset.format)) f.formats[n] = preset.format;
  }
  return f;
}

/** Bloc « Vidéo » : bouton « Créer une vidéo » et rendus déjà faits pour ce post. */
function VideoBlock({ form, data, editable, ro, unavailable, onCreate, onUse }) {
  const videosOff = unavailable || data.videosAvailable === false;
  const mine = (data.videos || []).filter((v) => form.id && v.postId === form.id).slice(0, 4);
  const current = form.media.find((u) => isVideoUrl(u));
  if (!editable && !mine.length) return null;
  return (
    <Field
      label="Vidéo"
      help={
        <>
          Le serveur génère un diaporama vidéo (10 à 45 s) à partir de 2 à 10 photos : titre, photos avec léger zoom et fondus, prix, dates, puis le
          logo et le lien du site. <b>Formats</b> : vertical 9:16 pour Instagram (Reels), TikTok et YouTube Shorts ; carré ou paysage pour Facebook et
          LinkedIn. <b>Durée</b> : 15 à 30 s conseillées pour les Reels et TikTok. Un post contient soit une vidéo, soit des images.
        </>
      }
    >
      {videosOff ? (
        <p className="soc-inline-msg warn">Disponible après la mise à jour de l'API : la création de vidéos sera proposée ici.</p>
      ) : (
        <>
          {editable && (
            <div className="soc-row">
              <button type="button" className="res-btn small" onClick={onCreate} disabled={ro}><Film size={14} /> {current ? "Créer une autre vidéo" : "Créer une vidéo"}</button>
              <span className="soc-hint">À partir des photos du post ou du catalogue, avec les textes de la page liée.</span>
            </div>
          )}
          {mine.length > 0 && (
            <ul className="soc-vlist compact" aria-label="Vidéos de ce post">
              {mine.map((v) => (
                <li key={v.id}>
                  {v.thumbnailUrl ? <img src={v.thumbnailUrl} alt="" className="soc-vlist-thumb" /> : <span className="soc-vlist-thumb empty"><Film size={16} aria-hidden="true" /></span>}
                  <span className="soc-vlist-text">
                    <b>{VIDEO_FORMATS[v.format]?.label || "Vidéo"}{v.duration ? ` · ${formatSeconds(v.duration)}` : ""}</b>
                    <Badge cls={VIDEO_STATUS[v.status]?.cls || "muted"}>
                      {isActiveVideo(v) ? `${VIDEO_STATUS[v.status].label}${v.progress ? ` · ${v.progress} %` : ""}` : VIDEO_STATUS[v.status]?.label || v.status}
                    </Badge>
                  </span>
                  {editable && v.status === "done" && v.videoUrl && (
                    <button type="button" className="res-btn small" onClick={() => onUse(v)} disabled={ro || form.media.includes(v.videoUrl)}>
                      {form.media.includes(v.videoUrl) ? "Dans le post" : "Utiliser"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Field>
  );
}

export default function SocialPostEditor({ post, duplicate, preset, openVideo, openAi, onAiUsed, data, isAdmin, onClose, onSaved }) {
  const settings = data.settings;
  const accounts = useMemo(() => data.accounts || [], [data.accounts]);
  const [form, setForm] = useState(() => initialForm(post, duplicate, settings, preset));
  const [active, setActive] = useState(() => form.networks[0] || "facebook");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [picker, setPicker] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [types, setTypes] = useState({}); // type MIME des images envoyées depuis ce navigateur (url → type)
  const [wizard, setWizard] = useState(() => !!openVideo && data.available !== false && data.videosAvailable !== false);
  const [wizardPrefill, setWizardPrefill] = useState(null); // textes et photos de la vidéo proposés par l'IA
  const [ai, setAi] = useState(() => !!openAi && (!post || !!duplicate || ["draft", "pending"].includes(post.status)));
  const [creator, setCreator] = useState({ status: "idle", info: null, error: "" });
  const [creatorKey, setCreatorKey] = useState(0);
  const [measured, setMeasured] = useState({}); // durée mesurée des vidéos (url → secondes)
  const fileRef = useRef(null);
  const links = useLinkOptions();
  const unavailable = data.available === false;

  const isNew = !post || duplicate;
  const editable = isNew || ["draft", "pending"].includes(post.status);
  const ro = !editable || !!busy;
  const enabled = enabledNetworks(settings);
  // Réseaux activés dans le Plan (l'API refuse les autres), plus ceux déjà présents sur le post.
  const offered = NETWORK_KEYS.filter((n) => enabled.includes(n) || form.networks.includes(n));
  const networks = form.networks;
  const shown = networks.includes(active) ? active : networks[0];
  const routeOf = (n) => networkRoute(n, { accounts, settings, integrations: data.integrations });
  // TikTok publié automatiquement (en direct ou via Postiz) : exigences d'interface de TikTok.
  const ttTarget = post?.targets.find((t) => t.network === "tiktok") || null;
  const ttRoute = routeOf("tiktok");
  const ttAuto = networks.includes("tiktok") && (editable ? ttRoute.mode === "auto" : ttTarget?.mode === "auto");
  const ttDirect = ttAuto && ttRoute.provider === "direct";
  const ttMode = tiktokMode(settings);
  const ttAudited = !!settings?.tiktokAudited;

  // Infos du créateur TikTok relues à chaque ouverture (règle de TikTok) : compte, visibilités permises, interactions, durée max.
  useEffect(() => {
    if (!ttDirect || !editable || !settings?.tiktokSupported) return undefined;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- état de chargement de la lecture lancée ici
    setCreator((c) => ({ ...c, status: "loading", error: "" }));
    getTiktokCreatorInfo()
      .then((raw) => alive && setCreator({ status: "ready", info: normalizeCreatorInfo(raw), error: "" }))
      .catch((e) => alive && setCreator({ status: "error", info: null, error: isUnavailable(e) ? "infos du compte disponibles après la mise à jour de l'API." : socialError(e, "lecture du compte TikTok impossible : réessayez.") }));
    return () => {
      alive = false;
    };
  }, [ttDirect, editable, settings?.tiktokSupported, creatorKey]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && !rejecting && !wizard && !ai && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, rejecting, wizard, ai, onClose]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setTiktok = (o) => setForm((f) => ({ ...f, tiktok: o }));
  const toggleNetwork = (n) =>
    setForm((f) => ({ ...f, networks: f.networks.includes(n) ? f.networks.filter((x) => x !== n) : [...f.networks, n].sort((a, b) => offered.indexOf(a) - offered.indexOf(b)) }));
  const setCaption = (n, v) => setForm((f) => ({ ...f, captions: { ...f.captions, [n]: v } }));
  const resetCaption = (n) => setForm((f) => {
    const captions = { ...f.captions };
    delete captions[n];
    return { ...f, captions };
  });
  const toggleMedia = (url) => setForm((f) => ({ ...f, media: f.media.includes(url) ? f.media.filter((u) => u !== url) : [...f.media.filter((u) => !isVideoUrl(u)), url].slice(0, 10) }));
  const videoUrl = form.media.find((u) => isVideoUrl(u, types));
  /** « Utiliser dans le post » : la vidéo remplace les images ; format des réseaux aligné sur celui de la vidéo. */
  const applyVideo = (v) => {
    const hadImages = form.media.some((u) => !isVideoUrl(u, types));
    setForm((f) => {
      const formats = { ...f.formats };
      if (v.format) for (const n of f.networks) if (networkOf(n).formats.includes(v.format)) formats[n] = v.format;
      return { ...f, media: [v.videoUrl], formats };
    });
    setTypes((t) => ({ ...t, [v.videoUrl]: "video/mp4" }));
    setWizard(false);
    setPicker(false);
    setNotice(`Vidéo ajoutée au post${hadImages ? " à la place des images" : ""}. Enregistrez le post pour la garder.`);
  };

  /** « Utiliser » du panneau IA : titre, lien, médias, légendes par réseau et créneau reportés dans le post. */
  const applyAi = (result, { edits, media, useSlot, openVideo: video }) => {
    setForm((f) => applyCompose(f, result, { edits, media, useSlot }));
    if (result.networks[0]) setActive(result.networks[0]);
    setAi(false);
    setPicker(false);
    setError(null);
    setNotice("Proposition de l'IA reportée dans le post : relisez les légendes et les chiffres, puis enregistrez le brouillon.");
    if (video && !unavailable && data.videosAvailable !== false) {
      setWizardPrefill(result.video.prefill || null);
      setWizard(true);
    }
  };

  const upload = async (files) => {
    const list = [...(files || [])].slice(0, 10 - form.media.length);
    if (!list.length) return;
    setBusy("upload");
    setError(null);
    try {
      for (const file of list) {
        const res = await StorageService.upload(file);
        const url = res?.url || StorageService.getView(res.$id);
        setTypes((prev) => ({ ...prev, [url]: file.type || "" }));
        setForm((f) => ({ ...f, media: [...f.media, url].slice(0, 10) }));
      }
    } catch (e) {
      setError(new Error(socialError(e, "Envoi de l'image impossible.")));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  // Prochains créneaux libres des plans des réseaux choisis (posts déjà programmés exclus).
  const slots = useMemo(() => {
    const plans = networks.map((n) => settings?.plans?.[n]).filter((p) => p?.enabled);
    const taken = (data.posts || []).filter((p) => p.id !== form.id && ["scheduled", "approved", "pending"].includes(p.status)).map((p) => p.scheduledAt);
    return nextSlots(plans, { count: 4, taken });
  }, [networks, settings, data.posts, form.id]);

  const linkPreview = form.linkUrl ? SHORT_PREVIEW : "";
  const finalCaption = (n) => withLink(captionFor(form, n), n, post?.targets.find((t) => t.network === n)?.shortUrl || linkPreview);
  const warnings = mediaWarnings(form.media, networks, types);
  if (form.media.some((u) => !inMediaStore(u))) warnings.push("Une image ne vient pas du stockage du site : l'API la refusera. Envoyez-la ici ou choisissez-la dans le catalogue.");
  const knownLink = links.groups.some((g) => g.items.some((i) => i.url === form.linkUrl));
  const moduleVideo = videoUrl ? (data.videos || []).find((v) => v.videoUrl === videoUrl) || null : null;
  const durationSec = moduleVideo?.duration || (videoUrl ? measured[videoUrl] : null) || null;
  const ttCtx = {
    provider: ttRoute.provider,
    mode: ttMode,
    audited: ttAudited,
    creator: ttDirect ? creator.info : null,
    creatorError: ttDirect && creator.status === "error" ? creator.error : "",
    hasVideo: !!videoUrl,
    hasImages: form.media.some((u) => !isVideoUrl(u, types)),
    durationSec,
    moduleVideo: !videoUrl || !Array.isArray(data.videos) ? null : !!moduleVideo,
  };
  const ttWarnings = ttAuto ? tiktokWarnings(ttCtx) : [];
  const ttAccount = tiktokAccount(ttRoute, ttDirect ? creator : null);

  const save = async (submit) => {
    const errs = validatePost(form, { submit });
    if (submit && ttAuto) errs.push(...tiktokErrors(form.tiktok, ttCtx));
    if (errs.length) {
      setError(new Error(errs.join(" ")));
      return;
    }
    setBusy(submit ? "submit" : "save");
    setError(null);
    try {
      const payload = postPayload(form);
      const saved = form.id ? await updateSocialPost(form.id, payload) : await createSocialPost(payload);
      const id = saved?.id || saved?.$id || form.id;
      if (submit && id) await submitSocialPost(id);
      onSaved();
    } catch (e) {
      setError(new Error(socialError(e, "Enregistrement impossible.")));
      setBusy(null);
    }
  };
  const approve = async () => {
    // TikTok : l'administrateur qui valide déclenche l'envoi, il donne aussi l'accord ; les choix modifiés sont enregistrés d'abord.
    if (ttAuto && post.status === "pending") {
      const errs = tiktokErrors(form.tiktok, ttCtx);
      if (errs.length) {
        setError(new Error(errs.join(" ")));
        return;
      }
    }
    setBusy("approve");
    setError(null);
    try {
      if (ttAuto && post.status === "pending" && JSON.stringify(tiktokPayload(form.tiktok)) !== JSON.stringify(tiktokPayload(ttTarget?.tiktok))) {
        await updateSocialPost(post.id, postPayload(form));
      }
      const res = await approveSocialPost(post.id);
      onSaved(approvalMessage(res || post));
    } catch (e) {
      setError(new Error(socialError(e)));
      setBusy(null);
    }
  };
  const reject = async () => {
    setBusy("reject");
    try {
      await rejectSocialPost(post.id, reason.trim());
      onSaved();
    } catch (e) {
      setError(new Error(socialError(e)));
      setBusy(null);
      setRejecting(false);
    }
  };

  const counters = shown ? captionCounters(finalCaption(shown), shown) : [];
  const customized = shown && form.captions[shown] !== undefined;
  const fmt = (shown && form.formats[shown]) || (shown ? networkOf(shown).formats[0] : "square");

  return (
    <div className="soc-sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <aside className="soc-sheet" role="dialog" aria-modal="true" aria-labelledby="soc-editor-title">
        <header className="soc-sheet-head">
          <div style={{ minWidth: 0 }}>
            <h2 id="soc-editor-title">{isNew ? (duplicate ? "Dupliquer le post" : "Nouveau post") : post.title || "Post"}</h2>            <p className="soc-sheet-sub">
              {isNew ? "Brouillon : rien n'est publié avant la validation d'un administrateur." : (
                <>
                  <PostStatus status={post.status} />
                  {post.createdBy && <span>par {post.createdBy}</span>}
                  {post.approvedBy && <span>· validé par {post.approvedBy}</span>}
                </>
              )}
            </p>
          </div>
          <button type="button" className="ops-icon-btn" onClick={onClose} aria-label="Fermer" disabled={!!busy && busy !== "upload"}><X size={16} /></button>
        </header>

        <div className="soc-sheet-body">
          {unavailable && <p className="soc-inline-msg warn">Disponible après la mise à jour de l'API : vous pouvez préparer le post, mais il ne peut pas encore être enregistré.</p>}
          {post?.rejectReason && post.status === "draft" && <p className="soc-inline-msg warn"><b>Refusé :</b> {post.rejectReason}</p>}
          {!editable && <p className="soc-inline-msg info">Post {post.status === "published" ? "publié" : "validé"} : il n'est plus modifiable. Dupliquez-le pour en faire une nouvelle version.</p>}
          {notice && <p className="soc-inline-msg ok" role="status">{notice}</p>}
          <ErrorNote error={error} />

          {post && !duplicate && isAgentPost(post) && (
            <p className="soc-inline-msg info soc-ai-why">
              <Sparkles size={13} aria-hidden="true" />
              <span><b>Proposé par l'IA</b>{post.rationale ? ` : ${post.rationale}` : " (Agent Réseaux)"}. Vérifiez les légendes, les chiffres et les images avant de soumettre.</span>
            </p>
          )}
          {editable && (
            <div className="soc-ai-bar">
              <button type="button" className="res-btn small soc-ai-btn" onClick={() => setAi(true)} disabled={ro}>
                <Sparkles size={14} aria-hidden="true" /> Créer avec l'IA
              </button>
              <span className="soc-hint">
                {data.aiAvailable === false
                  ? "Disponible après la mise à jour de l'API."
                  : "Choisissez un voyage, une destination ou l'Omra : légendes par réseau, hashtags et photos proposés à partir du catalogue réel."}
              </span>
            </div>
          )}

          <Field label="Titre interne" htmlFor="soc-title" help="Visible seulement par l'équipe, dans la liste et le calendrier. Il n'est jamais publié." hint="Ex. : Bali — départ du 12 décembre">
            <input id="soc-title" className="soc-input" value={form.title} onChange={(e) => set("title", e.target.value)} disabled={ro} maxLength={160} />
          </Field>

          <Field
            label="Réseaux"
            help={
              <>
                <b>Auto</b> : publié tout seul à l'heure prévue par l'application de l'agence (Facebook, Instagram, TikTok, une fois le compte connecté
                dans Connexions). <b>Postiz</b> : publié tout seul via Postiz, avec le compte choisi dans Connexions. <b>Manuel</b> : vous publiez vous-même
                depuis l'application du réseau, avec le visuel et la légende préparés ici. Seuls les réseaux activés dans l'onglet Plan sont proposés.
              </>
            }
          >
            {!offered.length && (
              <p className="soc-inline-msg warn">Aucun réseau n'est activé : un administrateur doit d'abord en activer dans l'onglet Plan.</p>
            )}
            <div className="soc-net-pick" role="group" aria-label="Réseaux du post">
              {offered.map((n) => {
                const on = networks.includes(n);
                const r = routeOf(n);
                const who = r.account ? integrationLabel({ name: r.account.name, profile: r.account.username }) : "";
                const title = r.mode === "manual" ? `${networkOf(n).label} : publication à la main` : `${networkOf(n).label} : ${r.provider === "postiz" ? `via Postiz${who ? ` (compte ${who})` : ""}` : `en direct${who ? ` (${who})` : ""}`}`;
                return (
                  <button key={n} type="button" className="soc-net-toggle" aria-pressed={on} onClick={() => toggleNetwork(n)} disabled={ro} title={title}>
                    <NetworkDot network={n} withLabel />
                    <span className={`soc-mode ${r.mode}`}>{routeShort(r)}</span>
                  </button>
                );
              })}
            </div>
          </Field>

          {videoUrl ? (
            <Field
              label="Vidéo du post"
              help="La vidéo est publiée en Reel sur Instagram, comme vidéo de la Page sur Facebook et sur TikTok (une fois le compte connecté) ; pour les réseaux en mode manuel, téléchargez le MP4 et publiez-le depuis l'application. Un post contient soit une vidéo, soit des images."
              hint={editable ? "Retirez la vidéo pour revenir à des images." : undefined}
            >
              <div className="soc-post-video">
                <video
                  src={videoUrl}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label="Vidéo du post"
                  onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration;
                    if (Number.isFinite(d) && d > 0) setMeasured((m) => (m[videoUrl] === d ? m : { ...m, [videoUrl]: d }));
                  }}
                />
                {editable && (
                  <div className="soc-row">
                    <button type="button" className="res-btn small" onClick={() => toggleMedia(videoUrl)} disabled={ro}><Trash2 size={14} /> Retirer la vidéo</button>
                  </div>
                )}
              </div>
              {warnings.map((w) => <p key={w} className="soc-inline-msg warn">{w}</p>)}
            </Field>
          ) : (
            <Field
              label={`Images (${form.media.length}/10)`}
              help="Instagram ne publie qu'à partir d'une image JPEG accessible publiquement sur Internet : les images envoyées ici sont stockées sur le serveur de médias public du site, et Instagram vient les chercher au moment de la publication. Seules les images de ce stockage sont acceptées (envoyées ici ou choisies dans le catalogue). Plusieurs images = carrousel."
              hint="De 0 à 10 images. Instagram : au moins 1 image, JPEG uniquement. Facebook : JPEG, PNG ou GIF. 1080 px de large conseillés."
            >
              {form.media.length > 0 && (
                <ul className="soc-media">
                  {form.media.map((u, i) => (
                    <li key={u}>
                      <img src={u} alt={`Image ${i + 1}`} />
                      {editable && (
                        <button type="button" className="soc-media-rm" onClick={() => toggleMedia(u)} aria-label={`Retirer l'image ${i + 1}`} disabled={ro}><Trash2 size={13} /></button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {editable && (
                <div className="soc-row">
                  <input ref={fileRef} type="file" accept={networks.includes("instagram") ? "image/jpeg" : "image/jpeg,image/png,image/gif"} multiple hidden onChange={(e) => upload(e.target.files)} />
                  <button type="button" className="res-btn small" onClick={() => fileRef.current?.click()} disabled={ro || form.media.length >= 10}>
                    <Upload size={14} /> {busy === "upload" ? "Envoi…" : "Envoyer des images"}
                  </button>
                  <button type="button" className="res-btn small" onClick={() => setPicker((v) => !v)} aria-expanded={picker} disabled={ro}>
                    <Images size={14} /> Choisir dans le catalogue
                  </button>
                </div>
              )}
              {picker && editable && (
                <div className="soc-picker">
                  {links.loading ? <AdminThumbsSkeleton label="Chargement du catalogue…" count={12} /> : links.images.length ? (
                    <ul>
                      {links.images.slice(0, 60).map((img) => (
                        <li key={img.url}>
                          <button type="button" aria-pressed={form.media.includes(img.url)} onClick={() => toggleMedia(img.url)} title={img.label}>
                            <img src={img.url} alt={img.label} loading="lazy" />
                            {form.media.includes(img.url) && <span className="soc-picker-on"><CheckIcon size={14} /></span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="ops-muted">Aucune image dans les packages publiés.</p>}
                </div>
              )}
              {warnings.map((w) => <p key={w} className="soc-inline-msg warn">{w}</p>)}
            </Field>
          )}

          <VideoBlock form={form} data={data} editable={editable} ro={ro} unavailable={unavailable} onCreate={() => setWizard(true)} onUse={applyVideo} />

          <Field
            label="Lien vers le site"
            htmlFor="soc-link"
            help={`À l'enregistrement, un lien court est créé pour chaque réseau (${SITE_URL.replace(/^https?:\/\//, "")}/go/…). Il mène à cette page du site et permet de compter les clics, puis les visites, demandes de devis et réservations venues du post. Sans page choisie, aucun lien n'est ajouté.`}
          >
            <select id="soc-link" className="soc-input" value={form.linkUrl} onChange={(e) => set("linkUrl", e.target.value)} disabled={ro}>
              <option value="">Aucun lien</option>
              {!knownLink && form.linkUrl && <option value={form.linkUrl}>{form.linkUrl.replace(SITE_URL, "") || "/"}</option>}
              {links.groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.items.map((i) => <option key={i.url} value={i.url}>{i.label}</option>)}
                </optgroup>
              ))}
            </select>
          </Field>

          <Field
            label="Légende commune"
            htmlFor="soc-caption"
            help={`Texte utilisé sur tous les réseaux, sauf ceux que vous personnalisez juste en dessous. Écrivez ${LINK_TOKEN} à l'endroit où placer le lien court ; sinon il est ajouté à la fin. Sur Instagram, les liens ne sont pas cliquables : « Lien dans la bio · <lien court> » est ajouté. Les compteurs incluent le lien.`}
          >
            <textarea id="soc-caption" className="soc-input" rows={5} value={form.caption} onChange={(e) => set("caption", e.target.value)} disabled={ro} dir="auto" placeholder="Ex. : Bali en décembre, 9 jours, vols et hôtels inclus. Places limitées : {lien}" />
          </Field>

          {networks.length > 0 && (
            <section className="soc-section" aria-label="Légende et aperçu par réseau">
              <div className="res-tabs soc-net-tabs" role="tablist" aria-label="Réseau affiché">
                {networks.map((n) => (
                  <button key={n} type="button" role="tab" aria-selected={n === shown} className={`res-tab ${n === shown ? "active" : ""}`} onClick={() => setActive(n)}>
                    {networkOf(n).label}
                    {form.captions[n] !== undefined && <span className="soc-dot" title="Légende personnalisée" aria-label="(personnalisée)" />}
                  </button>
                ))}
              </div>
              {(() => {
                const r = routeOf(shown);
                const t = post?.targets.find((x) => x.network === shown);
                const provider = t && !editable ? t.provider : r.provider;
                const auto = t && !editable ? t.mode === "auto" : r.mode === "auto";
                const who = t && !editable && t.postiz?.name ? t.postiz.name : r.account ? integrationLabel({ name: r.account.name, profile: r.account.username }) : "";
                return (
                  <p className="soc-route-line">
                    {auto
                      ? provider === "postiz"
                        ? <>Publication automatique <b>via Postiz</b>{who ? <> (compte {who})</> : null}.</>
                        : <>Publication automatique <b>en direct</b>{who ? <> sur {who}</> : null}.</>
                      : <>Publication <b>à la main</b> depuis l'application {networkOf(shown).label}{r.issue && editable ? ` — ${r.issue}` : ""}.</>}
                    {" "}<span className="ops-muted">({PROVIDERS[provider]?.hint || ""})</span>
                  </p>
                );
              })()}
              <div className="soc-net-grid">
                <div className="soc-net-edit">
                  <Field
                    label={`Légende ${networkOf(shown).label}`}
                    htmlFor="soc-caption-net"
                    aside={
                      <span className="soc-counters">
                        {counters.map((c) => (
                          <span key={c.label} className={`soc-counter ${c.tone}`} title={`Limite ${networkOf(shown).label} : ${c.limit.toLocaleString("fr-FR")} caractères`}>
                            {c.label ? `${c.label} ` : ""}{c.count.toLocaleString("fr-FR")} / {c.limit.toLocaleString("fr-FR")}
                          </span>
                        ))}
                      </span>
                    }
                    hint={customized ? undefined : "Identique à la légende commune. Modifiez le texte pour l'adapter à ce réseau."}
                  >
                    <textarea
                      id="soc-caption-net"
                      className="soc-input"
                      rows={6}
                      dir="auto"
                      value={captionFor(form, shown)}
                      onChange={(e) => setCaption(shown, e.target.value)}
                      disabled={ro}
                    />
                  </Field>
                  {customized && editable && (
                    <button type="button" className="ops-link soc-reset" onClick={() => resetCaption(shown)} disabled={ro}>Reprendre la légende commune</button>
                  )}
                  <Field
                    label={videoUrl ? "Format de la vidéo" : "Format de l'image"}
                    htmlFor="soc-format"
                    help={videoUrl ? "Format annoncé pour ce réseau ; la vidéo publiée garde le cadrage choisi à sa création (Reels, TikTok, Shorts : vertical 9:16)." : "Recadrage conseillé pour ce réseau. L'aperçu montre le rendu ; l'image publiée n'est pas modifiée."}
                  >
                    <select id="soc-format" className="soc-input" value={fmt} onChange={(e) => setForm((f) => ({ ...f, formats: { ...f.formats, [shown]: e.target.value } }))} disabled={ro}>
                      {networkOf(shown).formats.map((k) => <option key={k} value={k}>{FORMATS[k].label}</option>)}
                    </select>
                  </Field>
                  {shown === "youtube" && routeOf("youtube").provider === "postiz" && (
                    <Field label="Visibilité YouTube" htmlFor="soc-yt-vis" help="Visibilité de la vidéo publiée via Postiz. Le titre est la 1re ligne de la légende (100 caractères au plus).">
                      <select id="soc-yt-vis" className="soc-input" value={form.youtube?.visibility || "public"} onChange={(e) => setForm((f) => ({ ...f, youtube: { ...f.youtube, visibility: e.target.value } }))} disabled={ro}>
                        <option value="public">Publique</option>
                        <option value="unlisted">Non répertoriée</option>
                        <option value="private">Privée</option>
                      </select>
                    </Field>
                  )}
                </div>
                <div className="soc-net-preview">
                  <span className="soc-field-label">Aperçu</span>
                  <NetworkPreview
                    network={shown}
                    caption={finalCaption(shown)}
                    media={form.media}
                    format={fmt}
                    linkUrl={form.linkUrl}
                    account={shown === "tiktok" ? ttAccount : null}
                    route={shown === "tiktok" && ttAuto ? { mode: "auto", provider: ttRoute.provider, inbox: ttMode === "inbox" } : routeOf(shown)}
                  />
                  {form.linkUrl && !post?.targets.some((t) => t.shortUrl) && <p className="soc-hint">Lien court d'exemple : le vrai est créé à l'enregistrement.</p>}
                </div>
              </div>
            </section>
          )}

          {ttAuto && (
            <SocialTiktokPanel
              opts={form.tiktok}
              onChange={setTiktok}
              route={editable ? ttRoute : { ...ttRoute, provider: ttTarget?.provider || ttRoute.provider }}
              mode={ttMode}
              audited={ttAudited}
              creator={ttDirect ? creator : null}
              onReloadCreator={() => setCreatorKey((k) => k + 1)}
              ro={ro}
              videoUrl={videoUrl}
              durationSec={durationSec}
              canCreateVideo={editable && !unavailable && data.videosAvailable !== false}
              onCreateVideo={() => setWizard(true)}
              target={ttTarget}
              warnings={ttWarnings}
              caption={finalCaption("tiktok")}
            />
          )}

          <Field
            label={`Programmation — heure du Maroc (${offsetLabel(new Date())})`}
            help="Laissez vide pour publier dès la validation. Les heures sont celles du Maroc, quel que soit le fuseau de votre ordinateur. Un créneau est une heure de publication fixée dans l'onglet Plan : les prochains créneaux libres sont proposés ci-dessous."
          >
            <div className="soc-row">
              <input type="date" className="soc-input soc-date" value={form.date} onChange={(e) => set("date", e.target.value)} disabled={ro} aria-label="Date (heure du Maroc)" />
              <input type="time" className="soc-input soc-time" value={form.time} onChange={(e) => set("time", e.target.value)} disabled={ro} aria-label="Heure (heure du Maroc)" step={300} />
              {(form.date || form.time) && editable && <button type="button" className="ops-link" onClick={() => setForm((f) => ({ ...f, date: "", time: "" }))} disabled={ro}>Effacer</button>}
            </div>
            {editable && slots.length > 0 && (
              <div className="soc-slots" role="group" aria-label="Créneaux suggérés">
                <span className="soc-hint">Créneaux du plan :</span>
                {slots.map((iso) => {
                  const w = utcToCasa(iso);
                  const on = form.date === w.date && form.time === w.time;
                  return (
                    <button key={iso} type="button" className="ops-chip" aria-pressed={on} onClick={() => setForm((f) => ({ ...f, ...w }))} disabled={ro}>
                      {formatCasa(iso, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </button>
                  );
                })}
              </div>
            )}
            {editable && !slots.length && <p className="soc-hint">Aucun créneau : définissez les jours et heures de publication dans l'onglet Plan.</p>}
          </Field>

          {post && !duplicate && <ManualTools post={post} form={form} onChanged={(m) => { setNotice(m); }} />}

          {ttAuto && editable && <TiktokConsent opts={form.tiktok} onChange={setTiktok} mode={ttMode} account={ttAccount} ro={ro} />}
        </div>

        <footer className="soc-sheet-foot">
          <button type="button" className="res-btn" onClick={onClose} disabled={!!busy && busy !== "upload"}>Fermer</button>
          <span className="soc-spacer" />
          {post && !duplicate && post.status === "pending" && isAdmin && (
            <>
              <button type="button" className="res-btn danger" onClick={() => { setReason(""); setRejecting(true); }} disabled={!!busy}>Refuser</button>
              <button type="button" className="res-btn success" onClick={approve} disabled={!!busy}>{busy === "approve" ? "Validation…" : "Approuver"}</button>
            </>
          )}
          {post && !duplicate && post.status === "failed" && isAdmin && (
            <button type="button" className="res-btn primary" onClick={approve} disabled={!!busy} title="Nouvel essai pour les réseaux en échec (après reconnexion du compte, par exemple)">
              {busy === "approve" ? "Relance…" : "Relancer les réseaux en échec"}
            </button>
          )}
          {editable && (
            <>
              <button type="button" className="res-btn" onClick={() => save(false)} disabled={!!busy || unavailable}>
                {busy === "save" ? "Enregistrement…" : "Enregistrer le brouillon"}
              </button>
              {(isNew || post.status === "draft") && (
                <button type="button" className="res-btn primary" onClick={() => save(true)} disabled={!!busy || unavailable}>
                  {busy === "submit" ? "Envoi…" : "Soumettre pour validation"}
                </button>
              )}
            </>
          )}
        </footer>

        {wizard && (
          <SocialVideoWizard
            form={form}
            prefill={wizardPrefill}
            postId={form.id}
            links={links}
            music={settings?.music || []}
            isMediaUrl={inMediaStore}
            onUse={applyVideo}
            onClose={() => {
              setWizard(false);
              setWizardPrefill(null);
            }}
          />
        )}

        {ai && (
          <SocialAiComposer
            editorForm={form}
            offered={offered}
            plans={settings?.plans || {}}
            links={links}
            available={!unavailable && data.aiAvailable !== false}
            isMediaUrl={inMediaStore}
            onUse={applyAi}
            onClose={() => setAi(false)}
            onGenerated={onAiUsed}
          />
        )}

        {rejecting && (
          <Dialog
            title="Refuser le post"
            busy={busy === "reject"}
            onClose={() => setRejecting(false)}
            footer={
              <>
                <button type="button" className="res-btn" onClick={() => setRejecting(false)} disabled={busy === "reject"}>Annuler</button>
                <button type="button" className="res-btn danger" onClick={reject} disabled={busy === "reject" || !reason.trim()}>{busy === "reject" ? "Envoi…" : "Refuser le post"}</button>
              </>
            }
          >
            <label className="soc-field-label" htmlFor="soc-reject-reason-ed">Motif du refus</label>
            <textarea id="soc-reject-reason-ed" className="soc-input" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            <p className="soc-hint">Le post revient en brouillon avec ce motif.</p>
          </Dialog>
        )}
      </aside>
    </div>
  );
}
