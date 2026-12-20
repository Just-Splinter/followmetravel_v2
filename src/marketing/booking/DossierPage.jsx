// Dossier client en ligne : /dossier/:id?t=<jeton> (lien des e-mails), ou
// session du client connecté avec le même e-mail. Frise des étapes, offre à
// accepter, paiement (modalités, reçu), voyageurs et pièces, documents,
// historique des envois (docs/parcours-reservation.md §1, §5, §10).
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useLocale } from "../i18n";
import Header from "../Header";
import { Footer } from "../Sections";
import { usePageMeta } from "../usePageMeta";
import { CIVILITIES } from "../../services/travelers";
import { acceptOffer, cancelDossier, dossierDocumentUrl, getDossier, saveTraveler, uploadPaymentProof, uploadTravelerDocument } from "../../services/booking";
import { bookingErrorKind, docSlot, dossierStage, dossierTimeline, isMasked, offerComparison, travelerDocStatus } from "../../services/bookingLogic";
import { fill } from "./bookingI18n";
import { Deadline, Notice } from "./parts";
import { useDayLabel, useMoney } from "./hooks";
import { SiteDossierSkeleton } from "../../components/skeleton/SiteSkeletons";
import "../marketing.css";
import "./booking.css";

const ACCEPT = "image/*,application/pdf";
const PAY_METHODS = ["transfer", "deposit", "agency", "wafacash"];

function Timeline({ steps, t }) {
  return (
    <ol className="ds-timeline" aria-label={t("ds_title")}>
      {steps.map((s) => (
        <li key={s.key} className={`is-${s.state}`} aria-current={s.state === "current" ? "step" : undefined}>
          <span>{t(`ds_step_${s.key}`)}</span>
          <span className="bk2-sr">{t(`ds_state_${s.state}`)}</span>
        </li>
      ))}
    </ol>
  );
}

function OfferPanel({ d, token, onChanged, t }) {
  const money = useMoney();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [expired, setExpired] = useState(false);
  const offer = d.offer || {};
  const rows = [
    ...offerComparison(d, money).map((r) => ({ label: t(`ds_change_${r.key}`), before: r.before, after: r.after })),
    ...offer.changes.filter((c) => !c.text),
  ];
  const notes = offer.changes.filter((c) => c.text).map((c) => c.text);
  const reading = d.documents.filter((doc) => ["reservation", "cgv", "conditions"].includes(doc.type));
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptOffer(d.id, token, offer.version);
      onChanged();
    } catch (e) {
      const k = bookingErrorKind(e);
      setError(k === "offer_expired" ? t("ds_accept_expired") : e?.message || t("pr_err_generic"));
      if (k === "offer_expired") onChanged();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ds-panel is-main" aria-labelledby="ds-offer-t">
      <h3 id="ds-offer-t">{offer.alternative ? t("ds_offer_alt_t") : t("ds_offer_t")}</h3>
      {offer.alternative && (
        <>
          <p>{t("ds_offer_alt_d")}</p>
          {rows.length > 0 && (
            <table className="ds-changes">
              <thead><tr><th scope="col"><span className="bk2-sr">{t("ds_change_what")}</span></th><th scope="col">{t("ds_changes_before")}</th><th scope="col">{t("ds_changes_after")}</th></tr></thead>
              <tbody>
                {rows.map((c, i) => (
                  <tr key={i}><th scope="row">{c.label}</th><td><del>{c.before || "—"}</del></td><td>{c.after || "—"}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {notes.length > 0 && rows.length === 0 && (
            <ul className="ds-change-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          )}
        </>
      )}
      {offer.note && (
        <>
          <h4>{t("ds_offer_note")}</h4>
          <p className="ds-pre">{offer.note}</p>
        </>
      )}
      {offer.acceptBy && <Deadline iso={offer.acceptBy} label={t("ds_accept_by")} onExpire={() => setExpired(true)} />}
      {reading.length > 0 && (
        <>
          <h4>{t("ds_docs_read")}</h4>
          <div className="ds-links">
            {reading.map((doc) => <a key={doc.type} href={dossierDocumentUrl(d, doc)} target="_blank" rel="noreferrer">{doc.label}</a>)}
          </div>
        </>
      )}
      <label className="bk2-check">
        <input type="checkbox" checked={checked} disabled={expired} onChange={(e) => setChecked(e.target.checked)} />
        <span><b>{t("ds_accept_check")}</b></span>
      </label>
      <Notice>{error}</Notice>
      <button type="button" className="mk-btn mk-btn--action" disabled={!checked || busy || expired} onClick={accept}>
        {busy ? t("ds_accepting") : t("ds_accept_btn")}
      </button>
      {expired && <p className="ds-muted" role="status">{t("ds_accept_expired")}</p>}
    </section>
  );
}

function PaymentPanel({ d, token, onChanged, t }) {
  const money = useMoney();
  const [file, setFile] = useState(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const rejected = [...d.paymentProofs].reverse().find((p) => p.status === "rejected");
  const send = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await uploadPaymentProof(d.id, token, { file, amount, method });
      onChanged();
    } catch (err) {
      setError(err?.message || t("ds_doc_err"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ds-panel is-main" aria-labelledby="ds-pay-t">
      <h3 id="ds-pay-t">{t("ds_payment_t")}</h3>
      <dl className="ds-rows">
        <div><dt>{t("ds_deposit")}</dt><dd className="ds-big">{money(d.amounts.deposit)}</dd></div>
      </dl>
      {d.paymentDueAt && <Deadline iso={d.paymentDueAt} label={t("ds_pay_by")} onExpire={onChanged} />}
      {rejected && <Notice>{fill(t("ds_proof_rejected"), { reason: rejected.reason || "—" })}</Notice>}
      {d.paymentInstructions && (
        <>
          <h4>{t("ds_pay_how")}</h4>
          <p className="ds-pre">{d.paymentInstructions}</p>
        </>
      )}
      <form onSubmit={send}>
        <h4>{t("ds_proof_t")}</h4>
        <p className="ds-muted">{t("ds_proof_d")}</p>
        <label className="bk2-field">
          <span>{t("ds_proof_file")}</span>
          <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} required />
        </label>
        <div className="ds-fields">
          <label className="bk2-field">
            <span>{t("ds_proof_amount")}</span>
            <input type="number" inputMode="numeric" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="bk2-field">
            <span>{t("ds_proof_method")}</span>
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">—</option>
              {PAY_METHODS.map((m) => <option key={m} value={m}>{t(`ds_method_${m}`)}</option>)}
            </select>
          </label>
        </div>
        <Notice>{error}</Notice>
        <button type="submit" className="mk-btn mk-btn--sm mk-btn--action" disabled={!file || busy}>{busy ? t("ds_doc_uploading") : t("ds_proof_send")}</button>
      </form>
    </section>
  );
}

const travelerFields = (required) => {
  const kinds = required.map((r) => r.kind);
  return {
    passport: kinds.includes("passport") || kinds.includes("passport_or_cin"),
    cin: kinds.includes("cin") || kinds.includes("passport_or_cin"),
  };
};

function TravelerCard({ d, traveler, index, token, onChanged, t }) {
  // Numéros masqués par l'API : champ vide (le masque sert d'indice), jamais renvoyés tels quels.
  const [draft, setDraft] = useState(() => ({
    ...traveler,
    passportNumber: isMasked(traveler.passportNumber) ? "" : traveler.passportNumber,
    cin: isMasked(traveler.cin) ? "" : traveler.cin,
  }));
  const [state, setState] = useState(null); // saving | saved | error
  const [uploads, setUploads] = useState({}); // { kind: uploading | error }
  const [choice, setChoice] = useState({}); // passport_or_cin → passport | cin
  const show = travelerFields(d.requiredDocuments);
  const docs = travelerDocStatus(traveler, d.requiredDocuments);
  const set = (k) => (e) => {
    setState(null);
    setDraft((x) => ({ ...x, [k]: e.target.value }));
  };
  const save = async (e) => {
    e.preventDefault();
    setState("saving");
    try {
      const keys = ["civility", "fullName", "birthDate", "nationality", ...(show.passport ? ["passportNumber", "passportExpiry"] : []), ...(show.cin ? ["cin"] : [])];
      // Seulement ce qui a changé (un numéro masqué laissé vide n'est pas envoyé).
      const fields = Object.fromEntries(keys.filter((k) => (draft[k] || "") !== (traveler[k] || "") && !(isMasked(traveler[k]) && !draft[k])).map((k) => [k, draft[k]]));
      if (fields.cin !== undefined) {
        fields.cinNumber = fields.cin;
        delete fields.cin;
      }
      await saveTraveler(d.id, traveler.id, token, fields);
      setState("saved");
      onChanged();
    } catch {
      setState("error");
    }
  };
  const upload = async (status, file) => {
    if (!file) return;
    const slot = docSlot(status);
    const kind = status.uploadKinds.length > 1 ? choice[slot] || status.uploadKinds[0] : status.uploadKinds[0];
    setUploads((u) => ({ ...u, [slot]: "uploading" }));
    try {
      await uploadTravelerDocument(d.id, traveler.id, token, { file, kind });
      setUploads((u) => ({ ...u, [slot]: null }));
      onChanged();
    } catch {
      setUploads((u) => ({ ...u, [slot]: "error" }));
    }
  };
  const fid = (k) => `ds-${traveler.id}-${k}`;
  return (
    <fieldset className="ds-traveler">
      <legend>{traveler.fullName || fill(t("ds_traveler"), { n: index + 1 })}</legend>
      <form onSubmit={save}>
        <div className="ds-fields">
          <label className="bk2-field" htmlFor={fid("civ")}>
            <span>{t("ds_civility")}</span>
            <select id={fid("civ")} value={draft.civility} onChange={set("civility")}>
              <option value="">—</option>
              {CIVILITIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="bk2-field"><span>{t("ds_fullname")}</span><input value={draft.fullName} onChange={set("fullName")} autoComplete="off" /></label>
          <label className="bk2-field"><span>{t("ds_birth")}</span><input type="date" value={draft.birthDate} onChange={set("birthDate")} /></label>
          <label className="bk2-field"><span>{t("ds_nationality")}</span><input value={draft.nationality} onChange={set("nationality")} /></label>
          {show.passport && <label className="bk2-field"><span>{t("ds_passport_no")}</span><input value={draft.passportNumber} placeholder={isMasked(traveler.passportNumber) ? traveler.passportNumber : ""} onChange={set("passportNumber")} /></label>}
          {show.passport && <label className="bk2-field"><span>{t("ds_passport_exp")}</span><input type="date" value={draft.passportExpiry} onChange={set("passportExpiry")} /></label>}
          {show.cin && <label className="bk2-field"><span>{t("ds_cin_no")}</span><input value={draft.cin} placeholder={isMasked(traveler.cin) ? traveler.cin : ""} onChange={set("cin")} /></label>}
        </div>
        <button type="submit" className="mk-btn mk-btn--sm mk-btn--ghost" disabled={state === "saving"}>{state === "saving" ? t("ds_saving") : t("ds_save")}</button>
        <span role="status" className="ds-muted" style={{ marginInlineStart: 12 }}>{state === "saved" ? t("ds_saved") : state === "error" ? t("ds_save_err") : ""}</span>
      </form>
      {docs.length > 0 && (
        <ul className="ds-docs">
          {docs.map((s) => {
            const label = s.kind === "other" && s.label ? s.label : t(`ds_doc_${s.kind}`);
            const up = uploads[docSlot(s)];
            return (
              <li key={docSlot(s)} className={s.done ? "is-done" : ""}>
                <span>
                  <b>{label}</b> · <span className="ds-doc-state">{up === "uploading" ? t("ds_doc_uploading") : s.done ? t("ds_doc_done") : t("ds_doc_missing")}</span>
                  {up === "error" && <span role="alert" className="ds-muted"> — {t("ds_doc_err")}</span>}
                </span>
                <span className="ds-file">
                  {s.uploadKinds.length > 1 && (
                    <select aria-label={label} value={choice[docSlot(s)] || s.uploadKinds[0]} onChange={(e) => setChoice((c) => ({ ...c, [docSlot(s)]: e.target.value }))}>
                      {s.uploadKinds.map((k) => <option key={k} value={k}>{t(`ds_doc_${k}`)}</option>)}
                    </select>
                  )}
                  <label>
                    <span>{s.done ? t("ds_doc_replace") : t("ds_doc_upload")}</span>
                    <input type="file" accept={ACCEPT} aria-label={`${s.done ? t("ds_doc_replace") : t("ds_doc_upload")} — ${label}`} disabled={up === "uploading"} onChange={(e) => upload(s, e.target.files?.[0])} />
                  </label>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

const CANCEL_KEYS = { offer_expired: "ds_reason_offer_expired", payment_expired: "ds_reason_payment_expired", declined: "ds_reason_declined", client_cancelled: "ds_reason_client_cancelled" };

/** « Annuler ma demande » : tant que rien n'est payé (étude, offre, paiement), après confirmation. */
function CancelRequest({ d, token, onChanged, t }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      await cancelDossier(d.id, token, reason.trim());
      onChanged();
    } catch (e) {
      setError(e?.code === 409 ? t("ds_cancel_late") : e?.message || t("pr_err_generic"));
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <p className="ds-cancel">
        <button type="button" className="mk-btn mk-btn--ghost mk-btn--sm" onClick={() => setOpen(true)}>{t("ds_cancel_cta")}</button>
      </p>
    );
  }
  return (
    <section className="ds-panel ds-cancel" aria-labelledby="ds-cancel-q">
      <p id="ds-cancel-q"><b>{t("ds_cancel_q")}</b></p>
      <label className="bk2-field">
        <span>{t("ds_cancel_reason")}</span>
        <textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Notice>{error}</Notice>
      <div className="ds-cancel-actions">
        <button type="button" className="mk-btn mk-btn--sm" disabled={busy} onClick={confirm}>{t("ds_cancel_yes")}</button>
        <button type="button" className="mk-btn mk-btn--ghost mk-btn--sm" disabled={busy} onClick={() => setOpen(false)}>{t("ds_cancel_no")}</button>
      </div>
    </section>
  );
}

export default function DossierPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const token = search.get("t") || "";
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const { user } = useAuth();
  const money = useMoney();
  const day = useDayLabel();
  usePageMeta(t("ds_title"), undefined, { noindex: true });

  const [tick, setTick] = useState(0);
  const [res, setRes] = useState({ key: null, d: null, error: null });
  const key = `${id}|${token}|${tick}|${user?.$id || ""}`;
  useEffect(() => {
    let alive = true;
    getDossier(id, token).then(
      (d) => alive && setRes({ key, d, error: null }),
      (error) => alive && setRes({ key, d: null, error })
    );
    return () => {
      alive = false;
    };
  }, [id, token, key]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  // Pendant un rechargement, le dossier précédent reste affiché.
  const [shown, setShown] = useState(null);
  if (res.d && res.d !== shown) setShown(res.d);
  const d = res.d || (res.key !== key ? shown : null);
  const errKind = res.error ? bookingErrorKind(res.error) : null;

  let main;
  if (!d && !res.error) {
    main = <SiteDossierSkeleton label={t("ds_loading")} />;
  } else if (!d) {
    main = (
      <section className="ds-panel" role="alert">
        <h3>{errKind === "network" ? t("pr_err_network") : t("ds_not_found")}</h3>
        <p className="ds-muted">{t("ds_not_found_d")}</p>
        {errKind === "network" ? (
          <button type="button" className="mk-btn mk-btn--sm mk-btn--action" onClick={reload}>{t("pr_retry")}</button>
        ) : (
          !user && (
            <button
              type="button"
              className="mk-btn mk-btn--sm mk-btn--action"
              onClick={() => {
                // Retour sur ce dossier après connexion (/connexion, AuthCallback).
                try { sessionStorage.setItem("afterLogin", window.location.pathname + window.location.search); } catch { /* stockage indisponible */ }
                navigate("/connexion");
              }}
            >
              {t("au_submit_login")}
            </button>
          )
        )}
      </section>
    );
  } else {
    const stage = dossierStage(d);
    const confirmedLike = ["confirmed", "completed"].includes(stage);
    const travelers = Array.from({ length: Math.max(d.pax.total, d.travelers.length) }, (_, i) => d.travelers[i] || { id: String(i), civility: "", fullName: "", birthDate: "", nationality: "", passportNumber: "", passportExpiry: "", cin: "", documents: {} });
    const rebookPath = d.packageId ? (d.kind === "omra" ? `/omra/reserver/${encodeURIComponent(d.packageId)}` : `/reserver/${encodeURIComponent(d.packageId)}`) : "/search";
    main = (
      <>
        <Timeline steps={dossierTimeline(d)} t={t} />

        {stage === "review" && (
          <section className="ds-panel is-main">
            <h3>{t("ds_review_t")}</h3>
            <p>{t("pr_done_d")}</p>
          </section>
        )}
        {stage === "offer" && <OfferPanel key={d.offer?.version} d={d} token={token} onChanged={reload} t={t} />}
        {stage === "payment" && <PaymentPanel d={d} token={token} onChanged={reload} t={t} />}
        {["review", "offer", "payment"].includes(stage) && <CancelRequest key={stage} d={d} token={token} onChanged={reload} t={t} />}
        {stage === "payment_review" && (
          <section className="ds-panel is-main" role="status">
            <h3>{t("ds_payrev_t")}</h3>
            <p>{t("ds_payrev_d")}</p>
          </section>
        )}
        {stage === "confirmed" && (
          <section className="ds-panel is-main">
            <h3>{t("ds_confirmed_t")}</h3>
            <p>{t("ds_confirmed_d")}</p>
            {d.balanceDueDate && d.amounts.remaining > 0 && <p><b>{fill(t("ds_balance_due"), { date: day(d.balanceDueDate, { day: "numeric", month: "long", year: "numeric" }) })}</b></p>}
          </section>
        )}
        {stage === "completed" && (
          <section className="ds-panel is-main"><h3>{t("ds_completed_t")}</h3></section>
        )}
        {stage === "cancelled" && (
          <section className="ds-panel is-main" role="status">
            <h3>{t("ds_cancelled_t")}</h3>
            <p>{t(CANCEL_KEYS[d.cancellation?.reason] || "ds_reason_other")}</p>
            {d.cancellation?.note && <p className="ds-pre">{d.cancellation.note}</p>}
            <button type="button" className="mk-btn mk-btn--sm" onClick={() => navigate(rebookPath)}>{t("ds_rebook")}</button>
          </section>
        )}

        {confirmedLike && travelers.length > 0 && (
          <section className="ds-panel" aria-labelledby="ds-trav-t">
            <h3 id="ds-trav-t">{t("ds_travelers")}</h3>
            <p className="ds-muted">{t("ds_travelers_d")}</p>
            {travelers.map((tr, i) => (
              <TravelerCard key={tr.id} d={d} traveler={tr} index={i} token={token} onChanged={reload} t={t} />
            ))}
          </section>
        )}

        <section className="ds-panel" aria-labelledby="ds-amounts-t">
          <h3 id="ds-amounts-t">{t("ds_amounts")}</h3>
          <dl className="ds-rows">
            <div><dt>{t("ds_total")}</dt><dd>{d.amounts.onQuote ? t("pr_on_quote") : money(d.amounts.total)}</dd></div>
            {d.amounts.onQuote && <p className="ds-muted">{t("pr_family_room_recap")}</p>}
            {!d.amounts.onQuote && d.amounts.deposit > 0 && <div><dt>{t("ds_deposit")}</dt><dd>{money(d.amounts.deposit)}</dd></div>}
            <div><dt>{t("ds_paid")}</dt><dd>{money(d.amounts.paid)}</dd></div>
            <div><dt>{t("ds_remaining")}</dt><dd>{money(d.amounts.remaining)}</dd></div>
          </dl>
          {!d.amounts.onQuote && d.amounts.schedule.length > 0 && (
            <>
              <h4>{t("ds_schedule")}</h4>
              <dl className="ds-rows">
                {d.amounts.schedule.map((s) => (
                  <div key={s.id}><dt>{s.label}{s.dueDate ? ` · ${day(s.dueDate, { day: "numeric", month: "short", year: "numeric" })}` : ""}</dt><dd>{money(s.remaining)}</dd></div>
                ))}
              </dl>
            </>
          )}
        </section>

        {(d.hotels.length > 0 || d.supplements.length > 0) && (
          <section className="ds-panel" aria-labelledby="ds-stay-t">
            <h3 id="ds-stay-t">{t("ds_stay")}</h3>
            <dl className="ds-rows">
              {d.roomsText ? (
                <div><dt>{d.roomsText.includes(" : ") ? d.roomsText.split(" : ")[0] : t("ds_stay")}</dt><dd>{d.roomsText.includes(" : ") ? d.roomsText.split(" : ").slice(1).join(" : ") : d.roomsText}</dd></div>
              ) : (
                d.hotels.map((h, i) => (
                  <div key={i}><dt>{h.name}</dt><dd>{h.rooms.map((r) => `${r.qty} × ${r.type}`).join(" · ")}</dd></div>
                ))
              )}
              {d.supplements.map((s, i) => (
                <div key={`s${i}`}><dt>{s.label}</dt><dd>× {s.persons}</dd></div>
              ))}
            </dl>
          </section>
        )}

        {d.documents.length > 0 && (
          <section className="ds-panel" aria-labelledby="ds-docs-t">
            <h3 id="ds-docs-t">{t("ds_documents")}</h3>
            <div className="ds-links">
              {d.documents.map((doc) => <a key={doc.type} href={dossierDocumentUrl(d, doc)} target="_blank" rel="noreferrer">{doc.label}</a>)}
            </div>
          </section>
        )}

        <section className="ds-panel" aria-labelledby="ds-hist-t">
          <h3 id="ds-hist-t">{t("ds_history")}</h3>
          {d.messages.length === 0 ? (
            <p className="ds-muted">{t("ds_history_empty")}</p>
          ) : (
            <ul className="ds-history">
              {d.messages.map((m) => (
                <li key={m.id}>
                  <span>{t(`ds_trg_${m.trigger}`) === `ds_trg_${m.trigger}` ? m.trigger : t(`ds_trg_${m.trigger}`)} <small>· {t(`ds_channel_${m.channel}`) === `ds_channel_${m.channel}` ? m.channel : t(`ds_channel_${m.channel}`)}</small></span>
                  <small>
                    {m.at ? new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(m.at)) : ""}
                    {m.status === "failed" && <b className="is-failed"> · {t("ds_msg_failed")}</b>}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="ds-muted">{t("ds_help")}</p>
      </>
    );
  }

  return (
    <div className="mk bk2-page">
      <Header />
      <main className="mk-wrap bk2-main ds-wrap">
        <header className="bk2-head">
          <div>
            <span className="mk-eyebrow">{t("ds_title")}{d?.ref ? ` · ${d.ref}` : ""}</span>
            <h1 className="mk-h2">{d?.packageTitle || t("ds_title")}</h1>
            {d?.travelStart && (
              <p className="bk2-sub">
                {day(d.travelStart, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                {d.travelEnd ? ` → ${day(d.travelEnd, { day: "numeric", month: "long" })}` : ""}
                {d.pax.total ? ` · ${d.pax.total} ${t(d.pax.total > 1 ? "bk_travelers" : "bk_traveler")}` : ""}
              </p>
            )}
          </div>
        </header>
        {main}
      </main>
      <Footer />
    </div>
  );
}
