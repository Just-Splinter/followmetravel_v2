import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { LEGACY } from "../../components/adminNav";
import { Card, Loading, Page, ErrorNote } from "../../components/ops/OpsUI";
import { useAuth } from "../../context/AuthContext";
import { isAdmin as isAdminUser } from "../../services/roles";
import { getAiSettings, getOverview, isUnavailable, whatsappSetup } from "../../services/whatsapp";
import { Unavailable } from "../social/SocialShared";
import WaSetup from "./WaSetup";
import WaInbox from "./WaInbox";
import WaAutomationsTab from "./WaAutomationsTab";
import WaTemplatesTab from "./WaTemplatesTab";
import WaAgentTab from "./WaAgentTab";
import WaContactsTab from "./WaContactsTab";
import WaStatsTab from "./WaStatsTab";
import "../social/social.css";
import "./whatsapp.css";

const TABS = [
  { key: "inbox", label: "Boîte de réception", Comp: WaInbox },
  { key: "automatisations", label: "Automatisations", Comp: WaAutomationsTab },
  { key: "templates", label: "Modèles", Comp: WaTemplatesTab },
  { key: "agent", label: "Agent", Comp: WaAgentTab, admin: true },
  { key: "contacts", label: "Contacts & consentements", Comp: WaContactsTab },
  { key: "stats", label: "Statistiques", Comp: WaStatsTab },
];

const META_KEY = "fmt-wa-meta-verified";
const readMeta = () => {
  try {
    return localStorage.getItem(META_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * Dashboard → WhatsApp (admin + conseiller) : inbox des conversations
 * WhatsApp et du chat du site, avec les réponses proposées par l'assistant
 * (validées par un conseiller), notifications automatiques, modèles Meta,
 * réglages de l'agent, consentements et statistiques. Onglet dans l'URL
 * (?tab=templates), conversation ouverte par ?c=<id> (notifications push).
 */
const SUBTITLE = "Conversations WhatsApp et du chat du site au même endroit. L'assistant Assistant Asfari prépare les réponses (prix et dates vérifiés par le système) ; un conseiller valide chaque réponse WhatsApp.";

/**
 * `only` : onglets de cette place (Admin : boîte, contacts, statistiques ; Console : connexion,
 * modèles, agent — voir TABS_OF dans adminNav). `setup` : liste de mise en route (Console).
 */
export default function WhatsAppPage({ only = null, title = "WhatsApp et chat", subtitle = SUBTITLE, setup = true }) {
  const { user } = useAuth() || {};
  const isAdmin = isAdminUser(user);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tabs = useMemo(() => TABS.filter((t) => (!t.admin || isAdmin) && (!only || only.includes(t.key))), [isAdmin, only]);
  const tab = tabs.find((t) => t.key === params.get("tab")) || tabs[0];
  const [state, setState] = useState({ status: "loading", overview: null, error: null });
  const [reloadKey, setReloadKey] = useState(0);
  const [aiConfigured, setAiConfigured] = useState(null);
  const [metaVerified, setMetaVerified] = useState(readMeta);
  const reload = useCallback(() => setReloadKey((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    getOverview()
      .then((overview) => alive && setState({ status: "ready", overview, error: null }))
      .catch((e) => alive && setState({ status: isUnavailable(e) ? "unavailable" : "error", overview: null, error: e }));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  // Clé du fournisseur de l'agent (Paramètres → Intégrations), admin seulement.
  useEffect(() => {
    if (!isAdmin) return undefined;
    let alive = true;
    getAiSettings()
      .then((res) => {
        const f = (res?.features || []).find((x) => x.key === "whatsappAgent");
        const p = f && (res?.providers || []).find((x) => x.name === f.provider);
        if (alive) setAiConfigured(f ? !!p?.configured : null);
      })
      .catch(() => alive && setAiConfigured(null));
    return () => {
      alive = false;
    };
  }, [isAdmin, reloadKey]);

  const select = useCallback(
    (key) =>
      setParams((p) => {
        if (key === tabs[0].key) p.delete("tab");
        else p.set("tab", key);
        return p;
      }, { replace: true }),
    [setParams, tabs],
  );

  const steps = useMemo(() => (state.overview ? whatsappSetup({ overview: state.overview, aiConfigured, metaVerified }) : []), [state.overview, aiConfigured, metaVerified]);

  const goStep = (s) => {
    if (s.key === "meta") {
      const v = !metaVerified;
      try {
        localStorage.setItem(META_KEY, v ? "1" : "0");
      } catch {
        /* simple confort */
      }
      setMetaVerified(v);
      return;
    }
    if (s.action.href) return navigate(s.action.href);
    if (s.action.tab && tabs.some((t) => t.key === s.action.tab)) select(s.action.tab);
    // Onglet rangé dans l'autre mode (Console ↔ Admin) : on y va.
    else if (s.action.tab && LEGACY.whatsapp[s.action.tab]) return navigate(`${LEGACY.whatsapp[s.action.tab]}?tab=${s.action.tab}`);
    if (s.action.anchor) setTimeout(() => document.getElementById(s.action.anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  };

  const onKeyDown = (e) => {
    const i = tabs.indexOf(tab);
    const next = e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length] : e.key === "ArrowLeft" ? tabs[(i + tabs.length - 1) % tabs.length] : null;
    if (!next) return;
    e.preventDefault();
    select(next.key);
    document.getElementById(`wa-tab-${next.key}`)?.focus();
  };
  const Comp = tab.Comp;

  return (
    <Page
      title={title}
      subtitle={subtitle}
    >
      {state.status === "loading" && <Card flush><Loading variant="list" rows={6} /></Card>}
      {state.status === "unavailable" && <Unavailable>Le module WhatsApp sera disponible après le déploiement de l'API (migration 013).</Unavailable>}
      {state.status === "error" && <ErrorNote error={state.error} />}
      {state.status === "ready" && (
        <>
          {isAdmin && setup && <WaSetup steps={steps} onGo={goStep} />}
          {tabs.length > 1 && (
          <div className="res-tabs wa-tabs" role="tablist" aria-label="Sections WhatsApp" onKeyDown={onKeyDown}>
            {tabs.map((t) => (
              <button
                key={t.key}
                id={`wa-tab-${t.key}`}
                type="button"
                role="tab"
                aria-selected={t.key === tab.key}
                aria-controls="wa-panel"
                tabIndex={t.key === tab.key ? 0 : -1}
                className={`res-tab ${t.key === tab.key ? "active" : ""}`}
                onClick={() => select(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>
          )}
          <div id="wa-panel" role="tabpanel" aria-labelledby={`wa-tab-${tab.key}`} className="wa-panel">
            <Comp key={tab.key} overview={state.overview} isAdmin={isAdmin} userId={user?.$id || null} reload={reload} />
          </div>
        </>
      )}
    </Page>
  );
}
