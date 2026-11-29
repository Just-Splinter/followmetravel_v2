// Couverture d'une carte « circuit » à la réservation : les hôtels des étapes en carrousel
// animé (fondu + léger zoom), chacun légendé « Étape 1 · Le Caire » + nom et étoiles.
// Défile seul quand la carte est à l'écran, s'arrête au survol / au focus, jamais avec
// « réduire les animations » ; les pastilles permettent de choisir une étape.
import { useEffect, useRef, useState } from "react";
import MediaImg from "../MediaImg";

const DELAY = 3800;

export default function CircuitCover({ stages, fallback = [], sizes = "(min-width: 640px) 240px, 100vw", t, nightsLabel }) {
  const slides = stages.map((s, i) => ({ ...s, url: s.photo || fallback[i % Math.max(1, fallback.length)] || "" }));
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const box = useRef(null);
  const n = slides.length;

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (n < 2 || paused || !visible) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const id = setInterval(() => setIdx((i) => (i + 1) % n), DELAY);
    return () => clearInterval(id);
  }, [n, paused, visible]);

  const cur = slides[idx] || slides[0];
  if (!cur) return null;
  return (
    <div
      ref={box}
      className="bk2-ccv"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {slides.map((s, i) => (
        <div key={i} className={`bk2-ccv-slide${i === idx ? " is-on" : ""}`} aria-hidden={i !== idx}>
          {s.url ? <MediaImg src={s.url} sizes={sizes} alt="" loading="lazy" decoding="async" /> : <span className="bk2-ccv-empty" />}
        </div>
      ))}
      {/* Photo de l'hôtel : son nom en légende. Photo du voyage (hôtel sans photo) : l'étape et la
          ville seulement, pour ne pas la présenter comme celle de l'hôtel. */}
      <div className="bk2-ccv-cap">
        <small>
          {t("pr_stage").replace("{n}", String(idx + 1))}
          {cur.photo && cur.city ? ` · ${cur.city}` : ""}
          {cur.nights ? ` · ${nightsLabel(cur.nights)}` : ""}
        </small>
        {cur.photo ? (
          <b>
            {cur.name}
            {cur.stars > 0 && !/★/.test(cur.name) && <span aria-label={`${cur.stars} ★`}> {"★".repeat(cur.stars)}</span>}
          </b>
        ) : (
          cur.city && <b>{cur.city}</b>
        )}
      </div>
      {n > 1 && (
        <div className="bk2-ccv-dots">
          {slides.map((s, i) => (
            <button
              key={i}
              type="button"
              className={i === idx ? "is-on" : ""}
              aria-label={`${t("pr_stage").replace("{n}", String(i + 1))} : ${s.name}`}
              aria-current={i === idx ? "true" : undefined}
              onClick={() => setIdx(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
