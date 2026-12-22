import { useLocale } from "./i18n";
import { Arrow } from "./ui";
import { useOmraMoney } from "./useOmraMoney";
import { omraMinPrice, omraText, omraTitle } from "../services/omra";

/**
 * Étape 1 du choix d'une Omra : une carte par programme, en rangée qui défile à
 * l'horizontale (scroll-snap, tactile). Choisir une carte ouvre la page du
 * programme (OmraProgramPage) : dates, puis détails et réservation. Un seul
 * programme s'affiche aussi en carte — la page enchaîne alors direct sur les dates.
 */
export default function OmraProgramCards({ list, onPick }) {
  const { t, locale } = useLocale();
  const money = useOmraMoney();

  return (
    <div className="om-progcards" role="list">
      {list.map((o) => {
        const title = omraTitle(o, locale);
        const subtitle = omraText(o, locale, "subtitle");
        const arTitle = locale !== "ar" ? o.text?.ar?.title : "";
        const min = omraMinPrice(o);
        const deps = (o.departures || []).filter((d) => d.from).length;
        const meta = [o.airline, o.departureCity, o.duration].filter(Boolean);
        return (
          <div key={o.$id} role="listitem" className="om-progcard-wrap">
            <button type="button" className="om-progcard" onClick={() => onPick(o)}>
              <span className="om-progcard-year">
                {o.hijriYear ? `${o.hijriYear} ${t("om_hijri")} · ${o.year}` : `${t("om_title")} ${o.year}`}
              </span>
              <span className="om-progcard-titles">
                <b className="om-progcard-ttl">{title}</b>
                {arTitle && <em className="om-pack-ar" lang="ar">{arTitle}</em>}
              </span>
              {subtitle && <span className="om-progcard-sub">{subtitle}</span>}
              {meta.length > 0 && (
                <span className="om-progcard-meta">
                  {meta.map((m, i) => (
                    <span key={i}><bdi>{m}</bdi></span>
                  ))}
                </span>
              )}
              <span className="om-progcard-foot">
                <span className="om-progcard-prices">
                  {deps > 0 && (
                    <span className="om-progcard-deps">
                      {deps <= 1 ? t("om_dep_one") : t("om_dep_many").replace("{n}", deps)}
                    </span>
                  )}
                  {min > 0 && (
                    <span className="om-progcard-from">
                      {t("om_from")} <b>{money(min)}</b> <i>/ {t("om_pk_pp")}</i>
                    </span>
                  )}
                </span>
                <span className="om-progcard-go">
                  {t("om_choose")}
                  <span className="mk-roundgo" aria-hidden="true"><Arrow size={14} /></span>
                </span>
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
