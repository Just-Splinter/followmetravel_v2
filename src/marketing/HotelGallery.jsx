// Couverture d'un hôtel sur les cartes du site (fiche voyage, réservation) et
// sa galerie. Les photos viennent de la fiche hôtel du catalogue, partagée
// par tous les voyages : sans photo, un visuel neutre — jamais une photo de
// la ville ou du voyage présentée comme celle de l'hôtel.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import MediaImg from "./MediaImg";
import { useHotelMediaText } from "./hotelMediaText";
import "./hotelMedia.css";

function HotelIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" />
      <path d="M15 10h4a1 1 0 0 1 1 1v10" />
      <path d="M2.5 21h19" />
      <path d="M8 8h1M11 8h1M8 12h1M11 12h1M8 16h1M11 16h1" />
      <path d="M9 21v-2h2v2" />
    </svg>
  );
}

/**
 * Couverture cliquable : ouvre la galerie de l'hôtel. `photos` = [{ url, alt }]
 * (première = couverture). `sizes` : largeur affichée, pour choisir la copie
 * WebP (MediaImg). `children` : repères posés sur la photo (« Étape 1 »).
 */
export default function HotelCover({ name, photos = [], sizes = "(min-width: 640px) 360px, 100vw", className = "", play = false, children }) {
  const { t } = useHotelMediaText();
  const [open, setOpen] = useState(null);
  // Document de la carte (celui de l'aperçu de l'éditeur, le cas échéant), relevé au clic.
  const [host, setHost] = useState(null);
  const opener = useRef(null);
  const list = photos.filter((p) => p?.url);
  const label = name || "";
  // Défilement des photos au survol de la carte (ou carte choisie : `play`) : les autres photos ne
  // sont chargées qu'à ce moment ; jamais avec « réduire les animations ».
  const [idx, setIdx] = useState(0);
  const [armed, setArmed] = useState(false);
  const running = play && list.length > 1;
  if (running && !armed) setArmed(true);
  useEffect(() => {
    if (!running || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const id = setInterval(() => setIdx((i) => (i + 1) % list.length), 2600);
    return () => clearInterval(id);
  }, [running, list.length]);
  const shown = Math.min(idx, Math.max(0, list.length - 1));

  return (
    <div className={`hm-cover ${className}`}>
      {list.length > 0 ? (
        <button
          ref={opener}
          type="button"
          className="hm-cover-btn"
          onClick={(e) => {
            setHost(e.currentTarget.ownerDocument);
            setOpen(shown);
          }}
          aria-label={list.length > 1 ? t("open", { name: label, n: list.length }) : t("open_one", { name: label })}
          aria-haspopup="dialog"
        >
          {(armed ? list : list.slice(0, 1)).map((p, i) => (
            <MediaImg key={p.url} className={i === shown ? "is-on" : "is-off"} src={p.url} sizes={sizes} alt="" loading="lazy" decoding="async" />
          ))}
          {list.length > 1 && <span className="hm-cover-count" aria-hidden="true">{armed ? `${shown + 1} / ${list.length}` : t("count", { n: list.length })}</span>}
          {/* Légende de la photo affichée (« Chambre Double », « Piscine »), si la fiche hôtel en a une. */}
          {armed && list[shown]?.alt && <span className="hm-cover-cap" aria-hidden="true">{list[shown].alt}</span>}
        </button>
      ) : (
        <div className="hm-cover-empty" role="img" aria-label={t("none")}>
          <HotelIcon />
          <span aria-hidden="true">{t("none")}</span>
        </div>
      )}
      {children}
      {open !== null && (
        <HotelGalleryDialog
          name={label}
          photos={list}
          index={open}
          onIndex={setOpen}
          host={host}
          onClose={() => {
            setOpen(null);
            opener.current?.focus();
          }}
        />
      )}
    </div>
  );
}

const FOCUSABLE = "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])";

/** Galerie plein écran accessible : dialogue modal, Échap, flèches, focus gardé dans la boîte. */
export function HotelGalleryDialog({ name, photos, index, onIndex, onClose, host }) {
  const { t, isRTL } = useHotelMediaText();
  const titleId = useId();
  const box = useRef(null);
  const closeBtn = useRef(null);
  const n = photos.length;
  const move = (d) => onIndex((i) => (i + d + n) % n);
  const moveRef = useRef(move);
  const closeRef = useRef(onClose);
  useEffect(() => {
    moveRef.current = move;
    closeRef.current = onClose;
  });

  useEffect(() => {
    closeBtn.current?.focus();
    const ownDoc = box.current?.ownerDocument || document;
    const prev = ownDoc.body.style.overflow;
    ownDoc.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const forward = e.key === "ArrowRight" ? !isRTL : isRTL;
        moveRef.current(forward ? 1 : -1);
      } else if (e.key === "Tab" && box.current) {
        const items = [...box.current.querySelectorAll(FOCUSABLE)];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && ownDoc.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && ownDoc.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    ownDoc.addEventListener("keydown", onKey);
    return () => {
      ownDoc.removeEventListener("keydown", onKey);
      ownDoc.body.style.overflow = prev;
    };
  }, [isRTL]);

  const photo = photos[index] || photos[0];
  if (!photo) return null;
  const alt = photo.alt || `${name} — ${t("photo_of", { i: index + 1, n })}`;

  // Portail vers le <body> du document de la carte (celui de l'aperçu de
  // l'éditeur quand la fiche y est affichée) : une carte animée (transform)
  // ne doit pas servir de cadre à la galerie. `mk` : couleurs et polices du site.
  const doc = host || (typeof document !== "undefined" ? document : null);
  if (!doc) return null;
  return createPortal(
    <div className="mk hm-gallery" onClick={onClose}>
      <div ref={box} className="hm-gallery-box" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="hm-gallery-head">
          <h2 id={titleId} className="hm-gallery-title">{t("dialog", { name })}</h2>
          <span className="hm-gallery-count" aria-live="polite">{t("photo_of", { i: index + 1, n })}</span>
          <button ref={closeBtn} type="button" className="hm-gallery-close" onClick={onClose} aria-label={t("close")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <figure className="hm-gallery-figure">
          <MediaImg key={photo.url} src={photo.url} sizes="(min-width: 1000px) 960px, 100vw" alt={alt} decoding="async" />
          {photo.alt && <figcaption>{photo.alt}</figcaption>}
        </figure>
        {n > 1 && (
          <div className="hm-gallery-nav">
            <button type="button" onClick={() => move(-1)} aria-label={t("prev")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="hm-flip"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
            <ol className="hm-gallery-thumbs">
              {photos.map((p, i) => (
                <li key={p.url}>
                  <button type="button" aria-current={i === index ? "true" : undefined} aria-label={t("photo_of", { i: i + 1, n })} onClick={() => onIndex(i)}>
                    <MediaImg src={p.url} sizes="64px" alt="" loading="lazy" decoding="async" />
                  </button>
                </li>
              ))}
            </ol>
            <button type="button" onClick={() => move(1)} aria-label={t("next")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="hm-flip"><path d="M9 6l6 6-6 6" /></svg>
            </button>
          </div>
        )}
      </div>
    </div>,
    doc.body
  );
}
