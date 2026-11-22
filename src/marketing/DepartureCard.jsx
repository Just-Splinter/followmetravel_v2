import { useLocale } from "./i18n";
import { dayLabel } from "./homeData";

/* Icônes des badges (places restantes, départ confirmé, complet). */
const ICON_SEATS = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="9" cy="7.5" r="3.5" />
    <path d="M2.5 19.2c0-3.4 2.9-5.7 6.5-5.7s6.5 2.3 6.5 5.7c0 .7-.5 1.1-1.1 1.1H3.6c-.6 0-1.1-.4-1.1-1.1Z" />
    <circle cx="16.8" cy="8.5" r="2.8" opacity=".75" />
    <path d="M16.2 13.6c3.1-.3 5.3 1.7 5.3 4.6 0 .6-.4 1-1 1h-3.4c.1-2.2-.3-4.1-.9-5.6Z" opacity=".75" />
  </svg>
);
const ICON_OK = (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="currentColor" />
    <path d="M7.5 12.4l3 3 6-6.4" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const ICON_FULL = (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" fill="currentColor" />
    <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);
const ICON_SEASON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2.8l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7Z" />
  </svg>
);
const CHECK = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

/** Moins de places que ce seuil : badge « N places restantes ». */
export const FEW_SEATS_BADGE = 6;

/**
 * Carte d'un départ, partagée par la fiche voyage (« Dates de départ ») et la
 * réservation (« Votre départ ») : dates en clair, jours de la semaine, badges
 * à icône (places restantes, départ confirmé, complet, supplément), rond de
 * choix puis coche. Sélection en noir (règle des boutons).
 * `asRadio` : choix exclusif dans un role="radiogroup" (réservation) ; sinon
 * bouton « pressé » (fiche voyage).
 */
export default function DepartureCard({ startIso, endIso = "", fallback = "", remaining = null, guaranteed = false, closed = false, supplement = "", fromPrice = null, season = "", on = false, onClick, asRadio = false }) {
  const { t, locale } = useLocale();
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  const short = { day: "numeric", month: "short" };
  const week = { weekday: "short" };
  const range = startIso ? `${dayLabel(startIso, locale, short)}${endIso ? ` → ${dayLabel(endIso, locale, short)}` : ""}` : fallback;
  const days = startIso ? `${dayLabel(startIso, locale, week)}${endIso ? ` → ${dayLabel(endIso, locale, week)}` : ""} · ${startIso.slice(0, 4)}` : "";
  const few = !closed && remaining !== null && remaining > 0 && remaining <= FEW_SEATS_BADGE;
  const state = asRadio ? { role: "radio", "aria-checked": on } : { "aria-pressed": on };
  return (
    <button type="button" className={`mk-pk-ticket${closed ? " is-full" : ""}${on ? " is-on" : ""}`} disabled={closed} onClick={() => !closed && onClick?.()} {...state}>
      <em>{on ? t("pk_date_selected") : t("pk_date_label")}</em>
      <b>{range}</b>
      {days && <small className="mk-pk-ticket-days">{days}</small>}
      {/* Prix « dès » de ce départ (suppléments des hôtels et du départ compris) : comparer les dates. */}
      {fromPrice > 0 && !closed && (
        <small className="mk-pk-ticket-price">
          {t("pk_date_from")} <b>{nf.format(fromPrice)} DH</b> {t("pk_date_per")}
        </small>
      )}
      {(closed || few || (guaranteed && !closed) || supplement || season) && (
        <small className="mk-pk-ticket-meta">
          {season && <i className="is-season">{ICON_SEASON}{season}</i>}
          {closed && <i className="is-full">{ICON_FULL}{t("pk_date_full")}</i>}
          {few && <i className="is-low">{ICON_SEATS}{remaining === 1 ? t("pk_date_few1") : t("pk_date_few").replace("{n}", String(remaining))}</i>}
          {guaranteed && !closed && <i className="is-ok">{ICON_OK}{t("pk_date_guaranteed")}</i>}
          {supplement && !closed && <i>{supplement}</i>}
        </small>
      )}
      <span className="mk-pk-ticket-check" aria-hidden="true">{on && CHECK}</span>
    </button>
  );
}
