import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEvents } from "../../context/EventsContext";
import { whatsappLink } from "../../services/agency";
import { analyticsSessionId, cachedChatConfig, fetchFeaturedOffers, loadChatConfig, prefilledText, refCode, registerRef } from "../../services/chatPublic";
import { useAgency } from "../../services/useAgency";
import HeroSearch from "../HeroSearch";
import { useLocale } from "../i18n";
import MediaImg from "../MediaImg";
import { packagePath } from "../seo";
import { cardInitial, cardMeta, conciergeSettings, featuredFallbackCards, formatDh, isInternalHref, selectionCards } from "./concierge";
import { closeConcierge, openConcierge, queueAction, setHeroInView, undockConcierge, useConcierge } from "./conciergeStore";
import "./concierge.css";

// Conversation du bloc (ordinateur) : même panneau que le lanceur, chargé au premier message.
const ChatPanel = lazy(() => import("../chat/ChatPanel.jsx"));

/** Bloc en deux colonnes (conversation + sélection) : la conversation y reste ; sinon panneau / plein écran. */
const DOCK_MQ = "(min-width: 1024px)";
const dockFor = () => (typeof window !== "undefined" && window.matchMedia?.(DOCK_MQ).matches ? "hero" : "panel");

const ARROW = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/** Après le premier affichage (temps mort du navigateur), jamais sur le chemin critique. */
function whenIdle(fn) {
  if (window.requestIdleCallback) {
    const id = window.requestIdleCallback(fn, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 2500);
  return () => clearTimeout(id);
}

/** Réglages publics du chat : mémorisés s'ils existent, sinon lus au repos. */
function useChatConfigLite() {
  const [config, setConfig] = useState(() => cachedChatConfig());
  useEffect(() => {
    if (config) return undefined;
    let alive = true;
    const cancel = whenIdle(() => loadChatConfig().then((c) => alive && setConfig(c)));
    return () => {
      alive = false;
      cancel();
    };
  }, [config]);
  return config;
}

/** Sélection du serveur avant toute question (GET /v1/chat/featured-offers) ; null si absente ou en erreur. */
function useFeaturedOffers(enabled) {
  const [cards, setCards] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const cancel = whenIdle(() =>
      fetchFeaturedOffers()
        .then((res) => alive && setCards(Array.isArray(res?.cards) ? res.cards : []))
        .catch(() => alive && setCards([])),
    );
    return () => {
      alive = false;
      cancel();
    };
  }, [enabled]);
  return cards;
}

function ModeSwitch({ mode, onChange, t }) {
  return (
    <div className="mk-cg-switch" role="group" aria-label={t("cg_mode_label")}>
      <button type="button" aria-pressed={mode === "search"} onClick={() => onChange("search")}>{t("cg_mode_search")}</button>
      <button type="button" aria-pressed={mode === "assistant"} onClick={() => onChange("assistant")}>{t("cg_mode_assistant")}</button>
    </div>
  );
}

/** Avatar : image réglée au dashboard, sinon le logo de la marque (pas de mascotte). */
function Avatar({ url }) {
  const [broken, setBroken] = useState(false);
  const photo = url && !broken;
  return (
    <span className="mk-cg-avatar" aria-hidden="true">
      <img src={photo ? url : "/logo-symbole-w96.webp"} alt="" width="44" height="44" className={photo ? "is-photo" : "is-logo"} onError={() => setBroken(true)} />
    </span>
  );
}

/**
 * Bloc de l'accueil sous le hero : Concierge (état 1 : accueil, puces
 * d'inspiration, champ libre, sélection de voyages) ou, au choix du visiteur,
 * la recherche classique. Aucune session ni reCAPTCHA avant la première
 * action : une puce ou un message ouvre le panneau du chat et y est envoyé.
 * Chat fermé dans le dashboard : recherche classique seule.
 */
export default function HeroConcierge({ destinations, heroSlides, homeCards }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const { track, flush } = useEvents();
  const config = useChatConfigLite();
  const available = config ? config.enabled !== false : true; // optimiste tant que les réglages ne sont pas lus
  const [mode, setMode] = useState("search"); // recherche par défaut, l'agent IA au choix du visiteur
  const showAssistant = available && mode === "assistant";
  const featured = useFeaturedOffers(showAssistant);
  const { open, dock, cards: conversation } = useConcierge();
  const inlineChat = showAssistant && open && dock === "hero";
  const agency = useAgency();
  const [code] = useState(() => refCode());
  const waHref = whatsappLink(agency, prefilledText({ code }));
  const onWhatsapp = () => registerRef({ code, packageId: null, sessionId: analyticsSessionId(), page: window.location.pathname, departure: null, pax: null });
  const [text, setText] = useState("");
  const inputRef = useRef(null);
  const sectionRef = useRef(null);
  const viewed = useRef(false);

  const concierge = conciergeSettings(config, locale);
  const fallback = useMemo(() => featuredFallbackCards(homeCards, packagePath, 3), [homeCards]);
  const selection = selectionCards({ conversation, featured, fallback, max: 3 });

  useEffect(() => {
    if (!showAssistant || viewed.current) return;
    viewed.current = true;
    track({ event: "chat", category: "chat", action: "concierge_view", label: "accueil" });
  }, [showAssistant, track]);

  // Barre visible à l'écran : la pastille flottante du lanceur s'efface.
  useEffect(() => {
    const el = sectionRef.current;
    if (!showAssistant || !el || !window.IntersectionObserver) return undefined;
    const io = new IntersectionObserver(([e]) => setHeroInView(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => {
      io.disconnect();
      setHeroInView(false);
    };
  }, [showAssistant]);

  // Départ de l'accueil (clic sur un voyage…) : la conversation passe dans le panneau.
  useEffect(() => () => undockConcierge(), []);

  const changeMode = (next) => {
    if (next === mode) return;
    setMode(next);
    track({ event: "chat", category: "chat", action: next === "search" ? "mode_classic" : "mode_assistant", label: "accueil" });
  };

  /**
   * Première action : ouvre la conversation avec ce message — dans le bloc sur
   * ordinateur, en panneau sur mobile — ou l'alimente si elle est déjà ouverte.
   */
  const start = (action, kind, focusBack) => {
    if (open) queueAction(action);
    else openConcierge({ action, focusBack, dock: dockFor() });
    track({ event: "chat", category: "chat", action: kind === "chip" ? "chip" : "open", label: kind === "chip" ? `mood:${action.answer.value}` : "accueil", data: { from: "hero" } });
    flush?.();
  };

  const submit = (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) {
      inputRef.current?.focus();
      return;
    }
    setText("");
    start({ text: body }, "text", inputRef.current);
  };

  const chip = (o, e) => start({ text: o.label, answer: { slot: "mood", value: o.value } }, "chip", e.currentTarget);

  const openCard = (e, card) => {
    track({ event: "chat", category: "chat", action: "card_click", label: card.title, targetId: card.packageId, data: { where: "hero", source: selection.source } });
    if (!isInternalHref(card.href) || e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    navigate(card.href);
  };

  if (!showAssistant) {
    return (
      <HeroSearch
        destinations={destinations}
        heroSlides={heroSlides}
        top={available ? <ModeSwitch mode={mode} onChange={changeMode} t={t} /> : null}
      />
    );
  }

  return (
    <section ref={sectionRef} className={`mk-cg${selection.cards.length ? " has-sel" : ""}${inlineChat ? " is-chat" : ""}`} aria-label={t("cg_region")}>
      <ModeSwitch mode={mode} onChange={changeMode} t={t} />
      {inlineChat ? (
        <div className="mk-cg-main mk-cg-main--chat">
          <Suspense fallback={<div className="mk-cg-chat-wait" aria-busy="true" />}>
            <ChatPanel inline config={config} packageId={null} packageTitle={null} whatsappHref={waHref} onWhatsapp={onWhatsapp} onClose={closeConcierge} />
          </Suspense>
        </div>
      ) : (
      <div className="mk-cg-main">
        <div className="mk-cg-head">
          <Avatar url={concierge.avatarUrl} />
          <div className="mk-cg-id">
            <p className="mk-cg-name">{concierge.name}</p>
            <p className="mk-cg-sub">{t("cg_disclosure")}</p>
          </div>
        </div>

        <h2 className="mk-cg-hello">{t("cg_hello")}</h2>
        <p className="mk-cg-promise">{concierge.promise}</p>

        <form className="mk-cg-bar" onSubmit={submit} role="search">
          <input
            ref={inputRef}
            type="text"
            value={text}
            maxLength={1500}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("cg_placeholder")}
            aria-label={t("cg_placeholder")}
            enterKeyHint="send"
          />
          <button type="submit" aria-label={t("cg_send")}>{ARROW}</button>
        </form>

        <p className="mk-cg-label" id="mk-cg-insp">{t("cg_inspirations")}</p>
        <div className="mk-cg-chips" role="group" aria-labelledby="mk-cg-insp">
          {concierge.inspirations.map((o) => (
            <button key={o.value} type="button" onClick={(e) => chip(o, e)}>{o.label}</button>
          ))}
        </div>
      </div>
      )}

      {selection.cards.length > 0 && (
        <div className="mk-cg-sel">
          <div className="mk-cg-sel-head">
            <h2>{selection.source === "conversation" ? t("cg_selection_conv") : t("cg_selection")}</h2>
            <span className="mk-cg-count">{t(selection.cards.length === 1 ? "cg_count_one" : "cg_count").replace("{n}", String(selection.cards.length))}</span>
          </div>
          <ul className="mk-cg-cards">
            {selection.cards.map((c) => (
              <li key={c.packageId}>
                <a className="mk-cg-card" href={c.href} onClick={(e) => openCard(e, c)}>
                  <span className="mk-cg-card-img">
                    {c.image ? <MediaImg src={c.image} sizes="260px" alt="" loading="lazy" decoding="async" /> : <span className="mk-cg-card-ph" aria-hidden="true">{cardInitial(c.title)}</span>}
                    {c.budgetFit === "in" && <span className="mk-cg-fit">{t("cg_in_budget")}</span>}
                  </span>
                  <span className="mk-cg-card-body">
                    <b className="mk-cg-card-title">{c.title}</b>
                    {cardMeta(c) && <span className="mk-cg-card-meta">{cardMeta(c)}</span>}
                    <span className="mk-cg-card-foot">
                      {c.fromPrice ? (
                        <span className="mk-cg-card-price">
                          <small>{t("cg_from")}</small> {formatDh(c.fromPrice, locale)} <small>{t("cg_per")}</small>
                        </span>
                      ) : (
                        <span className="mk-cg-card-price"><small>{t("cg_view")}</small></span>
                      )}
                      <span className="mk-cg-card-go" aria-hidden="true">{ARROW}</span>
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <a className="mk-cg-all" href="/search" onClick={(e) => { e.preventDefault(); navigate("/search"); }}>
            {t("cg_all")} {ARROW}
          </a>
        </div>
      )}
    </section>
  );
}
