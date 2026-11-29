import { Suspense, lazy, useEffect, useState } from "react";
import { useEvents } from "../context/EventsContext";
import { whatsappLink } from "../services/agency";
import { analyticsSessionId, loadChatConfig, prefilledText, refCode, registerRef } from "../services/chatPublic";
import { useAgency } from "../services/useAgency";
import { closeConcierge, openConcierge, useConcierge, useConciergePage } from "./concierge/conciergeStore";
import { useLocale } from "./i18n";

// Panneau du chat : chargé seulement quand le visiteur ouvre le Concierge (jamais
// dans le bundle d'entrée — voir src/styles/publicPages.js).
const ChatPanel = lazy(() => import("./chat/ChatPanel.jsx"));

const BASE = {
  // --mk-wa-bottom : relevé au-dessus de la barre d'onglets mobile (marketing.css).
  position: "fixed", insetInlineEnd: 20, bottom: "var(--mk-wa-bottom, 20px)", zIndex: 900, display: "flex", alignItems: "center", gap: 10,
  borderRadius: 999, padding: "12px 18px 12px 14px", fontWeight: 600, fontSize: 14, textDecoration: "none",
  fontFamily: "\"Instrument Sans\", \"Helvetica Neue\", sans-serif", border: 0, cursor: "pointer", minHeight: 48,
};
// Repli quand le chat est fermé : WhatsApp, vert foncé (texte blanc lisible).
const WA_STYLE = { ...BASE, background: "#128C4A", color: "#fff", boxShadow: "0 10px 28px rgba(18,140,74,.3), 0 2px 6px rgba(0,0,0,.15)" };
// Concierge : pastille encre, icône sur pastille or (charte).
const LAUNCHER = { ...BASE, background: "#1B1713", color: "#fff", padding: "8px 18px 8px 8px", boxShadow: "0 10px 28px rgba(27,23,19,.3), 0 2px 6px rgba(0,0,0,.15)" };
const ICON_DOT = { width: 34, height: 34, borderRadius: "50%", background: "#c9a227", color: "#1B1713", display: "grid", placeItems: "center", flex: "none" };

const WA_ICON = (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.48.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.28.17-1.41-.07-.13-.27-.2-.57-.35M12.05 21.5h-.01a9.5 9.5 0 0 1-4.84-1.33l-.35-.2-3.6.94.96-3.5-.23-.36a9.46 9.46 0 0 1-1.45-5.05c0-5.24 4.27-9.5 9.52-9.5a9.46 9.46 0 0 1 6.73 2.79 9.43 9.43 0 0 1 2.78 6.72c0 5.25-4.27 9.5-9.51 9.5m8.1-17.6A11.37 11.37 0 0 0 12.05.5C5.73.5.59 5.64.59 11.96c0 2.02.53 3.99 1.53 5.73L.5 23.5l5.94-1.56a11.44 11.44 0 0 0 5.6 1.43h.01c6.32 0 11.46-5.14 11.46-11.46 0-3.06-1.19-5.94-3.36-8.1" />
  </svg>
);
const CHAT_ICON = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </svg>
);

/**
 * Réglages du chat lus après le premier affichage (temps mort du navigateur) :
 * rien sur le chemin critique — sauf si le visiteur ouvre le Concierge avant.
 */
function useChatConfig(wanted) {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    let alive = true;
    const run = () => loadChatConfig().then((c) => alive && setConfig(c));
    if (wanted) {
      run();
      return () => {
        alive = false;
      };
    }
    const idle = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 2500);
    return () => {
      alive = false;
      if (window.cancelIdleCallback && window.requestIdleCallback) window.cancelIdleCallback(idle);
      else clearTimeout(idle);
    };
  }, [wanted]);
  return config;
}

/**
 * Entrée unique du Concierge (Assistant Asfari) : pastille « Discutez avec nous »
 * qui ouvre le panneau (même conversation, même jeton que la barre de
 * l'accueil). Montée dans PublicShell et, avec le voyage consulté, par la fiche
 * voyage (hors PublicShell) : l'état ouvert/fermé est partagé, la conversation
 * suit le visiteur d'une page à l'autre. WhatsApp reste dans le panneau
 * (« Continuer sur WhatsApp », code [ref:…] qui relie la conversation au voyage
 * et à la visite). Chat fermé dans le dashboard : bouton WhatsApp seul.
 */
export default function WhatsAppButton({ packageTitle, packageId, departure, pax }) {
  useConciergePage({ packageId, packageTitle });
  const { page } = useConcierge();
  // Un seul lanceur à l'écran : l'instance d'une fiche voyage prime sur celle du site.
  if (!packageTitle && !packageId && page.packageId) return null;
  return <ConciergeLauncher departure={departure} pax={pax} />;
}

function ConciergeLauncher({ departure, pax }) {
  const agency = useAgency();
  const { t } = useLocale();
  const { track, flush } = useEvents();
  const { open, dock, page, heroInView } = useConcierge();
  const config = useChatConfig(open);
  const [code] = useState(() => refCode());
  const { packageTitle, packageId } = page;

  const href = whatsappLink(agency, prefilledText({ packageTitle, departure, pax, code }));

  const onWhatsapp = () => {
    registerRef({ code, packageId: packageId || null, sessionId: analyticsSessionId(), page: window.location.pathname, departure: departure || null, pax: pax || null });
  };
  const label = packageTitle ? `Bouton flottant — ${packageTitle}` : "Bouton flottant";

  // Conversation dans le bloc de l'accueil (ordinateur) : pas de panneau par-dessus.
  // Bloc sorti de l'écran : la pastille reste, et reprend la même conversation en panneau.
  const inHero = open && dock === "hero";
  if (inHero && heroInView) return null;

  // Ouvert depuis la barre de l'accueil : le panneau s'affiche même si les réglages ne sont pas encore lus
  // (chat fermé → le panneau le dit et propose WhatsApp).
  if (open && !inHero) {
    return (
      <Suspense fallback={null}>
        <ChatPanel config={config} packageId={packageId || null} packageTitle={packageTitle || null} whatsappHref={href} onWhatsapp={onWhatsapp} onClose={closeConcierge} />
      </Suspense>
    );
  }

  // Barre de l'accueil visible : elle est l'entrée du Concierge, pas de seconde pastille par-dessus.
  if (heroInView) return null;

  if (!config?.enabled) {
    if (!href) return null;
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="mk-wa-float"
        style={WA_STYLE}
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

  const openChat = (e) => {
    openConcierge({ focusBack: e.currentTarget });
    track({ event: "chat", category: "chat", action: "open", label: packageTitle || "site", targetId: packageId || null, data: { from: "launcher" } });
    flush?.();
  };

  return (
    <button type="button" className="mk-cg-launcher" style={LAUNCHER} aria-haspopup="dialog" aria-label={t("chat_open")} onClick={openChat}>
      <span style={ICON_DOT}>{CHAT_ICON}</span>
      <span className="mk-wa-label">{t("chat_open")}</span>
    </button>
  );
}
