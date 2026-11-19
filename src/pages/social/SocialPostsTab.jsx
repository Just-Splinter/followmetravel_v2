import { useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Film, ImageOff, Megaphone, Sparkles, X } from "lucide-react";
import { Badge, Card, Chips, Empty, ErrorNote, Loading, SearchField } from "../../components/ops/OpsUI";
import {
  approveSocialPost,
  cancelSocialPost,
  deleteSocialPost,
  rejectSocialPost,
  socialError,
  submitSocialPost,
} from "../../services/social";
import {
  NETWORKS,
  POST_STATUS,
  STATUS_ORDER,
  addDays,
  addMonths,
  casaDayKey,
  dayLabel,
  filterPosts,
  formatCasa,
  groupByDay,
  monthGrid,
  networkOf,
  offsetLabel,
  postActions,
  approvalMessage,
  weekKeys,
} from "../../services/socialFormat";
import { isVideoUrl } from "../../services/socialVideo";
import { isAgentPost } from "../../services/socialAi";
import { Dialog, Help, NetworkDots, PostStatus, Unavailable } from "./SocialShared";
import SocialVideos from "./SocialVideos";
import SocialAgentCard from "./SocialAgentCard";

const ACTION_LABELS = {
  edit: "Modifier",
  submit: "Soumettre",
  approve: "Approuver",
  retry: "Relancer",
  reject: "Refuser",
  cancel: "Annuler le post",
  duplicate: "Dupliquer",
  delete: "Supprimer",
};

const calendarDate = (p) => p.scheduledAt || p.targets.find((t) => t.publishedAt)?.publishedAt || null;
const timeOf = (iso) => formatCasa(iso, { hour: "2-digit", minute: "2-digit" });

function Thumb({ src }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <span className="soc-thumb empty" aria-hidden="true"><ImageOff size={16} /></span>;
  }
  if (isVideoUrl(src)) {
    return (
      <span className="soc-thumb-video">
        <video className="soc-thumb" src={src} muted playsInline preload="metadata" aria-hidden="true" onError={() => setBroken(true)} />
        <Film size={12} aria-hidden="true" />
      </span>
    );
  }
  return <img className="soc-thumb" src={src} alt="" loading="lazy" onError={() => setBroken(true)} />;
}

function PostRow({ post, isAdmin, userId, busy, onAction }) {
  const actions = postActions(post, { isAdmin, userId }).filter((a) => a !== "edit");
  const nets = post.targets.map((t) => t.network);
  const manual = post.targets.filter((t) => t.mode === "manual").length;
  const failed = post.targets.find((t) => t.lastError);
  const caption = post.targets[0]?.caption || "";
  const when = post.scheduledAt ? formatCasa(post.scheduledAt) : post.status === "published" ? formatCasa(calendarDate(post)) : "Dès validation";
  const byAi = isAgentPost(post);
  return (
    <li className={`soc-post ${byAi ? "is-ai" : ""}`}>
      <button type="button" className="soc-post-open" onClick={() => onAction(post, "edit")} aria-label={`Ouvrir « ${post.title} »`}>
        <Thumb src={post.media[0]} />
        <span className="soc-post-main">
          <b>{post.title || "Sans titre"}</b>
          <span className="soc-post-caption">{caption || "Pas de légende"}</span>
          <span className="soc-post-meta">
            <NetworkDots networks={nets} />
            <span>{when}</span>
            {byAi && <Badge cls="info"><Sparkles size={11} aria-hidden="true" /> Proposé par l'IA</Badge>}
            {manual > 0 && <Badge cls="muted">Manuel{nets.length > 1 ? ` · ${manual}/${nets.length}` : ""}</Badge>}
            {post.media.some((u) => isVideoUrl(u)) ? <span className="ops-muted">Vidéo</span> : post.media.length > 1 && <span className="ops-muted">{post.media.length} images</span>}
          </span>
          {failed && post.status === "failed" && (
            <span className="soc-post-error"><AlertTriangle size={13} aria-hidden="true" /> {networkOf(failed.network).label} : {failed.lastError}</span>
          )}
          {post.status === "draft" && post.rejectReason && <span className="soc-post-error">Refusé : {post.rejectReason}</span>}
          {byAi && post.rationale && <span className="soc-post-why"><b>Pourquoi :</b> {post.rationale}</span>}
        </span>
      </button>
      <div className="soc-post-side">
        <PostStatus status={post.status} />
        <div className="soc-post-actions">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              className={`res-btn small ${a === "approve" || a === "retry" ? "primary" : a === "delete" || a === "reject" ? "danger" : ""}`}
              onClick={() => onAction(post, a)}
              disabled={!!busy}
            >
              {busy === `${post.id}:${a}` ? "…" : ACTION_LABELS[a]}
            </button>
          ))}
        </div>
      </div>
    </li>
  );
}

function CalEntry({ post, onOpen }) {
  const iso = calendarDate(post);
  return (
    <button type="button" className={`soc-cal-entry st-${post.status}`} onClick={() => onOpen(post)} title={`${POST_STATUS[post.status]?.label || post.status} — ${post.title}`}>
      <span className="soc-cal-time">{timeOf(iso)}</span>
      <span className="soc-cal-title">{post.title || "Sans titre"}</span>
      <NetworkDots networks={post.targets.map((t) => t.network)} />
    </button>
  );
}

function WeekView({ anchor, byDay, today, onOpen }) {
  return (
    <div className="soc-week">
      {weekKeys(anchor).map((k) => {
        const list = byDay.get(k) || [];
        return (
          <div key={k} className={`soc-week-day ${k === today ? "is-today" : ""} ${list.length ? "" : "is-empty"}`}>
            <div className="soc-week-head">{dayLabel(k)}</div>
            <div className="soc-week-list">
              {list.length ? list.map((p) => <CalEntry key={p.id} post={p} onOpen={onOpen} />) : <span className="soc-cal-none">—</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MonthView({ anchor, byDay, today, onOpen }) {
  const grid = monthGrid(anchor);
  const month = anchor.slice(0, 7);
  const withPosts = [...byDay.keys()].filter((k) => k.slice(0, 7) === month).sort();
  return (
    <>
      <div className="soc-month" role="grid" aria-label="Calendrier du mois">
        {["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map((d) => <div key={d} className="soc-month-dow" role="columnheader">{d}</div>)}
        {grid.flat().map(({ key, inMonth }) => {
          const list = byDay.get(key) || [];
          return (
            <div key={key} role="gridcell" className={`soc-month-cell ${inMonth ? "" : "is-out"} ${key === today ? "is-today" : ""}`}>
              <span className="soc-month-n">{Number(key.slice(8))}</span>
              {list.slice(0, 3).map((p) => <CalEntry key={p.id} post={p} onOpen={onOpen} />)}
              {list.length > 3 && <span className="soc-cal-more">+{list.length - 3}</span>}
            </div>
          );
        })}
      </div>
      {/* Mobile : agenda des seuls jours qui ont des posts. */}
      <div className="soc-agenda">
        {withPosts.length ? (
          withPosts.map((k) => (
            <div key={k} className="soc-week-day">
              <div className="soc-week-head">{dayLabel(k, { weekday: "long", day: "numeric", month: "long" })}</div>
              <div className="soc-week-list">{byDay.get(k).map((p) => <CalEntry key={p.id} post={p} onOpen={onOpen} />)}</div>
            </div>
          ))
        ) : (
          <p className="ops-muted soc-agenda-none">Aucun post programmé ce mois-ci.</p>
        )}
      </div>
    </>
  );
}

export default function SocialPostsTab({ data, isAdmin, userId, onOpenPost }) {
  const [view, setView] = useState("list");
  const [status, setStatus] = useState("");
  const [network, setNetwork] = useState("");
  const [q, setQ] = useState("");
  const [origin, setOrigin] = useState(""); // "" | "ai" (proposés par l'Agent Réseaux)
  const today = casaDayKey(new Date());
  const [anchor, setAnchor] = useState(today);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState("");

  const posts = useMemo(() => data.posts || [], [data.posts]);
  const counts = useMemo(() => {
    const c = { "": posts.length };
    for (const p of posts) c[p.status] = (c[p.status] || 0) + 1;
    c.ai = posts.filter((p) => isAgentPost(p) && p.status !== "cancelled").length;
    return c;
  }, [posts]);
  const shown = useMemo(
    () =>
      filterPosts(posts, { status, network, q, origin }).sort(
        (a, b) =>
          (a.status === "cancelled") - (b.status === "cancelled") ||
          String(calendarDate(b) || b.createdAt || "").localeCompare(String(calendarDate(a) || a.createdAt || ""))
      ),
    [posts, status, network, q, origin]
  );
  const dated = useMemo(() => shown.filter((p) => calendarDate(p)), [shown]);
  const byDay = useMemo(() => groupByDay(dated.map((p) => ({ ...p, scheduledAt: calendarDate(p) }))), [dated]);

  if (data.status === "loading") return <Card><Loading variant="list" rows={6} label="Chargement des posts…" /></Card>;
  if (data.status === "unavailable") {
    return (
      <>
        <Unavailable>
          L'API en service ne gère pas encore les posts des réseaux sociaux. Après sa mise à jour, cet onglet listera les posts (brouillons, à
          valider, programmés, publiés) avec un calendrier à l'heure du Maroc, et le bouton « Nouveau post » ouvrira l'éditeur.
        </Unavailable>
        <Card>
          <Empty icon={Megaphone} title="Aucun post pour l'instant">Le module sera actif dès la mise à jour de l'API.</Empty>
        </Card>
      </>
    );
  }

  const run = async (post, action) => {
    if (action === "edit") return onOpenPost(post);
    if (action === "duplicate") return onOpenPost(post, { duplicate: true });
    if (action === "reject") {
      setReason("");
      return setRejecting(post);
    }
    if (action === "delete") {
      const published = ["published", "sent_to_inbox"].includes(post.status);
      const msg = published
        ? `Supprimer « ${post.title} » du dashboard ?\n\nLe post reste en ligne sur les réseaux : seule sa trace ici (statistiques, liens courts) est effacée.`
        : `Supprimer « ${post.title} » ?\n\nCette suppression est définitive.`;
      if (!window.confirm(msg)) return;
    }
    if (action === "cancel" && !window.confirm(`Annuler « ${post.title} » ?\n\nLe post ne sera pas publié (les réseaux déjà publiés restent en ligne).`)) return;
    setBusy(`${post.id}:${action}`);
    setError(null);
    try {
      let res = null;
      if (action === "submit") await submitSocialPost(post.id);
      if (action === "approve" || action === "retry") res = await approveSocialPost(post.id);
      if (action === "cancel") await cancelSocialPost(post.id);
      if (action === "delete") await deleteSocialPost(post.id);
      setNotice(
        {
          submit: "Post soumis : un administrateur doit maintenant le valider.",
          approve: approvalMessage(res || post),
          retry: `Nouvel essai lancé pour les réseaux en échec. ${approvalMessage(res || post)}`,
          cancel: "Post annulé : il ne sera pas publié.",
          delete: "Post supprimé.",
        }[action]
      );
      data.reload();
    } catch (e) {
      setError(new Error(socialError(e)));
    } finally {
      setBusy(null);
    }
  };

  const confirmReject = async () => {
    const post = rejecting;
    setBusy(`${post.id}:reject`);
    try {
      await rejectSocialPost(post.id, reason.trim());
      setRejecting(null);
      setNotice("Post refusé : il revient en brouillon avec votre motif.");
      data.reload();
    } catch (e) {
      setError(new Error(socialError(e)));
      setRejecting(null);
    } finally {
      setBusy(null);
    }
  };

  const step = view === "week" ? (n) => setAnchor(addDays(anchor, 7 * n)) : (n) => setAnchor(addMonths(anchor, n));
  const week = weekKeys(anchor);
  const periodLabel =
    view === "week"
      ? `${dayLabel(week[0], { day: "numeric", month: "short" })} – ${dayLabel(week[6], { day: "numeric", month: "short", year: "numeric" })}`
      : dayLabel(anchor, { month: "long", year: "numeric" });
  const pendingCount = counts.pending || 0;

  return (
    <>
      {data.status === "error" && <ErrorNote error={new Error(socialError(data.error, "Chargement des posts impossible."))} />}
      {error && <ErrorNote error={error} />}
      {notice && (
        <div className="ops-alert ok" role="status">
          <div style={{ flex: 1 }}>{notice}</div>
          <button className="ops-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNotice(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}
      {isAdmin && pendingCount > 0 && status !== "pending" && (
        <div className="ops-alert warn">
          <div style={{ flex: 1 }}>
            {pendingCount} post{pendingCount > 1 ? "s attendent" : " attend"} votre validation.{" "}
            <button type="button" className="ops-link" onClick={() => setStatus("pending")}>Afficher</button>
          </div>
        </div>
      )}

      <SocialAgentCard
        data={data}
        agentCount={counts.ai}
        onShowProposed={() => {
          setOrigin("ai");
          setStatus("");
          setView("list");
        }}
      />

      <Card flush label="Posts">
        <div className="ops-card-bar soc-bar">
          <div className="ops-seg" role="group" aria-label="Affichage">
            {[["list", "Liste"], ["week", "Semaine"], ["month", "Mois"]].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <label className="ops-select">
            Réseau
            <select value={network} onChange={(e) => setNetwork(e.target.value)}>
              <option value="">Tous</option>
              {NETWORKS.map((n) => <option key={n.key} value={n.key}>{n.label}</option>)}
            </select>
          </label>
          <SearchField small value={q} onChange={setQ} placeholder="Chercher un post…" style={{ flex: "1 1 200px", maxWidth: 280 }} />
          <span className="ops-spacer" />
          <Help label="Aide : statuts des posts">
            <b>Brouillon</b> : en préparation. <b>À valider</b> : soumis, un administrateur doit l'approuver ou le refuser (avec un motif).
            <b> Programmé</b> : validé, publié automatiquement à l'heure prévue (heure du Maroc). <b>Manuel</b> : réseau sans connexion automatique —
            à la date prévue, ouvrez le post, téléchargez le visuel, copiez la légende, publiez-le vous-même puis marquez-le publié.
          </Help>
        </div>
        <div className="ops-card-bar soc-bar soc-chips">
          <Chips
            value={status}
            onChange={setStatus}
            options={[
              { key: "", label: "Tous", count: counts[""] },
              ...STATUS_ORDER.filter((s) => counts[s]).map((s) => ({ key: s, label: POST_STATUS[s].label, count: counts[s] })),
            ]}
          />
          {(counts.ai > 0 || origin) && (
            <>
              <span className="soc-chip-sep" aria-hidden="true" />
              <button type="button" className="ops-chip soc-chip-ai" aria-pressed={origin === "ai"} onClick={() => setOrigin(origin === "ai" ? "" : "ai")}>
                <Sparkles size={12} aria-hidden="true" /> Proposés par l'IA <span className="n">{counts.ai}</span>
              </button>
            </>
          )}
        </div>

        {view !== "list" && (
          <div className="soc-cal-nav">
            <div className="soc-cal-nav-btns">
              <button type="button" className="ops-icon-btn" onClick={() => step(-1)} aria-label="Période précédente"><ChevronLeft size={16} /></button>
              <button type="button" className="res-btn small" onClick={() => setAnchor(today)}>Aujourd'hui</button>
              <button type="button" className="ops-icon-btn" onClick={() => step(1)} aria-label="Période suivante"><ChevronRight size={16} /></button>
            </div>
            <b className="soc-cal-label">{periodLabel}</b>
            <span className="ops-muted">Heure du Maroc ({offsetLabel(new Date())})</span>
          </div>
        )}

        {shown.length === 0 && view === "list" ? (
          <Empty icon={Megaphone} title={posts.length ? "Aucun post" : "Aucun post pour l'instant"}>
            {posts.length ? "Modifiez la recherche ou les filtres." : (
              <>
                Créez un premier post avec le bouton « Nouveau post ».{" "}
                <button type="button" className="ops-link" onClick={() => onOpenPost(null)}>Créer un post</button>
              </>
            )}
          </Empty>
        ) : view === "list" ? (
          <ul className="soc-posts">
            {shown.map((p) => <PostRow key={p.id} post={p} isAdmin={isAdmin} userId={userId} busy={busy} onAction={run} />)}
          </ul>
        ) : view === "week" ? (
          <WeekView anchor={anchor} byDay={byDay} today={today} onOpen={(p) => onOpenPost(posts.find((x) => x.id === p.id) || p)} />
        ) : (
          <MonthView anchor={anchor} byDay={byDay} today={today} onOpen={(p) => onOpenPost(posts.find((x) => x.id === p.id) || p)} />
        )}

        {view !== "list" && shown.length > dated.length && (
          <p className="soc-cal-foot"><CalendarDays size={14} aria-hidden="true" /> {shown.length - dated.length} post(s) sans date (publiés dès validation) : voir la liste.</p>
        )}
        {view === "list" && shown.length > 0 && <div className="ops-pager"><span><b>{shown.length}</b> post(s) sur {posts.length}</span></div>}
      </Card>

      <SocialVideos data={data} onOpenPost={onOpenPost} />

      {rejecting && (
        <Dialog
          title={`Refuser « ${rejecting.title} »`}
          busy={!!busy}
          onClose={() => setRejecting(null)}
          footer={
            <>
              <button type="button" className="res-btn" onClick={() => setRejecting(null)} disabled={!!busy}>Annuler</button>
              <button type="button" className="res-btn danger" onClick={confirmReject} disabled={!!busy || !reason.trim()}>
                {busy ? "Envoi…" : "Refuser le post"}
              </button>
            </>
          }
        >
          <label className="soc-field-label" htmlFor="soc-reject-reason">Motif du refus</label>
          <textarea id="soc-reject-reason" className="soc-input" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : prix à mettre à jour, visuel flou, mauvaise date de départ…" autoFocus />
          <p className="soc-hint">Le post revient en brouillon ; son auteur voit ce motif et peut le corriger puis le soumettre à nouveau.</p>
        </Dialog>
      )}
    </>
  );
}
