import { Fragment } from "react";
import { useLocale } from "./i18n";
import { Reveal } from "./ui";
import { useOmraMoney } from "./useOmraMoney";
import {
  cityLabel,
  formulasByTier,
  hotelName,
  mealLabel,
  omraMinPrice,
  omraRooms,
  omraText,
  omraTitle,
  roomLabel,
  tierLabel,
} from "../services/omra";
import { cityNights, departureStays, formatDay, formatRange, nightsWord, starsOf, stayCities } from "./omraView";

/** Flèche de séquence (retournée en RTL par la feuille de style). */
export const SeqArrow = () => <span className="om-seq" aria-hidden="true">→</span>;

/** « Makkah · 8 nuits → Madinah · 6 nuits » */
export function StaysChain({ departure }) {
  const { locale } = useLocale();
  const stays = departureStays(departure);
  if (!stays.length) return null;
  return (
    <span className="om-stays">
      {stays.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && <SeqArrow />}
          <span className="om-stay">
            {cityLabel(s.city, locale)} <b>{s.nights}</b> {nightsWord(s.nights, locale)}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** Dates d'un départ : « 27 nov. → 7 déc. 2026 ». */
export function DepartureDates({ departure }) {
  const { locale } = useLocale();
  const r = formatRange(departure?.from, departure?.to, locale);
  return (
    <span className="om-dates">
      {r.from}
      {r.to && (
        <>
          {" "}
          <SeqArrow /> {r.to}
        </>
      )}
    </span>
  );
}

/** Hôtel d'une formule : nom, étoiles, repas, « ou équivalent », distance. */
export function HotelCell({ h }) {
  const { t, locale } = useLocale();
  const name = hotelName(h, locale);
  if (!name) return <span className="om-hotel om-hotel--none">—</span>;
  return (
    <span className="om-hotel">
      <b className="om-hotel-name">{name}</b>
      {h.stars > 0 && (
        <span className="om-hotel-stars" aria-label={`${h.stars}★`}>
          {starsOf(h.stars)}
        </span>
      )}
      <span className="om-hotel-tags">
        {h.meals && <span className="om-meal">{mealLabel(h.meals, locale)}</span>}
        {h.orEquivalent && <span className="om-oreq">{t("om_or_eq")}</span>}
        {h.distance && <bdi className="om-dist">{h.distance}</bdi>}
      </span>
    </span>
  );
}

/** Tableau formules × chambres, regroupé par gamme (devient des cartes sur téléphone). */
export function FormulasTable({ o }) {
  const { t, locale } = useLocale();
  const money = useOmraMoney();
  const cities = stayCities(o);
  const rooms = omraRooms(o);
  const groups = formulasByTier(o);
  const cityHead = (c) => {
    const n = cityNights(o, c);
    return `${t("om_hotel_in").replace("{city}", cityLabel(c, locale))}${n ? ` · ${n} ${nightsWord(n, locale)}` : ""}`;
  };
  const cols = cities.length + rooms.length;
  const numberOf = new Map(groups.flatMap((g) => g.formulas).map((f, i) => [f.id, i + 1]));
  return (
    <div className="om-ftable-wrap">
      <table className="om-ftable">
        <thead>
          <tr>
            {cities.map((c) => (
              <th key={c} scope="col" className="om-ftable-hotel">{cityHead(c)}</th>
            ))}
            {rooms.map((r) => (
              <th key={r.key} scope="col" className="om-ftable-price">
                {roomLabel(r.key, locale)}
                <i>{t("om_pk_pp")}</i>
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((g, gi) => (
          <tbody key={g.tier?.id || `loose-${gi}`}>
            {g.tier && (
              <tr className="om-ftable-tier">
                <th colSpan={cols} scope="colgroup">{tierLabel(g.tier, locale)}</th>
              </tr>
            )}
            {g.formulas.map((f) => (
                <tr key={f.id} className="om-ftable-row" data-n={t("om_formula_n").replace("{n}", numberOf.get(f.id))}>
                  {cities.map((c) => (
                    <td key={c} className="om-ftable-hotel" data-label={cityHead(c)}>
                      <HotelCell h={f[c]} />
                    </td>
                  ))}
                  {rooms.map((r) => (
                    <td key={r.key} className="om-ftable-price" data-label={roomLabel(r.key, locale)}>
                      {f.prices[r.key] > 0 ? <b>{money(f.prices[r.key])}</b> : <span className="om-na">—</span>}
                    </td>
                  ))}
                </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Vols : affichés tels que saisis (date ISO mise en forme). */
export function FlightsTable({ flights }) {
  const { t, locale } = useLocale();
  if (!flights?.length) return null;
  const has = (k) => flights.some((f) => f[k]);
  const cols = [
    ["route", t("om_fl_route")],
    ["date", t("om_fl_date")],
    ["number", t("om_fl_number")],
    ["dep", t("om_fl_dep")],
    ["arr", t("om_fl_arr")],
  ].filter(([k]) => has(k));
  const val = (f, k) => (k === "date" ? formatDay(f.date, locale, false) : f[k]);
  return (
    <table className="om-fl">
      <thead>
        <tr>
          {cols.map(([k, l]) => (
            <th key={k} scope="col">{l}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {flights.map((f, i) => (
          <tr key={i}>
            {cols.map(([k, l]) => (
              <td key={k} data-label={l} className={`om-fl-${k}`}>
                {f[k] ? <bdi>{val(f, k)}</bdi> : "—"}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Un programme Omra complet, tel que le flyer : départs, formules, vols, inclus. */
export default function OmraProgram({ o, onBook }) {
  const { t, locale } = useLocale();
  const money = useOmraMoney();
  const title = omraTitle(o, locale);
  const subtitle = omraText(o, locale, "subtitle");
  const includes = omraText(o, locale, "includes");
  const notes = omraText(o, locale, "notes");
  const arTitle = locale !== "ar" ? o.text?.ar?.title : "";
  const min = omraMinPrice(o);
  const departures = (o.departures || []).filter((d) => d.from);
  const meta = [
    o.airline && [t("om_airline"), o.airline],
    o.departureCity && [t("om_pk_departure"), o.departureCity],
    o.duration && [t("om_pk_duration"), o.duration],
  ].filter(Boolean);

  return (
    <article className="om-prog">
      <span className="om-pack-year">
        {o.hijriYear ? `${o.hijriYear} ${t("om_hijri")} · ${o.year}` : `${t("om_title")} ${o.year}`}
      </span>

      <Reveal className="om-prog-head">
        <div className="om-prog-titles">
          <h3>{title}</h3>
          {arTitle && <span className="om-pack-ar" lang="ar">{arTitle}</span>}
          {subtitle && <p className="om-prog-sub">{subtitle}</p>}
        </div>
        {min > 0 && (
          <div className="om-prog-from">
            <span>{t("om_from")}</span>
            <b>{money(min)}</b>
            <i>/ {t("om_pk_pp")}</i>
          </div>
        )}
      </Reveal>

      {meta.length > 0 && (
        <dl className="om-pack-meta om-prog-meta">
          {meta.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd><b><bdi>{v}</bdi></b></dd>
            </div>
          ))}
        </dl>
      )}

      {departures.length > 0 && (
        <section className="om-prog-sec">
          <h4 className="om-prog-cap">{t("om_departures")}</h4>
          <div className="om-deps">
            {departures.map((d) => (
              <div className="om-dep" key={d.id}>
                <b><DepartureDates departure={d} /></b>
                {d.label && <span className="om-dep-label">{d.label}</span>}
                <StaysChain departure={d} />
              </div>
            ))}
          </div>
        </section>
      )}

      {o.formulas?.length > 0 && (
        <section className="om-prog-sec">
          <h4 className="om-prog-cap">{t("om_formulas")}</h4>
          <FormulasTable o={o} />
          <p className="om-prog-small">
            {t("om_price_pp")}
            {o.childPrice > 0 && (
              <>
                {" "}
                {t("om_pk_child")} : <b>{money(o.childPrice)}</b>.
              </>
            )}
          </p>
          {o.extraNote && <p className="om-prog-extra" dir="auto">{o.extraNote}</p>}
        </section>
      )}

      {(o.flights?.length > 0 || includes.length > 0 || notes.length > 0) && (
        <div className="om-prog-cols">
          {o.flights?.length > 0 && (
            <section className="om-prog-sec">
              <h4 className="om-prog-cap">{t("om_flights")}</h4>
              <FlightsTable flights={o.flights} />
            </section>
          )}
          {(includes.length > 0 || notes.length > 0) && (
            <section className="om-prog-sec">
              {includes.length > 0 && (
                <>
                  <h4 className="om-prog-cap">{t("om_includes")}</h4>
                  <ul className="om-pack-inc om-prog-inc">
                    {includes.map((x, j) => <li key={j}>{x}</li>)}
                  </ul>
                </>
              )}
              {notes.length > 0 && (
                <>
                  <h4 className="om-prog-cap">{t("om_notes")}</h4>
                  <ul className="om-prog-notes">
                    {notes.map((x, j) => <li key={j}>{x}</li>)}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>
      )}

      <footer className="om-prog-foot">
        <p>{t("om_pk_note")}</p>
        <div className="om-prog-foot-act">
          {min > 0 && (
            <span className="om-prog-foot-from">
              {t("om_from")} <b>{money(min)}</b>
            </span>
          )}
          <button className="om-book-btn" onClick={() => onBook(o)}>{t("om_book_prog")}</button>
        </div>
      </footer>
    </article>
  );
}
