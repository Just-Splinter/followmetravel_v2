// Panneau du bas (mobile) : filtres des hôtels à la réservation. Fenêtre modale accessible :
// Échap ou le fond la ferment, le focus reste dedans, la page derrière ne défile plus, et le
// focus revient au bouton qui l'a ouverte.
import { useEffect, useId, useRef } from "react";

const FOCUSABLE = "button:not([disabled]), select, [href], input, [tabindex]:not([tabindex='-1'])";

export default function FilterSheet({ open, title, closeLabel, onClose, footer, children }) {
  const titleId = useId();
  const box = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.current?.querySelector(FOCUSABLE)?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "Tab" && box.current) {
        const items = [...box.current.querySelectorAll(FOCUSABLE)];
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
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      opener?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="bk2-sheet-wrap" onClick={onClose}>
      <div ref={box} className="bk2-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="bk2-sheet-head">
          <h4 id={titleId}>{title}</h4>
          <button type="button" className="bk2-sheet-x" aria-label={closeLabel} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        </div>
        <div className="bk2-sheet-body">{children}</div>
        {footer && <div className="bk2-sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}
