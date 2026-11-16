import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from "react";
import { useEvents } from "../context/EventsContext";
import { whatsappLink } from "../services/agency";
import { analyticsSessionId, loadChatConfig, prefilledText, refCode, registerRef } from "../services/chatPublic";
import { useAgency } from "../services/useAgency";
import { useLocale } from "./i18n";

// Panneau du chat : chargé seulement quand le visiteur ouvre le chat (jamais
// dans le bundle d'entrée — voir src/styles/publicPages.js).
const ChatPanel = lazy(() => import("./chat/ChatPanel.jsx"));

const STYLE = {
  // --mk-wa-bottom : relevé au-dessus de la barre d'onglets mobile (marketing.css).
  position: "fixed", right: 20, bottom: "var(--mk-wa-bottom, 20px)", zIndex: 900, display: "flex", alignItems: "center", gap: 10,
  background: "#25D366", color: "#fff", borderRadius: 999, padding: "12px 18px 12px 14px",
  boxShadow: "0 10px 28px rgba(37,211,102,.35), 0 2px 6px rgba(0,0,0,.15)", fontWeight: 700, fontSize: 14,
  textDecoration: "none", fontFamily: "inherit", border: 0, cursor: "pointer",
};
const LAUNCHER = { ...STYLE, background: "#1f1a14", boxShadow: "0 10px 28px rgba(31,26,20,.3), 0 2px 6px rgba(0,0,0,.15)" };
const MENU = {
  position: "fixed", right: 20, bottom: "calc(var(--mk-wa-bottom, 20px) + 60px)", zIndex: 901, display: "grid", gap: 8,
  background: "#fff", borderRadius: 16, padding: 8, boxShadow: "0 16px 40px rgba(0,0,0,.18)", minWidth: 230,
};
const ITEM = { display: "flex", alignItems: "center", gap: 10, padding: "11px 14px", borderRadius: 12, border: 0, background: "#f6f1ea", color: "#1f1a14", fontWeight: 600, fontSize: 14, textDecoration: "none", cursor: "pointer", fontFamily: "inherit", textAlign: "start" };

const WA_ICON = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.48.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.28.17-1.41-.07-.13-.27-.2-.57-.35M12.05 21.5h-.01a9.5 9.5 0 0 1-4.84-1.33l-.35-.2-3.6.94.96-3.5-.23-.36a9.46 9.46 0 0 1-1.45-5.05c0-5.24 4.27-9.5 9.52-9.5a9.46 9.46 0 0 1 6.73 2.79 9.43 9.43 0 0 1 2.78 6.72c0 5.25-4.27 9.5-9.51 9.5m8.1-17.6A11.37 11.37 0 0 0 12.05.5C5.73.5.59 5.64.59 11.96c0 2.02.53 3.99 1.53 5.73L.5 23.5l5.94-1.56a11.44 11.44 0 0 0 5.6 1.43h.01c6.32 0 11.46-5.14 11.46-11.46 0-3.06-1.19-5.94-3.36-8.1" />
  </svg>
);
const CHAT_ICON = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </svg>
);

/* Un bouton contextuel (page voyage) masque le bouton général du site : un seul lanceur à l'écran. */
let contextual = 0;
const listeners = new Set();
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const setContextual = (delta) => {
  contextual += delta;
  listeners.forEach((fn) => fn());
};

/** Réglages du chat lus après le premier affichage (temps mort du navigateur) : rien sur le chemin critique. */
function useChatConfig() {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    let alive = true;
    const run = () => loadChatConfig().then((c) => alive && setConfig(c));
    const idle = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 2500);
    return () => {
      alive = false;
      if (window.cancelIdleCallback && window.requestIdleCallback) window.cancelIdleCallback(idle);
      else clearTimeout(idle);
    };
  }, []);
  return config;
}

/**
 * Bouton flottant du site — WhatsApp (principal canal de vente au Maroc) et,
 * quand il est ouvert dans le dashboard, le chat du site (FollowmeAgent) :
 * un seul lanceur qui propose « Chat » et « WhatsApp ». Le message WhatsApp
 * est pré-rempli avec le voyage consulté et un code [ref:…] qui relie la
 * conversation au voyage et à la visite.
 */
export default function WhatsAppButton({ packageTitle, packageId, departure, pax }) {
  const agency = useAgency();
  const { t } = useLocale();
  const { track, flush } = useEvents();
  const config = useChatConfig();
  const [code] = useState(() => refCode());
  const [menu, setMenu] = useState(false);
  const [chat, setChat] = useState(false);
  const isContextual = !!packageTitle;
  const others = useSyncExternalStore(subscribe, () => contextual, () => 0);

  useEffect(() => {
    if (!isContextual) return undefined;
    setContextual(1);
    return () => setContextual(-1);
  }, [isContextual]);

  const href = whatsappLink(agency, prefilledText({ packageTitle, departure, pax, code }));
  if (!isContextual && others > 0) return null;
  if (!href && !config?.enabled) return null;

  const onWhatsapp = () => {
    registerRef({ code, packageId: packageId || null, sessionId: analyticsSessionId(), page: window.location.pathname, departure: departure || null, pax: pax || null });
    setMenu(false);
  };
  const label = packageTitle ? `Bouton flottant — ${packageTitle}` : "Bouton flottant";

  if (!config?.enabled) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        style={STYLE}
        aria-label="Discuter avec un conseiller sur WhatsApp"
        onClick={onWhatsapp}
        // Suivi automatique des liens WhatsApp (EventsContext) : ce libellé précise le contexte.
        data-track-label={label}
      >
        {WA_ICON}
        <span className="mk-wa-label">WhatsApp</span>
      </a>
    );
  }

  const openChat = () => {
    setMenu(false);
    setChat(true);
    track({ event: "chat", category: "chat", action: "open", label: packageTitle || "site", targetId: packageId || null });
    flush?.();
  };

  return (
    <>
      {!chat && (
        <button type="button" style={LAUNCHER} aria-expanded={menu} aria-label={t("chat_open")} onClick={() => setMenu((m) => !m)}>
          {menu ? <span aria-hidden="true" style={{ fontSize: 20, lineHeight: 1, width: 22, textAlign: "center" }}>×</span> : CHAT_ICON}
          <span className="mk-wa-label">{menu ? t("chat_close") : t("chat_open")}</span>
        </button>
      )}
      {menu && !chat && (
        <div style={MENU} role="menu">
          <button type="button" role="menuitem" style={ITEM} onClick={openChat}>
            {CHAT_ICON}
            {t("chat_menu_chat")}
          </button>
          {href && (
            <a role="menuitem" style={{ ...ITEM, background: "#25D366", color: "#fff" }} href={href} target="_blank" rel="noreferrer" onClick={onWhatsapp} data-track-label={label}>
              {WA_ICON}
              {t("chat_menu_wa")}
            </a>
          )}
        </div>
      )}
      {chat && (
        <Suspense fallback={null}>
          <ChatPanel config={config} packageId={packageId || null} packageTitle={packageTitle || null} whatsappHref={href} onWhatsapp={onWhatsapp} onClose={() => setChat(false)} />
        </Suspense>
      )}
    </>
  );
}
