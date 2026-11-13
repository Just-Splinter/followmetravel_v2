import { useEffect, useMemo, useState } from "react";
import { Download, Film, Plus, Trash2 } from "lucide-react";
import { Badge, Card, Empty } from "../../components/ops/OpsUI";
import { deleteSocialVideo, downloadImage, getSocialVideo, socialError } from "../../services/social";
import { formatCasa } from "../../services/socialFormat";
import { POLL_MS, VIDEO_FORMATS, VIDEO_STATUS, formatBytes, formatSeconds, isActiveVideo, normalizeVideo, videoFileName } from "../../services/socialVideo";
import { Dialog, Help, Unavailable } from "./SocialShared";

const SHOWN = 8;

/** Rendus en cours : sondage de chacun jusqu'à la fin (sans recharger tout le module). */
function useLiveVideos(videos) {
  const [live, setLive] = useState({});
  const activeIds = useMemo(() => (videos || []).filter((v) => isActiveVideo(live[v.id] || v)).map((v) => v.id).join(","), [videos, live]);
  useEffect(() => {
    if (!activeIds) return;
    let alive = true;
    const timer = setTimeout(async () => {
      const ids = activeIds.split(",");
      const res = await Promise.allSettled(ids.map((id) => getSocialVideo(id)));
      if (!alive) return;
      setLive((all) => {
        const next = { ...all };
        res.forEach((r, i) => {
          if (r.status === "fulfilled") next[ids[i]] = normalizeVideo(r.value);
        });
        return next;
      });
    }, POLL_MS + 500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [activeIds, live]);
  return (videos || []).map((v) => (live[v.id] ? { ...v, ...live[v.id], params: Object.keys(live[v.id].params).length ? live[v.id].params : v.params } : v));
}

function VideoThumb({ video }) {
  const [broken, setBroken] = useState(false);
  const f = VIDEO_FORMATS[video.format];
  return (
    <span className={`soc-vcard-thumb f-${video.format || "vertical"}`} style={{ aspectRatio: String(f?.ratio || 9 / 16) }}>
      {video.thumbnailUrl && !broken ? <img src={video.thumbnailUrl} alt="" loading="lazy" onError={() => setBroken(true)} /> : <Film size={20} aria-hidden="true" />}
      {video.duration && <em>{formatSeconds(video.duration)}</em>}
    </span>
  );
}

/**
 * Onglet Posts → section « Vidéos » : rendus récents (statut, progression,
 * aperçu), téléchargement du MP4, nouveau post à partir d'une vidéo, suppression.
 */
export default function SocialVideos({ data, onOpenPost }) {
  const videos = useLiveVideos(data.videos);
  const [all, setAll] = useState(false);
  const [playing, setPlaying] = useState(null);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);

  if (data.videosAvailable === false) {
    return (
      <Unavailable>
        L'API en service ne génère pas encore de vidéos. Après sa mise à jour, cette section listera les vidéos créées depuis l'éditeur de post
        (bouton « Créer une vidéo ») : diaporamas des photos du catalogue pour les Reels, TikTok, Shorts et Facebook.
      </Unavailable>
    );
  }

  const posts = data.posts || [];
  const postOf = (v) => (v.postId ? posts.find((p) => p.id === v.postId) : null);
  const shown = all ? videos : videos.slice(0, SHOWN);

  const download = async (v) => {
    setBusy(`${v.id}:dl`);
    const r = await downloadImage(v.videoUrl, videoFileName(v));
    setMsg({ tone: "ok", text: r === "opened" ? "Vidéo ouverte dans un nouvel onglet : clic droit → Enregistrer la vidéo sous." : "Vidéo téléchargée." });
    setBusy(null);
  };
  const remove = async (v) => {
    const used = !!v.videoUrl && posts.some((p) => p.media.includes(v.videoUrl));
    const active = isActiveVideo(v);
    const text = active
      ? "Annuler ce rendu ?"
      : `Supprimer cette vidéo ?${used ? "\n\nElle est utilisée dans un post : retirez-la du post d'abord, sinon il ne pourra plus être publié." : ""}`;
    if (!window.confirm(text)) return;
    setBusy(`${v.id}:rm`);
    try {
      await deleteSocialVideo(v.id);
      setMsg({ tone: "ok", text: active ? "Rendu annulé." : "Vidéo supprimée." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Suppression impossible.") });
    } finally {
      setBusy(null);
    }
  };
  const reuse = (v) => onOpenPost(null, { preset: { media: [v.videoUrl], title: v.title ? `${v.title} (vidéo)` : "", format: v.format } });

  return (
    <Card label="Vidéos">
      <div className="soc-section-head">
        <h2 className="soc-h2">Vidéos</h2>
        <Help label="Aide : vidéos">
          Diaporamas générés par le serveur à partir des photos (2 à 10) : titre, photos, prix, dates, puis le logo et le lien du site. Créez-les depuis
          l'éditeur d'un post (« Créer une vidéo »). <b>Vertical 9:16</b> : Instagram Reels, TikTok, YouTube Shorts ; <b>carré ou paysage</b> :
          Facebook, LinkedIn. 15 à 30 s conseillées pour les Reels et TikTok. « Nouveau post » réutilise une vidéo dans un autre post.
        </Help>
        <button type="button" className="res-btn small" onClick={() => onOpenPost(null, { openVideo: true })} style={{ marginLeft: "auto" }}>
          <Plus size={14} /> Créer une vidéo
        </button>
      </div>
      {data.videosError && <p className="soc-inline-msg danger">{socialError(data.videosError, "Chargement des vidéos impossible.")}</p>}
      {msg && <p className={`soc-inline-msg ${msg.tone}`} role="status">{msg.text}</p>}
      {!videos.length ? (
        <Empty icon={Film} title="Aucune vidéo pour l'instant">
          Ouvrez un post puis « Créer une vidéo » : photos du catalogue, textes repris de la page liée, rendu en moins d'une minute.
        </Empty>
      ) : (
        <ul className="soc-vcards">
          {shown.map((v) => {
            const st = VIDEO_STATUS[v.status] || { label: v.status, cls: "muted" };
            const p = postOf(v);
            const ready = v.status === "done" && !!v.videoUrl;
            return (
              <li key={v.id} className="soc-vcard">
                <button type="button" className="soc-vcard-open" onClick={() => ready && setPlaying(v)} disabled={!ready} aria-label={ready ? `Lire la vidéo « ${v.title || "sans titre"} »` : undefined}>
                  <VideoThumb video={v} />
                </button>
                <div className="soc-vcard-body">
                  <b dir="auto">{v.title || "Vidéo sans titre"}</b>
                  <span className="soc-vcard-meta">
                    <Badge cls={st.cls}>{st.label}</Badge>
                    <span>{VIDEO_FORMATS[v.format]?.label || v.format || "—"}</span>
                    {v.size && <span>{formatBytes(v.size)}</span>}
                  </span>
                  {isActiveVideo(v) && (
                    <span className="soc-vw-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v.progress} aria-label="Progression du rendu">
                      <b style={{ width: `${Math.max(v.progress, 4)}%` }} />
                    </span>
                  )}
                  {v.status === "failed" && v.error && <span className="soc-post-error">{v.error}</span>}
                  <span className="soc-hint">
                    {formatCasa(v.createdAt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    {v.createdBy ? ` · ${v.createdBy}` : ""}
                  </span>
                  {p && <button type="button" className="ops-link soc-vcard-post" onClick={() => onOpenPost(p)}>Post : {p.title || "sans titre"}</button>}
                  <span className="soc-vcard-btns">
                    {ready && (
                      <>
                        <button type="button" className="res-btn small" onClick={() => download(v)} disabled={!!busy} aria-label={`Télécharger « ${v.title || "vidéo"} »`}><Download size={14} /></button>
                        <button type="button" className="res-btn small" onClick={() => reuse(v)} disabled={!!busy}>Nouveau post</button>
                      </>
                    )}
                    {isActiveVideo(v) ? (
                      <button type="button" className="res-btn small" onClick={() => remove(v)} disabled={!!busy}>{busy === `${v.id}:rm` ? "…" : "Annuler le rendu"}</button>
                    ) : (
                      <button type="button" className="res-btn small danger" onClick={() => remove(v)} disabled={!!busy} aria-label={`Supprimer « ${v.title || "vidéo"} »`}>
                        {busy === `${v.id}:rm` ? "…" : <Trash2 size={14} />}
                      </button>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {videos.length > SHOWN && (
        <button type="button" className="ops-link" onClick={() => setAll((x) => !x)} style={{ marginTop: 12 }}>
          {all ? "Afficher moins" : `Afficher les ${videos.length} vidéos`}
        </button>
      )}

      {playing && (
        <Dialog title={playing.title || "Vidéo"} onClose={() => setPlaying(null)}>
          <video className={`soc-vw-player f-${playing.format}`} src={playing.videoUrl} poster={playing.thumbnailUrl || undefined} controls autoPlay playsInline />
          <p className="soc-hint">
            {VIDEO_FORMATS[playing.format]?.label || ""}{playing.duration ? ` · ${formatSeconds(playing.duration)}` : ""}{playing.size ? ` · ${formatBytes(playing.size)}` : ""}
          </p>
        </Dialog>
      )}
    </Card>
  );
}
