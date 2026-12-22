import { useEffect, useRef, useState } from "react";
import { useLocale } from "./i18n";
import { Arrow } from "./ui";
import { useOmraMoney } from "./useOmraMoney";
import { omraMinPrice, omraText, omraTitle } from "../services/omra";
import { DepartureDates, OmraProgramDetails, StaysChain } from "./OmraProgram";

/**
 * Modal de choix d'une Omra (même coquille mk-dlg que les packages, DatesDialog).
 * Parcours fluide en place, sans changer de page : on arrive sur un programme
 * (bouton du hero ou carte), on choisit la date, puis le détail s'affiche avec
 * Réserver. Dans le détail on peut basculer sur une autre date ou un autre
 * programme. Réservation et prix restent côté API (onReserve → tunnel inchangé).
 */
export default function OmraDialog({ programs, initialId, onClose, onReserve }) {
  const { t, locale } = useLocale();
  const money = useOmraMoney();
  const boxRef = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  const [programId, setProgramId] = useState(initialId || (programs.length === 1 ? programs[0]?.$id : null));
  const [departureId, setDepartureId] = useState(null);

  const bodyRef = useRef(null);
  const prog = programs.find((p) => p.$id === programId) || null;
  const departures = (prog?.departures || []).filter((d) => d.from);
  // Un seul départ : pré-sélectionné (dérivé). Changer de programme remet departureId à null.
  const effDepId = departureId ?? (departures.length === 1 ? departures[0]?.id ?? null : null);
  const chosen = departures.find((d) => d.id === effDepId) || null;
  const multiProg = programs.length > 1;

  const view = !prog ? "program" : chosen || departures.length === 0 ? "detail" : "date";

  // À chaque changement d'étape (programme → dates → détail), on remonte en haut du modal.
  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [view, programId, departureId]);

  const pickProgram = (p) => {
    setProgramId(p.$id);
    setDepartureId(null);
  };
  const changeProgram = () => {
    setProgramId(null);
    setDepartureId(null);
  };
  const pickDate = (d) => {
    if (d.closed) return;
    setDepartureId(d.id);
  };
  const changeDate = () => setDepartureId(null);

  const canBack = view === "detail" ? departures.length > 1 || multiProg : view === "date" ? multiProg : false;
  const back = () => {
    if (view === "detail") {
      if (departures.length > 1) changeDate();
      else changeProgram();
    } else if (view === "date") {
      changeProgram();
    }
  };

  // Coquille mk-dlg : scroll-lock, focus initial, Échap et piège à Tab (comme DatesDialog).
  useEffect(() => {
    const box = boxRef.current;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const first = box?.querySelector('[aria-checked="true"]') || box?.querySelector("button:not([disabled])");
    first?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const items = [...box.querySelectorAll("button:not([disabled]), a[href], select, input")].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const f = items[0];
      const l = items[items.length - 1];
      if (e.shiftKey && document.activeElement === f) {
        e.preventDefault();
        l.focus();
      } else if (!e.shiftKey && document.activeElement === l) {
        e.preventDefault();
        f.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const title = view === "program" ? t("om_choose_prog") : view === "date" ? t("om_pick_date") : omraTitle(prog, locale);
  const arTitle = view === "detail" && locale !== "ar" ? prog?.text?.ar?.title : "";

  return (
    <div className="mk om-dlg-root" onClick={onClose}>
      <div ref={boxRef} className="mk-dlg-box om-dlg" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="mk-dlg-head om-dlg-head">
          {canBack ? (
            <button type="button" className="om-dlg-back" aria-label={t("om_back")} onClick={back}>
              <span aria-hidden="true" className="om-seq om-dlg-back-arrow">→</span>
            </button>
          ) : (
            <span className="om-dlg-head-spacer" aria-hidden="true" />
          )}
          <h3 className="om-dlg-title">
            {title}
            {arTitle && <em lang="ar"> · {arTitle}</em>}
          </h3>
          <button type="button" className="mk-dlg-x" aria-label={t("om_close")} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div ref={bodyRef} className="mk-dlg-body om-dlg-body">
          {/* Étape — choisir le programme (depuis « changer de programme ») */}
          {view === "program" && (
            <div className="om-dlg-progs" role="radiogroup" aria-label={t("om_choose_prog")}>
              {programs.map((p) => {
                const min = omraMinPrice(p);
                const sub = omraText(p, locale, "subtitle");
                const pAr = locale !== "ar" ? p.text?.ar?.title : "";
                const meta = [p.airline, p.departureCity, p.duration].filter(Boolean);
                return (
                  <button type="button" key={p.$id} className="om-dlg-prog" onClick={() => pickProgram(p)}>
                    <span className="om-dlg-prog-main">
                      <b>{omraTitle(p, locale)}</b>
                      {pAr && <em className="om-pack-ar" lang="ar">{pAr}</em>}
                      {sub && <span className="om-dlg-prog-sub">{sub}</span>}
                      {meta.length > 0 && <span className="om-dlg-prog-meta">{meta.map((m, i) => <span key={i}><bdi>{m}</bdi></span>)}</span>}
                    </span>
                    <span className="om-dlg-prog-go">
                      {min > 0 && <span className="om-dlg-prog-from">{t("om_from")} <b>{money(min)}</b></span>}
                      <span className="mk-roundgo" aria-hidden="true"><Arrow size={14} /></span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Étape — choisir la date */}
          {view === "date" && (
            <>
              <p className="om-dlg-lead">{t("om_pick_date_d")}</p>
              <div className="om-dategrid" role="radiogroup" aria-label={t("om_pick_date")}>
                {departures.map((d) => (
                  <button
                    type="button"
                    key={d.id}
                    className={`om-date ${d.closed ? "is-off" : ""}`}
                    role="radio"
                    aria-checked={false}
                    aria-disabled={d.closed || undefined}
                    onClick={() => pickDate(d)}
                  >
                    <span className="om-date-main"><DepartureDates departure={d} /></span>
                    {d.label && <span className="om-dep-label">{d.label}</span>}
                    <StaysChain departure={d} />
                    <span className="om-date-foot">
                      {prog.airline && <span className="om-date-air"><bdi>{prog.airline}</bdi></span>}
                      {d.guaranteed && !d.closed && <span className="om-badge om-badge--ok">{t("om_guaranteed")}</span>}
                      {d.closed && <span className="om-badge om-badge--off">{t("om_full")}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Étape — le programme en détail + réserver */}
          {view === "detail" && prog && (
            <>
              {(chosen || departures.length > 1 || multiProg) && (
                <div className="om-dlg-chosen">
                  {chosen && (
                    <span className="om-dlg-chosen-date">
                      {t("om_date_selected")} : <b><DepartureDates departure={chosen} /></b>
                    </span>
                  )}
                  <span className="om-dlg-switch">
                    {departures.length > 1 && (
                      <button type="button" className="om-pp-change" onClick={changeDate}>{t("om_change_date")}</button>
                    )}
                    {multiProg && (
                      <button type="button" className="om-pp-change" onClick={changeProgram}>{t("om_change_prog")}</button>
                    )}
                  </span>
                </div>
              )}

              <OmraProgramDetails o={prog} />
            </>
          )}
        </div>

        {view === "detail" && prog && (
          <div className="om-dlg-foot">
            {omraMinPrice(prog) > 0 && (
              <span className="om-dlg-foot-from">{t("om_from")} <b>{money(omraMinPrice(prog))}</b> <i>/ {t("om_pk_pp")}</i></span>
            )}
            <button className="om-cta-gold om-dlg-book" onClick={() => onReserve(prog, chosen)}>
              {t("om_pk_book")}
              <Arrow size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
