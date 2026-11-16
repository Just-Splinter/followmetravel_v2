import { useCallback, useEffect, useRef, useState } from "react";
import { useEvents } from "../../context/EventsContext";
import {
  analyticsSessionId, awaitingReply, clientMsgId, fetchMessages, mergeMessages, openSession, pollInterval, readToken, saveToken, sendMessage, sendProfile,
  isRtlText, whatsappConsentBody,
} from "../../services/chatPublic";
import { RECAPTCHA_SITE_KEY } from "../../services/recaptcha";
import { useLocale } from "../i18n";
import WhatsAppConsent from "../WhatsAppConsent";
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

/**
 * Panneau du chat du site : session anonyme (jeton dans localStorage),
 * messages, « en train d'écrire », relais par un conseiller, coordonnées
 * facultatives (prospect + consentements WhatsApp), suite sur WhatsApp.
 * Réponses par sondage : toutes les 2,5 s quand une réponse est attendue,
 * toutes les 8 s sinon, arrêt quand le panneau est fermé ou l'onglet caché.
 */
export default function ChatPanel({ config, packageId, packageTitle, whatsappHref, onWhatsapp, onClose }) {
  const { locale, dir, t: siteT } = useLocale();
  const { track } = useEvents();
  const t = chatText(locale, config?.name);
  const [token, setToken] = useState(null);
  const [messages, setMessages] = useState([]);
  const [typing, setTyping] = useState(false);
  const [human, setHuman] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState("connecting"); // connecting | ready | closed | error
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(() => document.hidden);
  const [contact, setContact] = useState(null); // null | { name, phone, email, consent, sent, error }
  const listRef = useRef(null);
  const inputRef = useRef(null);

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
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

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

  const send = async (e) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || !token) return;
    const id = clientMsgId();
    const temp = { id: `tmp-${id}`, from: "visitor", text: body, at: new Date().toISOString(), pending: true };
    setText("");
    setError("");
    setMessages((cur) => [...cur, temp]);
    track({ event: "chat", category: "chat", action: "send", label: packageTitle || "site", targetId: packageId || null });
    try {
      const res = await sendMessage(token, body, id);
      setMessages((cur) => mergeMessages(cur.filter((m) => m.id !== temp.id), [res.message]));
      setTyping(!!config?.assistant);
    } catch (err) {
      setMessages((cur) => cur.filter((m) => m.id !== temp.id));
      setText(body);
      setError(err?.code === 429 ? err.message : t("error"));
    }
  };

  const submitContact = async (e) => {
    e.preventDefault();
    const c = contact || {};
    if (!c.phone?.trim() && !c.email?.trim()) return setContact({ ...c, error: t("needContact") });
    try {
      await sendProfile({ token, name: c.name || "", phone: c.phone || "", email: c.email || "", consent: whatsappConsentBody(siteT, c.consent) });
      track({ event: "chat", category: "chat", action: "profile", label: packageTitle || "site" });
      setContact({ ...c, sent: true, error: "" });
    } catch (err) {
      setContact({ ...c, error: err?.message || t("error") });
    }
  };

  const goWhatsapp = () => {
    track({ event: "chat", category: "chat", action: "whatsapp", label: packageTitle || "site" });
    onWhatsapp?.();
  };

  const who = (m) => (m.from === "agent" ? config?.name || "FollowmeAgent" : m.from === "human" ? m.author || t("advisor") : null);

  return (
    <section className="fmt-chat" dir={dir} role="dialog" aria-label={t("title")} lang={locale}>
      <header className="fmt-chat__head">
        <span className="fmt-chat__avatar" aria-hidden="true">{(config?.name || "F").charAt(0)}</span>
        <div>
          <b>{config?.name || "FollowmeAgent"}</b>
          <small>{t("title")}</small>
        </div>
        <button type="button" className="fmt-chat__x" onClick={onClose} aria-label={t("close")}>×</button>
      </header>
      <p className="fmt-chat__note">{t("disclosure")} {t("privacy")}</p>

      <div className="fmt-chat__list" ref={listRef} aria-live="polite">
        {state === "connecting" && <p className="fmt-chat__msg fmt-chat__msg--system">{t("connecting")}</p>}
        {state === "closed" && <p className="fmt-chat__msg fmt-chat__msg--system">{t("closed")}</p>}
        {state === "error" && <p className="fmt-chat__msg fmt-chat__msg--system">{t("error")}</p>}
        {messages.map((m) => (
          <div key={m.id} className={`fmt-chat__msg fmt-chat__msg--${m.from}${m.pending ? " is-pending" : ""}`} dir={isRtlText(m.text) ? "rtl" : "auto"}>
            {who(m) && <span className="fmt-chat__who">{who(m)}</span>}
            <Rich text={m.text} />
          </div>
        ))}
        {typing && !human && (
          <div className="fmt-chat__typing">
            <span className="fmt-chat__dots" aria-hidden="true"><i /><i /><i /></span>
            {t("typing")}
          </div>
        )}
      </div>

      {state === "ready" && (human || !config?.assistant) && <p className="fmt-chat__banner">{human ? t("human") : t("noAssistant")}</p>}

      <div className="fmt-chat__actions">
        {whatsappHref && (
          <a className="fmt-chat__chip fmt-chat__chip--wa" href={whatsappHref} target="_blank" rel="noreferrer" onClick={goWhatsapp} data-track-label="Chat du site — WhatsApp">
            {t("whatsapp")}
          </a>
        )}
        {config?.askContact && state === "ready" && !contact && (
          <button type="button" className="fmt-chat__chip" onClick={() => setContact({ consent: {} })}>{t("contact")}</button>
        )}
      </div>

      {contact && (
        <form className="fmt-chat__contact" onSubmit={submitContact}>
          {contact.sent ? (
            <p style={{ margin: 0 }}>{t("saved")}</p>
          ) : (
            <>
              <h4>{t("contactTitle")}</h4>
              <input type="text" placeholder={t("name")} value={contact.name || ""} onChange={(e) => setContact({ ...contact, name: e.target.value })} autoComplete="name" />
              <input type="tel" placeholder={t("phone")} value={contact.phone || ""} onChange={(e) => setContact({ ...contact, phone: e.target.value })} autoComplete="tel" />
              <input type="email" placeholder={t("email")} value={contact.email || ""} onChange={(e) => setContact({ ...contact, email: e.target.value })} autoComplete="email" />
              <WhatsAppConsent value={contact.consent} onChange={(consent) => setContact({ ...contact, consent })} />
              {contact.error && <p className="fmt-chat__err">{contact.error}</p>}
              <div className="fmt-chat__row">
                <button type="button" className="fmt-chat__chip" onClick={() => setContact(null)}>{t("cancel")}</button>
                <button type="submit" className="fmt-chat__send" style={{ padding: "8px 14px" }}>{t("save")}</button>
              </div>
            </>
          )}
        </form>
      )}

      {error && <p className="fmt-chat__err" style={{ padding: "0 14px" }}>{error}</p>}
      <form className="fmt-chat__form" onSubmit={send}>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          maxLength={1500}
          placeholder={t("placeholder")}
          disabled={state !== "ready"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) send(e);
          }}
          aria-label={t("placeholder")}
        />
        <button type="submit" className="fmt-chat__send" disabled={state !== "ready" || !text.trim()}>{t("send")}</button>
      </form>
    </section>
  );
}
