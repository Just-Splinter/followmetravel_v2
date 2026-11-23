import { useEffect, useRef } from "react";

/**
 * Fenêtre « Choisir une autre date » (fiche voyage et réservation) : au centre sur ordinateur, panneau qui
 * monte du bas sur mobile (CSS). Focus sur la date en cours, Tab reste dedans,
 * Échap / croix / clic à côté ferment, la page derrière ne défile plus.
 */
export default function DatesDialog({ title, closeLabel, onClose, children }) {
  const boxRef = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const box = boxRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const on = box?.querySelector('[aria-checked="true"], [aria-pressed="true"]') || box?.querySelector("button:not([disabled])");
    on?.focus({ preventScroll: true });
    on?.scrollIntoView?.({ block: "center" });
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const items = [...box.querySelectorAll("button:not([disabled])")];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <div className="mk-dlg" onClick={onClose}>
      <div ref={boxRef} className="mk-dlg-box" role="dialog" aria-modal="true" aria-labelledby="mk-dlg-dates-t" onClick={(e) => e.stopPropagation()}>
        <div className="mk-dlg-head">
          <h3 id="mk-dlg-dates-t">{title}</h3>
          <button type="button" className="mk-dlg-x" aria-label={closeLabel} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="mk-dlg-body">{children}</div>
      </div>
    </div>
  );
}
