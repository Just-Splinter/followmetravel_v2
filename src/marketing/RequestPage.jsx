import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import Header from "./Header";
import { Footer } from "./Sections";
import { Arrow } from "./ui";
import { useLocale } from "./i18n";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd } from "./seo";
import { useAgency } from "../services/useAgency";
import { whatsappLink } from "../services/agency";
import { submitLead } from "../services/operations";
import { useEvents } from "../context/EventsContext";
import { useAuth } from "../context/AuthContext";
import { CABINS, EMPTY_FLIGHT, EMPTY_HOTEL, HOTEL_CATEGORIES, REQUEST_PATHS, flightErrors, flightLead, hotelErrors, hotelLead } from "./requests";
import "./marketing.css";

/**
 * Demandes « sur demande » : billet d'avion (/demande/billet) et hôtel
 * (/demande/hotel). Pas de moteur ni de prix en ligne : la demande part comme
 * demande de devis (POST /v1/leads, source « quote ») et un conseiller répond
 * avec un prix ferme. WhatsApp de l'agence en alternative.
 */
const KINDS = {
  flight: {
    path: REQUEST_PATHS.flight,
    title: "rq_fl_title",
    intro: "rq_fl_intro",
    metaTitle: "rq_fl_meta_title",
    metaDesc: "rq_fl_meta_desc",
    wa: "rq_fl_wa",
    crumb: "nav_rq_flight",
    messagePh: "rq_fl_message_ph",
    empty: EMPTY_FLIGHT,
    errorsOf: flightErrors,
    leadOf: flightLead,
    track: "billet",
    order: "rq_err_order_ret",
    others: [["nav_rq_hotel", REQUEST_PATHS.hotel], ["nav_rq_custom", REQUEST_PATHS.custom], ["nav_rq_group", REQUEST_PATHS.group]],
  },
  hotel: {
    path: REQUEST_PATHS.hotel,
    title: "rq_ho_title",
    intro: "rq_ho_intro",
    metaTitle: "rq_ho_meta_title",
    metaDesc: "rq_ho_meta_desc",
    wa: "rq_ho_wa",
    crumb: "nav_rq_hotel",
    messagePh: "rq_ho_message_ph",
    empty: EMPTY_HOTEL,
    errorsOf: hotelErrors,
    leadOf: hotelLead,
    track: "hotel",
    order: "rq_err_order_out",
    others: [["nav_rq_flight", REQUEST_PATHS.flight], ["nav_rq_custom", REQUEST_PATHS.custom], ["nav_rq_group", REQUEST_PATHS.group]],
  },
};

const ERROR_TEXT = { required: "err_required", email: "err_email", phone: "rq_err_phone", past: "rq_err_past", count: "rq_err_count", infants: "rq_err_infants", rooms: "rq_err_rooms" };

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function RequestPage({ kind = "flight" }) {
  const K = KINDS[kind] || KINDS.flight;
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const agency = useAgency();
  const { user } = useAuth();
  const { trackLead } = useEvents();
  const formRef = useRef(null);
  const okRef = useRef(null);

  const jsonLd = useMemo(() => breadcrumbJsonLd([["Accueil", "/"], [t(K.crumb), K.path]]), [t, K]);
  usePageMeta(t(K.metaTitle), t(K.metaDesc), { path: K.path, jsonLd });

  // name / email absents = pas encore saisis : ceux du compte connecté (comme le formulaire sur mesure).
  const [form, setForm] = useState(() => ({ ...K.empty, name: undefined, email: undefined }));
  const [tried, setTried] = useState(false);
  const [status, setStatus] = useState("idle"); // idle | sending | ok | error
  const today = todayIso();
  const val = (k) => form[k] ?? (k === "name" ? user?.name : k === "email" ? user?.email : "") ?? "";
  const data = Object.fromEntries(Object.keys(K.empty).map((k) => [k, String(val(k))]));
  const errors = tried ? K.errorsOf(data, today) : {};
  const hasErrors = Object.keys(errors).length > 0;
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (status === "error") setStatus("idle");
  };
  const wa = whatsappLink(agency, t(K.wa));
  const go = (to) => (e) => {
    e.preventDefault();
    navigate(to);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (Object.keys(K.errorsOf(data, today)).length) {
      // Erreurs affichées, puis focus sur le premier champ à corriger.
      flushSync(() => setTried(true));
      formRef.current?.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    setStatus("sending");
    try {
      await submitLead(K.leadOf(data, locale));
      trackLead({ action: "quote", label: K.track });
      flushSync(() => setStatus("ok"));
      okRef.current?.focus();
    } catch {
      setStatus("error");
    }
  };

  const again = () => {
    setForm({ ...K.empty, name: form.name, email: form.email, phone: form.phone });
    setTried(false);
    setStatus("idle");
  };

  /** Champ : libellé lié, aide et erreur annoncées (aria-describedby), contour d'erreur. */
  const field = (k, label, { hint, as = "input", children, className = "", ...props } = {}) => {
    const id = `rq-${k}`;
    const code = errors[k];
    const msg = code ? t(code === "order" ? K.order : ERROR_TEXT[code] || "err_required") : "";
    const describedBy = [hint && `${id}-hint`, msg && `${id}-err`].filter(Boolean).join(" ") || undefined;
    const common = { id, name: k, value: val(k), onChange: set(k), "aria-invalid": code ? "true" : undefined, "aria-describedby": describedBy, ...props };
    return (
      <div className={`mk-ct-field mk-rq-field${code ? " has-error" : ""} ${className}`}>
        <label htmlFor={id}>{label}</label>
        {as === "select" ? <select {...common}>{children}</select> : as === "textarea" ? <textarea rows={4} {...common} /> : <input {...common} />}
        {hint && <small id={`${id}-hint`}>{hint}</small>}
        {msg && <p className="mk-rq-err" id={`${id}-err`}>{msg}</p>}
      </div>
    );
  };

  const contactFields = (
    <>
      <p className="mk-rq-sub">{t("rq_contact")}</p>
      <div className="mk-ct-row">
        {field("name", t("ct_name"), { autoComplete: "name", required: true, maxLength: 120 })}
        {field("phone", t("ct_phone"), { type: "tel", autoComplete: "tel", inputMode: "tel", required: true, maxLength: 40 })}
      </div>
      {field("email", t("ct_email"), { type: "email", autoComplete: "email", required: true, maxLength: 200 })}
      {field("message", t("rq_message"), { as: "textarea", placeholder: t(K.messagePh), maxLength: 1000 })}
    </>
  );

  const flightFields = (
    <>
      <fieldset className="mk-rq-seg">
        <legend>{t("rq_trip")}</legend>
        <div className="mk-rq-seg-in">
          {[["rt", "rq_rt"], ["ow", "rq_ow"]].map(([v, k]) => (
            <label key={v} className={form.trip === v ? "is-on" : ""}>
              <input type="radio" name="trip" value={v} checked={form.trip === v} onChange={set("trip")} />
              <span>{t(k)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mk-ct-row">
        {field("from", t("rq_from"), { placeholder: t("rq_from_ph"), autoComplete: "off", required: true, maxLength: 60 })}
        {field("to", t("rq_to"), { placeholder: t("rq_to_ph"), autoComplete: "off", required: true, maxLength: 60 })}
      </div>
      <div className="mk-ct-row">
        {field("depart", t("rq_depart"), { type: "date", min: today, required: true })}
        {form.trip !== "ow" && field("ret", t("rq_return"), { type: "date", min: data.depart || today, required: true })}
      </div>
      <div className="mk-ct-row mk-rq-row3">
        {field("adults", t("rq_adults"), { type: "number", min: 1, max: 50, inputMode: "numeric", hint: t("rq_adults_hint"), required: true })}
        {field("children", t("rq_children"), { type: "number", min: 0, max: 50, inputMode: "numeric", hint: t("rq_children_hint") })}
        {field("infants", t("rq_infants"), { type: "number", min: 0, max: 50, inputMode: "numeric", hint: t("rq_infants_hint") })}
      </div>
      {field("cabin", t("rq_cabin"), {
        as: "select",
        children: CABINS.map(([k]) => <option key={k} value={k}>{t(`cabin_${k}`)}</option>),
      })}
    </>
  );

  const hotelFields = (
    <>
      {field("destination", t("rq_dest"), { placeholder: t("rq_dest_ph"), autoComplete: "off", required: true, maxLength: 100 })}
      <div className="mk-ct-row">
        {field("checkin", t("rq_checkin"), { type: "date", min: today, required: true })}
        {field("checkout", t("rq_checkout"), { type: "date", min: data.checkin || today, required: true })}
      </div>
      <div className="mk-ct-row mk-rq-row3">
        {field("rooms", t("rq_rooms"), { type: "number", min: 1, max: 30, inputMode: "numeric", required: true })}
        {field("adults", t("rq_adults"), { type: "number", min: 1, max: 90, inputMode: "numeric", required: true })}
        {field("children", t("rq_children"), { type: "number", min: 0, max: 60, inputMode: "numeric", hint: t("rq_children_hint") })}
      </div>
      <div className="mk-ct-row">
        {field("category", t("rq_category"), {
          as: "select",
          children: HOTEL_CATEGORIES.map(([k]) => <option key={k} value={k}>{k === "any" ? t("cat_any") : t("stars_n").replace("{n}", k)}</option>),
        })}
        {field("budget", t("rq_budget"), { placeholder: t("rq_budget_ph"), maxLength: 100 })}
      </div>
    </>
  );

  return (
    <div className="mk">
      <Header />
      <main className="mk-rq">
        <div className="mk-wrap mk-page-head mk-rq-head">
          <nav className="mk-pk-crumb" aria-label="breadcrumb">
            <a href="/" onClick={go("/")}>{t("pk_home")}</a>
            <i>/</i>
            <span>{t("nav_on_request")}</span>
            <i>/</i>
            <span aria-current="page">{t(K.crumb)}</span>
          </nav>
        </div>
        <section className="mk-ct mk-rq-sec">
          <div className="mk-wrap">
            <div className="mk-ct-grid">
              <div>
                <span className="mk-eyebrow">{t("nav_on_request")}</span>
                <h1 className="mk-h2" style={{ margin: "20px 0 24px" }}>{t(K.title)}</h1>
                <p className="mk-lead">{t(K.intro)}</p>
                <ul className="mk-ct-points">
                  <li>{t("rq_point_1")}</li>
                  <li>{t("rq_point_2")}</li>
                  <li>{t("rq_point_3")}</li>
                </ul>
                {wa && (
                  <a className="mk-alink" href={wa} target="_blank" rel="noreferrer">{t("rq_wa")} <Arrow /></a>
                )}
                <nav className="mk-rq-others" aria-label={t("rq_other")}>
                  <p>{t("rq_other")}</p>
                  <ul>
                    {K.others.map(([k, href]) => (
                      <li key={k}><a href={href} onClick={go(href)}>{t(k)}</a></li>
                    ))}
                  </ul>
                </nav>
              </div>

              {status === "ok" ? (
                <div className="mk-ct-form mk-rq-done" role="status">
                  <h2 ref={okRef} tabIndex={-1}>{t("rq_ok_t")}</h2>
                  <p>{t("rq_ok_d")}</p>
                  <div className="mk-rq-done-actions">
                    <button type="button" className="mk-btn mk-btn--sm" onClick={again}>{t("rq_again")}</button>
                    {wa && <a className="mk-alink" href={wa} target="_blank" rel="noreferrer">{t("rq_wa")} <Arrow /></a>}
                  </div>
                </div>
              ) : (
                <form ref={formRef} className="mk-ct-form" onSubmit={submit} noValidate aria-labelledby="rq-form-title">
                  <h2 id="rq-form-title" className="mk-rq-visually-hidden">{t(K.title)}</h2>
                  {kind === "hotel" ? hotelFields : flightFields}
                  {contactFields}
                  {(hasErrors || status === "error") && (
                    <p className="mk-ct-err" role="alert">{t(status === "error" ? "ct_err" : "rq_err_summary")}</p>
                  )}
                  <button className="mk-btn mk-btn--action" type="submit" disabled={status === "sending"}>
                    {status === "sending" ? t("ct_sending") : t("rq_send")}
                    <span className="mk-btn-arrow"><Arrow size={14} /></span>
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
