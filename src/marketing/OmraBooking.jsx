import { useEffect, useMemo, useRef, useState } from "react";
import { useGoogleReCaptcha } from "react-google-recaptcha-v3";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useReservation } from "../context/ReservationContext";
import { useEvents } from "../context/EventsContext";
import { useLocale } from "./i18n";
import WhatsAppConsent from "./WhatsAppConsent";
import { whatsappConsentBody } from "../services/chatPublic";
import Header from "./Header";
import { Footer } from "./Sections";
import { Arrow } from "./ui";
import { cityLabel, formulasByTier, hotelName, mealLabel, OMRA_ROOMS, omraTitle, omraTotal, roomLabel, tierLabel } from "../services/omra";
import { formulaHotelsLabel, omraRoomLines, starsOf, stayCities } from "./omraView";
import { DepartureDates, StaysChain } from "./OmraProgram";
import { useOmraMoney } from "./useOmraMoney";

/**
 * Réservation Omra (modèle v2) : départ → formule (hôtels, groupée par gamme)
 * → pèlerins par type de chambre (+ enfants si tarif) → pèlerins/contact.
 * Le payload POST /v1/reservations garde le contrat historique : la sélection
 * est un « hôtel » synthétique { hotelId: formule.id, rooms: [{ type: quad|
 * triple|double|single|child, qty }] } — l'API recalcule le prix à partir de
 * la formule (hotelId) et de ces lignes, comme omraTotal().
 *
 * Page à part (route /omra/reserver/:id) — plus de fenêtre modale.
 * onClose : retour à la page Omra.
 */
export default function OmraBooking({ pkg, onClose, conversationId = null }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const { user, loading: authLoading, loginWithGoogle } = useAuth();
  const { createReservation } = useReservation();
  const { trackPayment, trackAbandon, trackBookingStep } = useEvents();
  const { executeRecaptcha } = useGoogleReCaptcha();
  const fmt = useOmraMoney();
  const trackLabel = omraTitle(pkg, "fr");

  const dates = useMemo(() => (pkg.departures || []).filter((d) => d.from), [pkg]);
  // Formules fermées par l'agence : plus proposées (l'API refuse aussi la réservation).
  const groups = useMemo(() => formulasByTier({ ...pkg, formulas: (pkg.formulas || []).filter((f) => !f.closed) }), [pkg]);
  const cities = useMemo(() => stayCities(pkg), [pkg]);
  const childPrice = Number(pkg.childPrice) || 0;

  const [dateIdx, setDateIdx] = useState(dates.length === 1 ? 0 : null);
  const [formulaId, setFormulaId] = useState(pkg.formulas?.length === 1 ? pkg.formulas[0].id : null);
  const [qty, setQty] = useState({}); // { quad: pèlerins, double: … }
  const [children, setChildren] = useState(0);
  const [step, setStep] = useState(1);
  const [participants, setParticipants] = useState([{}]);
  const [notes, setNotes] = useState("");
  const [waConsent, setWaConsent] = useState({ utility: false, marketing: false }); // cases WhatsApp, facultatives
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  // Funnel-abandon: fires once on unmount unless the reservation went through.
  const doneRef = useRef(false);
  useEffect(() => { doneRef.current = !!done; }, [done]);
  useEffect(() => {
    return () => {
      if (!doneRef.current) {
        trackAbandon({ targetId: pkg.$id, label: trackLabel, page: "/omra" });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formula = (pkg.formulas || []).find((f) => f.id === formulaId) || null;
  // Chambres proposées par la formule choisie (prix > 0) ; les autres saisies sont ignorées.
  const rooms = formula ? OMRA_ROOMS.filter((r) => formula.prices[r.key] > 0) : [];
  const roomQty = Object.fromEntries(rooms.map((r) => [r.key, qty[r.key] || 0]));
  const kids = childPrice > 0 ? children : 0;
  const lines = rooms
    .map((r) => ({ key: r.key, n: roomQty[r.key], subtotal: roomQty[r.key] * formula.prices[r.key] }))
    .filter((l) => l.n > 0);
  const childTotal = kids * childPrice;
  const quote = omraTotal(pkg, formulaId, roomQty, kids);
  const totalPax = quote.pax;
  const grandTotal = quote.total;
  const canContinue = dateIdx !== null && quote.valid;

  /* pilgrim rows derived from the pax count — state only stores what was typed */
  // Pèlerin 1 (contact principal) : nom et email du compte connecté par défaut.
  const pilgrims = Array.from({ length: Math.max(totalPax, 1) }, (_, i) =>
    i === 0 && user ? { fullName: user.name || "", email: user.email || "", ...(participants[0] || {}) } : participants[i] || {}
  );

  const bump = (key, delta) =>
    setQty((prev) => ({ ...prev, [key]: Math.max(0, (prev[key] || 0) + delta) }));

  const setP = (i, field, value) =>
    setParticipants((prev) => {
      const next = Array.from({ length: Math.max(totalPax, 1) }, (_, j) => prev[j] || {});
      next[i] = { ...next[i], [field]: value };
      return next;
    });

  const leadValid = !!(pilgrims[0]?.fullName?.trim() && pilgrims[0]?.phone?.trim());

  const submit = async () => {
    if (!leadValid || sending) return;
    setSending(true);
    setError(null);
    trackBookingStep({ targetId: pkg.$id, label: trackLabel, step: "submit", data: { totalPax } });
    try {
      const d = dates[dateIdx];
      const packageTitle = trackLabel;
      // totalEstimate (grandTotal) est calculé ici ; l'API recalcule le prix
      // côté serveur à partir de hotelId (formule) et des lignes rooms.
      const result = await createReservation({
        packageId: pkg.$id,
        packageTitle,
        category: "Omra",
        hotels: JSON.stringify([
          {
            hotelId: formula.id,
            name: formulaHotelsLabel(formula),
            rooms: omraRoomLines(roomQty, kids),
            subtotal: grandTotal,
            pax: totalPax,
          },
        ]),
        dateFrom: d.from,
        dateTo: d.to,
        totalPax,
        participants: JSON.stringify(
          notes.trim()
            ? pilgrims.map((p, i) => (i === 0 ? { ...p, notes: notes.trim() } : p))
            : pilgrims
        ),
        supplements: [],
        totalEstimate: grandTotal,
        whatsappConsent: whatsappConsentBody(t, waConsent),
        ...(conversationId ? { conversationId } : {}),
        recaptchaToken: executeRecaptcha ? await executeRecaptcha("reservation") : null,
      });
      if (!result?.success) {
        setError(result?.message || t("bk_err"));
        trackBookingStep({ targetId: pkg.$id, label: trackLabel, step: "error", data: { message: result?.message || "" } });
        return;
      }
      setDone(result.reservation || {});
      trackBookingStep({ targetId: pkg.$id, label: trackLabel, step: "success", data: { totalEstimate: grandTotal, totalPax } });
      trackPayment({
        targetId: pkg.$id,
        label: packageTitle,
        data: { totalEstimate: grandTotal, totalPax },
      });
    } catch (err) {
      setError(err?.message === "AUTH_REQUIRED" ? t("bk_auth_t") : err?.message || t("bk_err"));
      trackBookingStep({ targetId: pkg.$id, label: trackLabel, step: "error", data: { message: err?.message || "" } });
    } finally {
      setSending(false);
    }
  };

  /* ── shells ── */
  const shell = (children) => (
    <div className="mk om-bk-page">
      <Header />
      <main className="mk-wrap mk-bk-pagein">
        <button className="mk-bk-back" onClick={onClose}>
          <span aria-hidden="true"><Arrow size={13} /></span>
          {t("nav_omra")}
        </button>
        <div className="om om-bk om-bk--page">
          <div className="om-bk-head">
            <h1>
              {omraTitle(pkg, locale)}
              {locale !== "ar" && pkg.text?.ar?.title && <em lang="ar">{pkg.text.ar.title}</em>}
            </h1>
          </div>
          {children}
        </div>
      </main>
      <Footer />
    </div>
  );

  /* auth gate */
  if (!authLoading && !user) {
    return shell(
      <div className="om-bk-center">
        <span className="om-word" lang="ar">أَهْلًا بِكُم</span>
        <h3>{t("bk_auth_t")}</h3>
        <p>{t("bk_auth_d")}</p>
        <button className="mk-btn" onClick={loginWithGoogle}>{t("bk_auth_google")}</button>
      </div>
    );
  }

  /* success */
  if (done) {
    return shell(
      <div className="om-bk-center">
        <span className="om-word" lang="ar">تَقَبَّلَ الله</span>
        <h3>{t("om_bk_ok_t")}</h3>
        {done.ref && <div className="om-bk-ref">{done.ref}</div>}
        <p>{t("bk_ok_d")}</p>
        <div className="mk-bk-done-actions">
          <button className="mk-btn mk-btn--sm" onClick={() => navigate("/profil#reservations")}>{t("nav_bookings")}</button>
          <button className="mk-btn mk-btn--sm mk-btn--ghost" onClick={onClose}>{t("bk_back")}</button>
        </div>
      </div>
    );
  }

  const recap = (
    <aside className="om-bk-recap">
      <span className="om-bk-cap">{t("bk_recap")}</span>
      <div className="om-bk-recap-rows">
        <div>
          <span>{t("bk_date")}</span>
          <b>{dateIdx !== null ? <DepartureDates departure={dates[dateIdx]} /> : "—"}</b>
        </div>
        <div>
          <span>{t("om_bk_formula_lbl")}</span>
          <b>{(formula && cities.map((c) => hotelName(formula[c], locale)).filter(Boolean).join(" · ")) || "—"}</b>
        </div>
        {lines.map((l) => (
          <div key={l.key}>
            <span>{l.n} × {roomLabel(l.key, locale)}</span>
            <b>{fmt(l.subtotal)}</b>
          </div>
        ))}
        {kids > 0 && (
          <div>
            <span>{kids} × {t("om_pk_child")}</span>
            <b>{fmt(childTotal)}</b>
          </div>
        )}
        <div>
          <span>{t("bk_travelers")}</span>
          <b>{totalPax}</b>
        </div>
      </div>
      <div className="om-bk-total">
        <span>{t("bk_total")}</span>
        <b>{fmt(grandTotal)}</b>
      </div>
      <div className="om-bk-actions">
        {step === 2 && (
          <button className="om-bk-ghost" onClick={() => setStep(1)}>{t("bk_back")}</button>
        )}
        {step === 1 ? (
          <button className="om-bk-next" disabled={!canContinue} onClick={() => { setStep(2); trackBookingStep({ targetId: pkg.$id, label: trackLabel, step: "travelers", data: { totalPax } }); }}>
            {t("bk_continue")}
          </button>
        ) : (
          <button className="om-bk-next" disabled={!leadValid || sending} onClick={submit}>
            {sending ? t("bk_sending") : t("bk_submit")}
          </button>
        )}
      </div>
      {error && <p className="om-bk-err">{error}</p>}
      <p className="om-bk-hint">{t("om_bk_hint")}</p>
    </aside>
  );

  return shell(
    <div className="om-bk-body">
      <div className="om-bk-main">
        {step === 1 ? (
          <>
            <span className="om-bk-cap">{t("om_bk_departure")}</span>
            {dates.length === 0 ? (
              <p style={{ color: "var(--ink-2)", fontSize: 14 }}>{t("bk_no_dates")}</p>
            ) : (
              <div className="om-bk-dates">
                {dates.map((d, i) => (
                  <button
                    key={d.id || i}
                    className={`om-bk-date ${i === dateIdx ? "is-on" : ""}`}
                    onClick={() => setDateIdx(i)}
                    aria-pressed={i === dateIdx}
                  >
                    <b><DepartureDates departure={d} /></b>
                    {d.label && <span>{d.label}</span>}
                    <StaysChain departure={d} />
                  </button>
                ))}
              </div>
            )}

            <span className="om-bk-cap">{t("om_bk_formula")}</span>
            <div className="om-bk-formulas">
              {groups.map((g, gi) => (
                <div className="om-bk-fgroup" key={g.tier?.id || `loose-${gi}`}>
                  {g.tier && <span className="om-bk-tier">{tierLabel(g.tier, locale)}</span>}
                  {g.formulas.map((f) => (
                    <button
                      key={f.id}
                      className={`om-bk-formula ${f.id === formulaId ? "is-on" : ""}`}
                      onClick={() => setFormulaId(f.id)}
                      aria-pressed={f.id === formulaId}
                    >
                      <span className="om-bk-fhotels">
                        {cities.map((c) =>
                          hotelName(f[c], locale) ? (
                            <span className="om-bk-fhotel" key={c}>
                              <i>{cityLabel(c, locale)}</i>
                              <b>{hotelName(f[c], locale)}</b>
                              <small>
                                {f[c].stars > 0 && <span className="om-hotel-stars">{starsOf(f[c].stars)}</span>}
                                {f[c].meals && <span>{mealLabel(f[c].meals, locale)}</span>}
                                {f[c].orEquivalent && <span>{t("om_or_eq")}</span>}
                              </small>
                            </span>
                          ) : null
                        )}
                      </span>
                      <span className="om-bk-fprices">
                        {OMRA_ROOMS.filter((r) => f.prices[r.key] > 0).map((r) => (
                          <span key={r.key}>
                            <i>{roomLabel(r.key, locale)}</i>
                            <b>{fmt(f.prices[r.key])}</b>
                          </span>
                        ))}
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>

            <span className="om-bk-cap">{t("om_bk_travelers")}</span>
            {!formula ? (
              <p style={{ color: "var(--ink-2)", fontSize: 14 }}>{t("om_bk_pick_formula")}</p>
            ) : (
              <div className="om-bk-occ">
                {rooms.map((r) => (
                  <div className="om-bk-occ-row" key={r.key}>
                    <div className="info">
                      <b>{roomLabel(r.key, locale)}</b>
                      <span>{fmt(formula.prices[r.key])} / {t("om_pk_pp")}</span>
                    </div>
                    <div className="om-bk-step">
                      <button onClick={() => bump(r.key, -1)} disabled={!roomQty[r.key]} aria-label="−">−</button>
                      <b>{roomQty[r.key]}</b>
                      <button onClick={() => bump(r.key, 1)} aria-label="+">+</button>
                    </div>
                  </div>
                ))}
                {childPrice > 0 && (
                  <div className="om-bk-occ-row">
                    <div className="info">
                      <b>{t("om_pk_child")}</b>
                      <span>{fmt(childPrice)} / {t("om_pk_pp")}</span>
                    </div>
                    <div className="om-bk-step">
                      <button onClick={() => setChildren((c) => Math.max(0, c - 1))} disabled={!children} aria-label="−">−</button>
                      <b>{children}</b>
                      <button onClick={() => setChildren((c) => c + 1)} aria-label="+">+</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <span className="om-bk-cap">{t("om_bk_pilgrims")}</span>
            {pilgrims.map((p, i) => (
              <div className="om-bk-pilgrim" key={i}>
                <span>
                  {i === 0 ? t("bk_lead") : `${t("bk_participant")} ${i + 1}`}
                </span>
                <div className="om-bk-grid">
                  <input
                    className="om-bk-input"
                    placeholder={`${t("bk_fullname")}${i === 0 ? " *" : ""}`}
                    value={p.fullName || ""}
                    onChange={(e) => setP(i, "fullName", e.target.value)}
                  />
                  {i === 0 ? (
                    <input
                      className="om-bk-input"
                      placeholder={`${t("bk_phone")} *`}
                      type="tel"
                      value={p.phone || ""}
                      onChange={(e) => setP(i, "phone", e.target.value)}
                    />
                  ) : (
                    <input
                      className="om-bk-input"
                      placeholder={t("bk_doc")}
                      value={p.docNumber || ""}
                      onChange={(e) => setP(i, "docNumber", e.target.value)}
                    />
                  )}
                  {i === 0 && (
                    <>
                      <input
                        className="om-bk-input"
                        placeholder={t("bk_email_opt")}
                        type="email"
                        value={p.email || ""}
                        onChange={(e) => setP(i, "email", e.target.value)}
                      />
                      <input
                        className="om-bk-input"
                        placeholder={t("bk_doc")}
                        value={p.docNumber || ""}
                        onChange={(e) => setP(i, "docNumber", e.target.value)}
                      />
                    </>
                  )}
                </div>
              </div>
            ))}
            <span className="om-bk-cap">{t("om_bk_notes")}</span>
            <textarea
              className="om-bk-input"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("om_bk_notes_ph")}
            />
            <WhatsAppConsent value={waConsent} onChange={setWaConsent} />
          </>
        )}
      </div>
      {recap}
    </div>
  );
}
