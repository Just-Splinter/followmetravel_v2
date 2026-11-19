import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { LEGACY } from "../../components/adminNav";
import { X } from "lucide-react";
import { Page } from "../../components/ops/OpsUI";
import { useAuth } from "../../context/AuthContext";
import { isAdmin as isAdminUser } from "../../services/roles";
import { getSocialSettings, getSocialStats, isForbidden, isUnavailable, listPostizIntegrations, listSocialAccounts, listSocialAgentRuns, listSocialPosts, listSocialVideos } from "../../services/social";
import { normalizeIntegrations } from "../../services/socialProviders";
import { casaDayKey, addDays, normalizeAccounts, normalizePosts, normalizeSettings, normalizeStats } from "../../services/socialFormat";
import { socialSetupSteps } from "../../services/socialSetup";
import { normalizeVideos } from "../../services/socialVideo";
import { normalizeAgentRuns } from "../../services/socialAi";
import SocialSetup from "./SocialSetup";
import SocialPostsTab from "./SocialPostsTab";
import SocialPostEditor from "./SocialPostEditor";
import SocialConnectionsTab from "./SocialConnectionsTab";
import SocialPlanTab from "./SocialPlanTab";
import SocialStatsTab from "./SocialStatsTab";
import "./social.css";

const TABS = [
  { key: "posts", label: "Posts", Comp: SocialPostsTab },
  { key: "connexions", label: "Connexions", Comp: SocialConnectionsTab },
  { key: "plan", label: "Plan", Comp: SocialPlanTab },
  { key: "mesure", label: "Mesure", Comp: SocialStatsTab },
];

const COPIED_KEY = "fmt-social-redirect-copied";
/** Une génération « Créer avec l'IA » a réussi depuis ce navigateur (étape facultative de la mise en route). */
const AI_TRIED_KEY = "fmt-social-ai-tried";
const readFlag = (k) => {
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
};
const writeFlag = (k, v) => {
  try {
    if (v) localStorage.setItem(k, "1");
    else localStorage.removeItem(k);
  } catch {
    /* stockage indisponible : simple confort */
  }
};

/**
 * Comptes connectés dans Postiz, lus seulement quand une clé API est
 * enregistrée. `integrations` : null tant qu'ils ne sont pas lus (ou si la
 * route manque) ; `refresh(true)` relit la liste sans le cache de l'API.
 */
function usePostizIntegrations(enabled, reloadKey) {
  const [state, setState] = useState({ integrations: null, error: null, loading: false, available: true });
  const [force, setForce] = useState(0);
  const refresh = useCallback(() => setForce((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- état de chargement de la lecture lancée ici
    setState((s) => ({ ...s, loading: true }));
    listPostizIntegrations(force > 0)
      .then((raw) => alive && setState({ integrations: normalizeIntegrations(raw), error: null, loading: false, available: true }))
      .catch((e) => alive && setState({ integrations: null, error: isUnavailable(e) ? null : e, loading: false, available: !isUnavailable(e) }));
    return () => {
      alive = false;
    };
  }, [enabled, reloadKey, force]);
  return enabled ? { ...state, refresh } : { integrations: null, error: null, loading: false, available: true, refresh };
}

/** Réglages, comptes, posts, statistiques (année écoulée), rendus vidéo et comptes Postiz, lus ensemble. */
function useSocialData() {
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState({ status: "loading" });
  const reload = useCallback(() => setReloadKey((n) => n + 1), []);
  const postiz = usePostizIntegrations(!!data.settings?.postizApiKeySet && !data.settings?.postizApiKeyUnreadable, reloadKey);

  useEffect(() => {
    let alive = true;
    const today = casaDayKey(new Date());
    Promise.allSettled([
      getSocialSettings(),
      listSocialAccounts(),
      listSocialPosts(),
      getSocialStats({ from: addDays(today, -365), to: addDays(today, 1) }),
      listSocialVideos(),
      listSocialAgentRuns(),
    ]).then(([s, a, p, st, v, ar]) => {
      if (!alive) return;
      const missing = [s, a, p].filter((r) => r.status === "rejected" && isUnavailable(r.reason)).length;
      if (missing === 3 || (p.status === "rejected" && isUnavailable(p.reason))) {
        setData({ status: "unavailable", available: false, settings: null, accounts: [], posts: [], stats: null, videos: null, videosAvailable: false, agentRuns: null, aiAvailable: false });
        return;
      }
      const hardError = [a, p].find((r) => r.status === "rejected")?.reason;
      setData({
        status: hardError ? "error" : "ready",
        available: true,
        error: hardError || null,
        settings: s.status === "fulfilled" ? normalizeSettings(s.value) : null,
        settingsForbidden: s.status === "rejected" && isForbidden(s.reason),
        settingsError: s.status === "rejected" && !isForbidden(s.reason) ? s.reason : null,
        accounts: a.status === "fulfilled" ? normalizeAccounts(a.value) : [],
        posts: p.status === "fulfilled" ? normalizePosts(p.value) : [],
        stats: st.status === "fulfilled" ? normalizeStats(st.value) : null,
        // Vidéos : routes ajoutées après le module Réseaux (404 tant que l'API n'est pas à jour).
        videos: v.status === "fulfilled" ? normalizeVideos(v.value) : null,
        videosAvailable: !(v.status === "rejected" && isUnavailable(v.reason)),
        videosError: v.status === "rejected" && !isUnavailable(v.reason) ? v.reason : null,
        // IA (Créer avec l'IA, Agent Réseaux) : routes ajoutées après les vidéos (404 tant que l'API n'est pas à jour).
        agentRuns: ar.status === "fulfilled" ? normalizeAgentRuns(ar.value) : null,
        aiAvailable: ar.status === "fulfilled" ? true : isUnavailable(ar.reason) ? false : null,
        agentRunsError: ar.status === "rejected" && !isUnavailable(ar.reason) ? ar.reason : null,
      });
    });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  return {
    ...data,
    reload,
    integrations: postiz.integrations,
    integrationsError: postiz.error,
    integrationsLoading: postiz.loading,
    integrationsAvailable: postiz.available,
    refreshIntegrations: postiz.refresh,
  };
}

/**
 * Dashboard → Réseaux (admin + conseiller) : posts à publier sur Facebook,
 * Instagram et les autres réseaux (mode manuel), connexions, plan de
 * publication et mesure. Onglet dans l'URL (?tab=connexions), éditeur
 * ouvert par ?new=1 (bouton « Nouveau post » de la barre du haut).
 */
/** `only` : onglets de cette place (Admin : posts, mesure ; Console : connexions, plan). */
export default function SocialPage({ only = null, title = null, subtitle = null }) {
  const { user } = useAuth() || {};
  const isAdmin = isAdminUser(user);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabs = useMemo(() => (only ? TABS.filter((t) => only.includes(t.key)) : TABS), [only]);
  const tab = tabs.find((t) => t.key === params.get("tab")) || tabs[0];
  const data = useSocialData();
  const [editor, setEditor] = useState(null); // { post, duplicate } | { post: null, preset?, openVideo?, openAi? }
  const [anchor, setAnchor] = useState(null);
  const [notice, setNotice] = useState(null);
  const [redirectCopied, setRedirectCopiedState] = useState(() => readFlag(COPIED_KEY));
  const setRedirectCopied = useCallback((v) => {
    writeFlag(COPIED_KEY, v);
    setRedirectCopiedState(v);
  }, []);
  const [aiTried, setAiTriedState] = useState(() => readFlag(AI_TRIED_KEY));
  const markAiTried = useCallback(() => {
    writeFlag(AI_TRIED_KEY, true);
    setAiTriedState(true);
  }, []);

  const select = useCallback(
    (key) =>
      setParams((p) => {
        if (key === tabs[0].key) p.delete("tab");
        else p.set("tab", key);
        p.delete("meta");
        p.delete("tiktok");
        p.delete("reason");
        return p;
      }, { replace: true }),
    [setParams, tabs]
  );

  // « Nouveau post » de la barre du haut : ?new=1 ouvre l'éditeur puis disparaît de l'URL.
  useEffect(() => {
    if (params.get("new") !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lien entrant, appliqué une fois puis retiré de l'URL
    setEditor({ post: null });
    setParams((p) => {
      p.delete("new");
      return p;
    }, { replace: true });
  }, [params, setParams]);

  // Défilement vers la section demandée par la liste de mise en route.
  useEffect(() => {
    if (!anchor) return;
    let tries = 0;
    let raf;
    const go = () => {
      const el = document.getElementById(anchor);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        el.classList.add("soc-flash");
        setTimeout(() => el.classList.remove("soc-flash"), 1600);
        setAnchor(null);
      } else if (tries++ < 30) raf = requestAnimationFrame(go);
      else setAnchor(null);
    };
    raf = requestAnimationFrame(go);
    return () => cancelAnimationFrame(raf);
  }, [anchor, tab.key]);

  const steps = useMemo(
    () =>
      data.status === "loading"
        ? []
        : socialSetupSteps({ available: data.available !== false, settings: data.settings, accounts: data.accounts, posts: data.posts, stats: data.stats, redirectCopied, videos: data.videos, integrations: data.integrations, aiAvailable: data.aiAvailable ?? null, aiTried }),
    [data.status, data.available, data.settings, data.accounts, data.posts, data.stats, data.videos, data.integrations, data.aiAvailable, redirectCopied, aiTried]
  );

  const goStep = (step) => {
    const { tab: t, anchor: a } = step.action;
    const here = (key) => tabs.some((x) => x.key === key);
    if (a === "new" || a === "new-video" || a === "new-ai") {
      // Les posts sont dans Admin › Marketing : depuis la Console, on y va.
      if (!here("posts")) return navigate(`/dashboard/reseaux?new=1`);
      select("posts");
      setEditor({ post: null, openVideo: a === "new-video", openAi: a === "new-ai" });
      return;
    }
    if (t && !here(t)) return navigate(`${LEGACY.reseaux[t] || "/dashboard/reseaux"}?tab=${t}`);
    select(t);
    if (a) setAnchor(a);
  };

  const onKeyDown = (e) => {
    const i = tabs.indexOf(tab);
    const next = e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length] : e.key === "ArrowLeft" ? tabs[(i + tabs.length - 1) % tabs.length] : null;
    if (!next) return;
    e.preventDefault();
    select(next.key);
    document.getElementById(`soc-tab-${next.key}`)?.focus();
  };
  const Comp = tab.Comp;

  return (
    <Page
      title={title || "Réseaux"}
      subtitle={subtitle || "Posts Facebook, Instagram, TikTok et autres réseaux : préparation, validation par un administrateur, publication programmée (en direct, via Postiz ou à la main) et mesure des visites et demandes qu'ils apportent."}
    >
      {data.status !== "loading" && <SocialSetup steps={steps} accounts={data.accounts} available={data.available !== false} onGo={goStep} />}

      {tabs.length > 1 && (
      <div className="res-tabs soc-tabs" role="tablist" aria-label="Sections Réseaux" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.key}
            id={`soc-tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={t.key === tab.key}
            aria-controls="soc-panel"
            tabIndex={t.key === tab.key ? 0 : -1}
            className={`res-tab ${t.key === tab.key ? "active" : ""}`}
            onClick={() => select(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      )}
      {notice && (
        <div className="ops-alert ok" role="status">
          <div style={{ flex: 1 }}>{notice}</div>
          <button type="button" className="ops-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNotice(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}
      <div id="soc-panel" role="tabpanel" aria-labelledby={`soc-tab-${tab.key}`} className="soc-panel">
        <Comp
          key={tab.key}
          data={data}
          isAdmin={isAdmin}
          userId={user?.$id || null}
          onOpenPost={(post, opts) => setEditor({ post, ...opts })}
          redirectCopied={redirectCopied}
          setRedirectCopied={setRedirectCopied}
        />
      </div>

      {editor && (
        <SocialPostEditor
          key={editor.post?.id || "new"}
          post={editor.post}
          duplicate={!!editor.duplicate}
          preset={editor.preset || null}
          openVideo={!!editor.openVideo}
          openAi={!!editor.openAi}
          onAiUsed={markAiTried}
          data={data}
          isAdmin={isAdmin}
          onClose={() => setEditor(null)}
          onSaved={(message) => {
            setEditor(null);
            setNotice(message || null);
            data.reload();
          }}
        />
      )}
    </Page>
  );
}
