import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useEvents } from "../../context/EventsContext";
import {
  analyticsSessionId, awaitingReply, clientMsgId, fetchMessages, mergeMessages, openSession, pollInterval, readToken, saveToken, sendMessage, sendProfile,
  isRtlText, whatsappConsentBody,
} from "../../services/chatPublic";
import { RECAPTCHA_SITE_KEY } from "../../services/recaptcha";
import { useLocale } from "../i18n";
import MediaImg from "../MediaImg";
import WhatsAppConsent from "../WhatsAppConsent";
import {
  cardInitial, cardMeta, chipAnswer, conciergeSettings, formatDh, isFreshConversation, isInternalHref, lastConversationCards, normalizeCards, pageContext, pendingAsk, shortDay,
} from "../concierge/concierge";
import { setConversationCards, takePendingAction, useConcierge } from "../concierge/conciergeStore";
import { chatText } from "./chatI18n";
import "./chat.css";

/** reCAPTCHA v3, chargé seulement ici et seulement si l'API le demande. */
function captchaToken() {
  return new Promise((resolve) => {
    const run = () => {
      try {
        window.grecaptcha.ready(() => window.grecaptcha.execute(RECAPTCHA_SITE_KEY, { action: "chat" }).then(resolve, () => resolve(null)));
      } catch {
        resolve(null);
      }
    };
    if (window.grecaptcha?.execute) return run();
    const s = document.createElement("script");
    s.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(RECAPTCHA_SITE_KEY)}`;
    s.async = true;
    s.onload = run;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
    setTimeout(() => resolve(null), 10_000);
  });
}

const URL_SPLIT = /(https?:\/\/[^\s<>"')\]]+)/g;

/** Texte d'un message avec ses liens cliquables (jamais de HTML interprété). */
function Rich({ text }) {
  return String(text || "")
    .split(URL_SPLIT)
    .map((part, i) =>
      /^https?:\/\//.test(part) ? (
        <a key={i} href={part.replace(/[.,;:!?]+$/, "")} target="_blank" rel="noopener noreferrer">{part}</a>
      ) : (
        <span key={i}>{part}</span>
      ),
    );
}

const SEND_ICON = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

const isSheet = () => typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;

/** Avatar du Concierge : image réglée au dashboard, sinon le logo de la marque. */
export function ConciergeAvatar({ url, className }) {
  const [broken, setBroken] = useState(false);
  const src = url && !broken ? url : "/logo-symbole-w96.webp";
  return (
    <span className={className} aria-hidden="true">
      <img src={src} alt="" width="40" height="40" onError={() => setBroken(true)} className={url && !broken ? "is-photo" : "is-logo"} />
    </span>
  );
}

/** Carte d'offre (données du serveur) : photo, titre, départs, prix « dès », deux vrais liens. */
function OfferCard({ card, t, locale, index, onOpen }) {
  const meta = cardMeta(card);
  const id = `fmt-card-${card.packageId}-${index}`;
  return (
    <li className="fmt-card" style={{ "--i": index }}>
      <article aria-labelledby={id}>
        <div className="fmt-card__media">
          {card.image ? (
            <MediaImg src={card.image} sizes="240px" alt="" loading="lazy" decoding="async" />
          ) : (
            <span className="fmt-card__ph" aria-hidden="true">{cardInitial(card.title)}</span>
          )}
          {card.budgetFit === "in" && <span className="fmt-card__fit">{t("inBudget")}</span>}
        </div>
        <div className="fmt-card__body">
          <h3 id={id}>{card.title}</h3>
          {meta && <p className="fmt-card__meta">{meta}</p>}
          {card.tagline && <p className="fmt-card__tag">{card.tagline}</p>}
          {card.nextDepartures.length > 0 && (
            <p className="fmt-card__deps">
              {t("departures")} {card.nextDepartures.map((d) => shortDay(d, locale)).join(", ")}
            </p>
          )}
          <p className="fmt-card__price">
            {card.fromPrice ? (
              <>
                {t("from")} <b>{formatDh(card.fromPrice, locale)}</b> {t("perPerson")}
              </>
            ) : (
              t("priceOnRequest")
            )}
          </p>
          <div className="fmt-card__cta">
            <a href={card.href} className="fmt-card__btn" onClick={(e) => onOpen(e, card, "view")}>{t("view")}</a>
            {card.bookHref && (
              <a href={card.bookHref} className="fmt-card__btn fmt-card__btn--primary" onClick={(e) => onOpen(e, card, "book")}>{t("book")}</a>
            )}
          </div>
        </div>
      </article>
    </li>
  );
}

/**
 * Panneau du Concierge (chat du site, Assistant Asfari) : session anonyme (jeton
 * dans localStorage), messages, puces (questions du brief), cartes d'offres
 * construites par le serveur, relais par un conseiller, coordonnées
 * facultatives, suite sur WhatsApp. Ouvert depuis la barre de l'accueil ou le
 * lanceur ; la première action du visiteur (puce ou texte) est envoyée dès que
 * la session est ouverte. Réponses par sondage : toutes les 2,5 s quand une
 * réponse est attendue, toutes les 8 s sinon, arrêt quand le panneau est fermé
 * ou l'onglet caché.
 *
 * `inline` : conversation affichée dans le bloc de l'accueil (ordinateur) au
 * lieu du panneau flottant ; les cartes d'offres ne sont pas répétées dans le
 * fil (elles s'affichent dans la sélection à côté), Échap ne ferme rien.
 */
export default function ChatPanel({ config, packageId, packageTitle, whatsappHref, onWhatsapp, onClose, inline = false }) {
  const { locale, dir, t: siteT } = useLocale();
  const { track } = useEvents();
  const navigate = useNavigate();
  const concierge = conciergeSettings(config, locale);
  const t = chatText(locale, concierge.name);
  const { pending } = useConcierge();
  const [token, setToken] = useState(null);
  const [messages, setMessages] = useState([]);
  const [typing, setTyping] = useState(false);
  const [human, setHuman] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState("connecting"); // connecting | ready | closed | error
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(() => document.hidden);
  const [contact, setContact] = useState(null); // null | { name, phone, email, consent, sent, error }
  const [chosen, setChosen] = useState({}); // messageId → valeur de la puce choisie
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const panelRef = useRef(null);
  const seenCards = useRef(null); // messages à cartes déjà comptés (événement cards_shown)
  const label = packageTitle || "site";

  // Session : jeton existant ou nouveau visiteur.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const recaptchaToken = config?.recaptcha ? await captchaToken() : null;
        const res = await openSession({ token: readToken(), lang: locale, page: window.location.pathname, sessionId: analyticsSessionId(), recaptchaToken });
        if (!alive) return;
        saveToken(res.token);
        setToken(res.token);
        setMessages(mergeMessages([], res.messages));
        setTyping(!!res.typing);
        setHuman(!!res.awaitingHuman);
        setState("ready");
      } catch (e) {
        if (!alive) return;
        setState(e?.code === 503 ? "closed" : "error");
      }
    })();
    return () => {
      alive = false;
    };
    // Une session par ouverture du panneau.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onVis = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    const onKey = (e) => !inline && e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose, inline]);

  // Mobile : feuille plein écran à la hauteur visible (clavier ouvert), page figée derrière.
  useEffect(() => {
    if (inline || !isSheet()) return undefined;
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    const vv = window.visualViewport;
    const fit = () => {
      const el = panelRef.current;
      if (!el || !vv) return;
      el.style.setProperty("--fmt-vvh", `${Math.round(vv.height)}px`);
      el.style.setProperty("--fmt-vvtop", `${Math.round(vv.offsetTop)}px`);
    };
    fit();
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);
    return () => {
      root.style.overflow = prev;
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
    };
  }, [inline]);

  const lastId = [...messages].reverse().find((m) => !m.pending)?.id ?? null;
  const waiting = awaitingReply(messages);

  const poll = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetchMessages(token, lastId);
      setMessages((cur) => mergeMessages(cur, res.messages));
      setTyping(!!res.typing);
      setHuman(!!res.awaitingHuman);
    } catch (e) {
      if (e?.code === 401) {
        saveToken(null);
        setState("error");
      }
    }
  }, [token, lastId]);

  // Sondage (intervalle selon l'attente d'une réponse).
  useEffect(() => {
    const ms = pollInterval({ open: state === "ready", hidden, waiting, typing });
    if (!ms) return undefined;
    const id = setTimeout(poll, ms);
    return () => clearTimeout(id);
  }, [poll, state, hidden, waiting, typing, messages]);

  // Défilement vers le dernier message.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing, human]);

  useEffect(() => {
    if (state === "ready") inputRef.current?.focus();
  }, [state]);

  // Cartes : colonne « Votre sélection » de l'accueil + mesure (une fois par message, hors historique).
  useEffect(() => {
    setConversationCards(lastConversationCards(messages, 3));
    if (state !== "ready") return;
    const withCards = messages.filter((m) => m.from !== "visitor" && normalizeCards(m.cards).length);
    if (!seenCards.current) {
      seenCards.current = new Set(withCards.map((m) => m.id));
      return;
    }
    for (const m of withCards) {
      if (seenCards.current.has(m.id)) continue;
      seenCards.current.add(m.id);
      const cards = normalizeCards(m.cards);
      track({ event: "chat", category: "chat", action: "cards_shown", label: cards.map((c) => c.title).join(", ").slice(0, 120), targetId: packageId || null, data: { packageIds: cards.map((c) => c.packageId) } });
    }
  }, [messages, state, track, packageId]);

  /** Envoie un message (texte libre ou puce) avec le contexte de la page. */
  const deliver = useCallback(
    async ({ text: raw, answer = null, kind = "send" }, tok = token) => {
      const body = String(raw || "").trim();
      if (!body || !tok) return false;
      const id = clientMsgId();
      const temp = { id: `tmp-${id}`, from: "visitor", text: body, at: new Date().toISOString(), pending: true };
      setError("");
      setMessages((cur) => [...cur, temp]);
      track({ event: "chat", category: "chat", action: kind, label: answer ? `${answer.slot}:${answer.value}` : label, targetId: packageId || null });
      try {
        const res = await sendMessage(tok, body, id, { answer, context: pageContext(window.location.pathname, packageId) });
        // `reply` : réponse immédiate du Concierge à une puce (cartes, question suivante) ; dédoublonnée par id avec le sondage.
        setMessages((cur) => mergeMessages(cur.filter((m) => m.id !== temp.id), [res.message, res.reply].filter(Boolean)));
        setTyping(!res.reply && !!config?.assistant);
        return true;
      } catch (err) {
        setMessages((cur) => cur.filter((m) => m.id !== temp.id));
        setError(err?.code === 429 ? err.message : t("error"));
        return false;
      }
    },
    // t dépend seulement de la langue et du nom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, track, label, packageId, config?.assistant, locale],
  );

  // Première action du visiteur (barre de l'accueil, puce) : envoyée dès que la session est prête.
  useEffect(() => {
    if (state !== "ready" || !token || !pending) return;
    const action = takePendingAction();
    // Hors du rendu de l'effet (le message temporaire s'affiche au tour suivant).
    if (action) queueMicrotask(() => deliver({ text: action.text, answer: action.answer || null, kind: action.answer ? "chip" : "send" }, token));
  }, [state, token, pending, deliver]);

  const send = async (e) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText("");
    const ok = await deliver({ text: body });
    if (!ok) setText(body);
  };

  const pick = (slot, option, messageId) => {
    const answer = chipAnswer(slot, option);
    if (!answer || state !== "ready") return;
    setChosen((c) => ({ ...c, [messageId || "intro"]: option.value }));
    deliver({ text: option.label, answer, kind: "chip" });
  };

  const askAdvisor = () => {
    track({ event: "chat", category: "chat", action: "advisor", label });
    deliver({ text: t("advisorAsk"), kind: "send" });
    if (config?.askContact && !contact) setContact({ consent: {} });
  };

  const openCard = (e, card, kind) => {
    track({ event: "chat", category: "chat", action: kind === "book" ? "card_book" : "card_click", label: card.title, targetId: card.packageId, data: { where: "panel" } });
    const href = kind === "book" ? card.bookHref : card.href;
    if (!isInternalHref(href) || e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    navigate(href);
    // Réservation, ou mobile (la feuille couvre la page) : on referme ; sinon la conversation suit le client sur la fiche.
    if (kind === "book" || (!inline && isSheet())) onClose();
  };

  const submitContact = async (e) => {
    e.preventDefault();
    const c = contact || {};
    if (!c.phone?.trim() && !c.email?.trim()) return setContact({ ...c, error: t("needContact") });
    try {
      await sendProfile({ token, name: c.name || "", phone: c.phone || "", email: c.email || "", consent: whatsappConsentBody(siteT, c.consent) });
      track({ event: "chat", category: "chat", action: "profile", label });
      setContact({ ...c, sent: true, error: "" });
    } catch (err) {
      setContact({ ...c, error: err?.message || t("error") });
    }
  };

  const goWhatsapp = () => {
    track({ event: "chat", category: "chat", action: "whatsapp", label });
    onWhatsapp?.();
  };

  // Nom affiché seulement pour un conseiller (l'assistant est déjà dans l'en-tête).
  const who = (m) => (m.from === "human" ? m.author || t("advisor") : null);
  const ask = !waiting && !typing ? pendingAsk(messages) : null;
  const fresh = state === "ready" && isFreshConversation(messages) && !pending;
  const ready = state === "ready";

  return (
    <section
      ref={panelRef}
      className={`fmt-chat${inline ? " fmt-chat--inline" : ""}`}
      dir={dir}
      role={inline ? "region" : "dialog"}
      aria-modal={!inline && isSheet() ? "true" : undefined}
      aria-labelledby="fmt-chat-name"
      lang={locale}
    >
      <header className="fmt-chat__head">
        <ConciergeAvatar url={concierge.avatarUrl} className="fmt-chat__avatar" />
        <div className="fmt-chat__id">
          <b id="fmt-chat-name">{concierge.name}</b>
          <small>{t("subtitle")}</small>
        </div>
        <button type="button" className="fmt-chat__x" onClick={onClose} aria-label={t("close")}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <p className="fmt-chat__note">{t("privacy")}</p>

      <div className="fmt-chat__list" ref={listRef} aria-live="polite" aria-relevant="additions">
        {state === "connecting" && <p className="fmt-chat__msg fmt-chat__msg--system">{t("connecting")}</p>}
        {state === "closed" && <p className="fmt-chat__msg fmt-chat__msg--system">{t("closed")}</p>}
        {state === "error" && <p className="fmt-chat__msg fmt-chat__msg--system">{t("error")}</p>}
        {messages.map((m) => {
          const cards = m.from !== "visitor" ? normalizeCards(m.cards) : [];
          return (
            <div key={m.id} className={`fmt-chat__item fmt-chat__item--${m.from}`}>
              {String(m.text || "").trim() && (
                <div className={`fmt-chat__msg fmt-chat__msg--${m.from}${m.pending ? " is-pending" : ""}`} dir={isRtlText(m.text) ? "rtl" : "auto"}>
                  {who(m) && <span className="fmt-chat__who">{who(m)}</span>}
                  <Rich text={m.text} />
                </div>
              )}
              {cards.length > 0 && inline && <p className="fmt-chat__beside">{t("offersBeside")}</p>}
              {cards.length > 0 && !inline && (
                <ul className="fmt-cards" aria-label={t("offers")}>
                  {cards.map((c, i) => <OfferCard key={c.packageId} card={c} t={t} locale={locale} index={i} onOpen={openCard} />)}
                </ul>
              )}
            </div>
          );
        })}

        {fresh && (
          <div className="fmt-chat__intro">
            <p className="fmt-chat__hello">{t("hello")}</p>
            <p className="fmt-chat__promise">{concierge.promise}</p>
            <p className="fmt-chat__label" id="fmt-chat-insp">{t("inspirations")}</p>
            <div className="fmt-chips" role="group" aria-labelledby="fmt-chat-insp">
              {concierge.inspirations.map((o) => (
                <button key={o.value} type="button" className="fmt-chip" aria-pressed={chosen.intro === o.value} onClick={() => pick("mood", o, "intro")}>{o.label}</button>
              ))}
            </div>
          </div>
        )}

        {ask && (
          <div className="fmt-chips" role="group" aria-label={ask.question || t("answers")}>
            {ask.options.map((o) => (
              <button key={o.value} type="button" className="fmt-chip" aria-pressed={chosen[ask.messageId] === o.value} disabled={!ready} onClick={() => pick(ask.slot, o, ask.messageId)}>{o.label}</button>
            ))}
          </div>
        )}

        {typing && !human && (
          <div className="fmt-chat__typing">
            <span className="fmt-chat__dots" aria-hidden="true"><i /><i /><i /></span>
            {t("typing")}
          </div>
        )}
      </div>

      {ready && (human || !config?.assistant) && <p className="fmt-chat__banner">{human ? t("human") : t("noAssistant")}</p>}

      {contact && (
        <form className="fmt-chat__contact" onSubmit={submitContact}>
          {contact.sent ? (
            <p style={{ margin: 0 }}>{t("saved")}</p>
          ) : (
            <>
              <h4>{t("contactTitle")}</h4>
              <input type="text" placeholder={t("name")} aria-label={t("name")} value={contact.name || ""} onChange={(e) => setContact({ ...contact, name: e.target.value })} autoComplete="name" />
              <input type="tel" placeholder={t("phone")} aria-label={t("phone")} value={contact.phone || ""} onChange={(e) => setContact({ ...contact, phone: e.target.value })} autoComplete="tel" />
              <input type="email" placeholder={t("email")} aria-label={t("email")} value={contact.email || ""} onChange={(e) => setContact({ ...contact, email: e.target.value })} autoComplete="email" />
              <WhatsAppConsent value={contact.consent} onChange={(consent) => setContact({ ...contact, consent })} />
              {contact.error && <p className="fmt-chat__err">{contact.error}</p>}
              <div className="fmt-chat__row">
                <button type="button" className="fmt-chat__chip" onClick={() => setContact(null)}>{t("cancel")}</button>
                <button type="submit" className="fmt-chat__chip fmt-chat__chip--ink">{t("save")}</button>
              </div>
            </>
          )}
        </form>
      )}

      {error && <p className="fmt-chat__err" style={{ padding: "0 16px" }}>{error}</p>}
      <form className="fmt-chat__form" onSubmit={send}>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          maxLength={1500}
          placeholder={t("placeholder")}
          disabled={!ready}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) send(e);
          }}
          aria-label={t("placeholder")}
        />
        <button type="submit" className="fmt-chat__send" disabled={!ready || !text.trim()} aria-label={t("send")}>{SEND_ICON}</button>
      </form>

      <div className="fmt-chat__actions">
        <button type="button" className="fmt-chat__chip" onClick={askAdvisor} disabled={!ready || human}>{t("advisorBtn")}</button>
        {whatsappHref && (
          <a className="fmt-chat__chip fmt-chat__chip--wa" href={whatsappHref} target="_blank" rel="noreferrer" onClick={goWhatsapp} data-track-label="Chat du site — WhatsApp">
            {t("whatsapp")}
          </a>
        )}
        {config?.askContact && ready && !contact && (
          <button type="button" className="fmt-chat__chip" onClick={() => setContact({ consent: {} })}>{t("contact")}</button>
        )}
      </div>
    </section>
  );
}
