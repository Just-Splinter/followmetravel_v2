import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTravelData } from "../context/TravelDataContext";
import { isSiteDoc } from "../services/siteDocs";
import { localizeData } from "../services/translate";
import { useLocale } from "./i18n";
import Header from "./Header";
import { Footer } from "./Sections";
import { Arrow, FavoriteButton } from "./ui";
import QuickPrice from "./QuickPrice";
import GeoMap from "./GeoMap";
import { resolvePlace } from "./geo";
import { useClickOutside } from "../components/ClickOutSide";
import { usePageMeta } from "./usePageMeta";
import { breadcrumbJsonLd, packageHref } from "./seo";
import { seoFaq, useSeoPage, withSeo } from "../services/seoPages";
import { faqJsonLd } from "./destinations";
import FaqSection from "./FaqSection";
import MediaImg from "./MediaImg";
import { useEvents } from "../context/EventsContext";
import { SiteGridSkeleton } from "../components/skeleton/SiteSkeletons";
import { NO_FILTERS, activeFilterCount, matchesFilters, readFilters, searchFacets, toggleIn, tripFacts, writeFilters } from "./searchFilters";
import "./marketing.css";
import { mandatoryFees } from "./packageOptions";
import { cityIndex, tripCities, visitsCity } from "./tripPlaces";
import { flightIncluded } from "./packageChapters";
import { FlightTag } from "./HomeSections";

const SEARCH_LD = breadcrumbJsonLd([["Accueil", "/"], ["Voyages", "/search"]]);

/* ─── Small icons ────────────────────────────────────────────────────────── */
const Ico = {
  list: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>,
  grid: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></svg>,
  rows: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="4" y="4" width="16" height="7" rx="1" /><rect x="4" y="14" width="16" height="6" rx="1" /></svg>,
  filter: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 6h16M7 12h10M10 18h4" /></svg>,
  star: <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9L12 2.6z" /></svg>,
};

const parse = (p) => { try { return JSON.parse(p.data) || {}; } catch { return {}; } };

/* ─── Dual-handle price slider ───────────────────────────────────────────── */
function PriceSlider({ bounds, value, onChange }) {
  const [lo, hi] = value;
  const [bLo, bHi] = bounds;
  const span = Math.max(1, bHi - bLo);
  const pct = (v) => ((v - bLo) / span) * 100;
  return (
    <div className="mk-sr-slider">
      <div className="mk-sr-slider-track">
        <div
          className="mk-sr-slider-fill"
          style={{ insetInlineStart: `${pct(lo)}%`, width: `${pct(hi) - pct(lo)}%` }}
        />
      </div>
      <input type="range" min={bLo} max={bHi} step={100} value={lo}
        onChange={(e) => onChange([Math.min(Number(e.target.value), hi - 100), hi])} />
      <input type="range" min={bLo} max={bHi} step={100} value={hi}
        onChange={(e) => onChange([lo, Math.max(Number(e.target.value), lo + 100)])} />
    </div>
  );
}

/* ─── Main page ──────────────────────────────────────────────────────────── */
export default function SearchPage() {
  const { packages, destinations, adventures, loading: fetching, ready } = useTravelData();
  // Catalogue pas encore chargé (premier rendu compris) : squelette des résultats, jamais « aucun résultat ».
  const loading = fetching || !ready;
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const nf = useMemo(() => new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA"), [locale]);

  const seoPage = useSeoPage("search");
  // FAQ seulement si l'équipe en a défini une (dashboard SEO) : affichée sous les résultats + FAQPage.
  const faq = useMemo(() => seoFaq(seoPage), [seoPage]);
  const jsonLd = useMemo(() => [SEARCH_LD, faqJsonLd(faq)].filter(Boolean), [faq]);
  usePageMeta(...withSeo(seoPage, t("search_meta_title"), t("search_meta_desc"), { path: "/search", jsonLd }));

  /* items */
  const items = useMemo(
    () =>
      (packages || [])
        .filter((p) => !isSiteDoc(p))
        .map((p) => {
          const raw = parse(p);
          const d = localizeData(raw, locale);
          return {
            id: p.$id,
            title: p.title || d.destination || "—",
            country: p.country || "—",
            destId: p.destinations || "",
            advIds: typeof p.adventures === "string" && p.adventures ? [p.adventures] : p.adventures || [],
            img: d.heroBg || null,
            price: p.basePrice ?? 0,
            rating: p.rating ?? null,
            durationLabel: d.durationLabel || "",
            formules: Array.isArray(d.hotelCategories) ? d.hotelCategories.length : 0,
            departureDates: d.departureDates || [],
            departures: Array.isArray(d.departureDates) ? d.departureDates.length : 0,
            featured: !!p.featured,
            // Vol compris dans le prix (section « Offre comprend »).
            flight: flightIncluded(d),
            tagline: d.tagline || d.subtitleItalic || "",
            // Mois de départ, durée, départ confirmé, pension, étoiles (données non traduites).
            facts: tripFacts(raw),
            // Villes du parcours (recherche « Istanbul », « Louxor »… — la destination reste le pays).
            cities: tripCities(raw, p.title || "", p.country || ""),
            // Frais obligatoires (visa…) annoncés sous le prix « dès ».
            fees: mandatoryFees(d),
          };
        }),
    [packages, locale]
  );

  const bounds = useMemo(() => {
    const prices = items.map((i) => i.price).filter((n) => n > 0);
    if (!prices.length) return [0, 20000];
    return [Math.floor(Math.min(...prices) / 500) * 500, Math.ceil(Math.max(...prices) / 500) * 500];
  }, [items]);

  /* filters */
  const [view, setView] = useState("grid");
  const [sortBy, setSortBy] = useState("default");
  const [page, setPage] = useState(1);
  // Filtres dans l'URL (lien partageable) : destination, pays, envies, mois de départ
  // (repris de ?date= de la recherche de l'accueil), durée, départ confirmé, pension, étoiles.
  const filters = useMemo(() => readFilters(searchParams), [searchParams]);
  const { dest: destId, country, city } = filters;
  const selAdv = useMemo(() => Object.fromEntries(filters.adventures.map((id) => [id, true])), [filters.adventures]);
  // Thèmes (collection « adventures ») avec au moins un voyage en ligne, ou cochés (pour pouvoir les retirer).
  const themes = useMemo(
    () => (adventures || []).filter((a) => selAdv[a.$id] || items.some((i) => i.advIds.includes(a.$id))),
    [adventures, items, selAdv]
  );
  /** Change des filtres : `patch` (objet, ou fonction des filtres actuels) ; retour à la page 1. */
  const update = useCallback((patch) => {
    setSearchParams((prev) => {
      const cur = readFilters(prev);
      return writeFilters(prev, { ...cur, ...(typeof patch === "function" ? patch(cur) : patch) });
    }, { replace: true });
    setPage(1);
  }, [setSearchParams]);
  const [minRating, setMinRating] = useState(0);
  // Aucun voyage noté : le tri et le filtre par note n'ont pas de sens, on les masque.
  const hasRatings = items.some((i) => Number(i.rating) > 0);
  const [range, setRange] = useState(null); // [lo, hi] | null = full
  const [drawer, setDrawer] = useState(false);
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [pill, setPill] = useState(null); // 'price' | 'moods' | null
  const pillRef = useRef(null);
  useClickOutside(pillRef, () => setPill(null));

  const [lo, hi] = range ?? bounds;

  const countries = useMemo(
    () => [...new Set(items.map((i) => i.country).filter((c) => c && c !== "—"))].sort(),
    [items]
  );

  /* destination facet (CMS names when readable, else countries) */
  const facet = useMemo(() => {
    if (destinations?.length) {
      // Destinations sans voyage en ligne masquées (sauf celle choisie, pour pouvoir la retirer).
      return destinations
        .map((d) => ({
          key: d.$id, label: d.name,
          count: items.filter((i) => i.destId === d.$id).length,
          active: destId === d.$id,
          toggle: () => update((f) => ({ dest: f.dest === d.$id ? "" : d.$id })),
        }))
        .filter((f) => f.count > 0 || f.active);
    }
    return countries.map((c) => ({
      key: c, label: c,
      count: items.filter((i) => i.country === c).length,
      active: country === c,
      toggle: () => update((f) => ({ country: f.country === c ? "" : c })),
    }));
  }, [destinations, countries, items, destId, country, update]);

  const geoMarkers = useMemo(() => {
    const groups = {};
    items.forEach((i) => {
      const place = resolvePlace(i.title, i.country);
      if (!place) return;
      const g = (groups[place.key] ||= { lat: place.latlng[0], lng: place.latlng[1], count: 0, country: i.country, label: place.key });
      g.count += 1;
    });
    return Object.values(groups).map((g) => ({
      ...g,
      active: country === g.country,
      onClick: () => update((f) => ({ country: f.country === g.country ? "" : g.country })),
    }));
  }, [items, country, update]);

  const quick = useMemo(() => {
    const [a, b] = bounds;
    const step = Math.round((b - a) / 4 / 500) * 500 || 500;
    return [
      { label: `${t("sr_under")} ${nf.format(a + step)} DH`, lo: a, hi: a + step },
      { label: `${nf.format(a + step)} – ${nf.format(a + 2 * step)} DH`, lo: a + step, hi: a + 2 * step },
      { label: `${nf.format(a + 2 * step)} – ${nf.format(a + 3 * step)} DH`, lo: a + 2 * step, hi: a + 3 * step },
      { label: `${t("sr_over")} ${nf.format(a + 3 * step)} DH`, lo: a + 3 * step, hi: b },
    ];
  }, [bounds, nf, t]);

  const histo = useMemo(() => {
    const N = 12;
    const [a, b] = bounds;
    const span = Math.max(1, b - a);
    const buckets = Array(N).fill(0);
    items.forEach((i) => {
      if (i.price <= 0) return;
      const k = Math.min(N - 1, Math.floor(((i.price - a) / span) * N));
      buckets[k] += 1;
    });
    const max = Math.max(1, ...buckets);
    return buckets.map((v) => v / max);
  }, [items, bounds]);

  // Filtres proposés : chacun n'apparaît que s'il a au moins 2 valeurs dans le catalogue.
  const facets = useMemo(() => searchFacets(items.map((i) => i.facts), filters), [items, filters]);
  const monthFmt = useMemo(
    () => new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { month: "long", year: "numeric" }),
    [locale]
  );
  const monthLabel = (key) => {
    const [y, m] = key.split("-").map(Number);
    const s = monthFmt.format(new Date(y, m - 1, 1));
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  const results = useMemo(() => {
    let list = items.filter((i) => matchesFilters(i.facts, filters));
    if (featuredOnly) list = list.filter((i) => i.featured);
    if (destId) list = list.filter((i) => i.destId === destId);
    if (country) list = list.filter((i) => i.country === country);
    if (city) list = list.filter((i) => visitsCity(i, city));
    const adv = Object.keys(selAdv).filter((k) => selAdv[k]);
    if (adv.length) list = list.filter((i) => adv.some((a) => i.advIds.includes(a)));
    list = list.filter((i) => i.price >= lo && i.price <= hi);
    if (minRating > 0) list = list.filter((i) => (i.rating ?? 0) >= minRating);
    if (sortBy === "price_asc") list.sort((a, b) => a.price - b.price);
    if (sortBy === "price_desc") list.sort((a, b) => b.price - a.price);
    if (sortBy === "rating") list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    if (sortBy === "name") list.sort((a, b) => a.title.localeCompare(b.title));
    return list;
  }, [items, filters, destId, country, city, selAdv, lo, hi, minRating, sortBy, featuredOnly]);

  // Villes du catalogue (la ville choisie reste affichée pour pouvoir la retirer).
  const cityFacet = useMemo(() => {
    const list = cityIndex(items);
    if (city && !list.some((c) => c.name.toLowerCase() === city.toLowerCase())) list.unshift({ name: city, count: items.filter((i) => visitsCity(i, city)).length });
    return list;
  }, [items, city]);

  // Recherche par filtres : ce que les visiteurs cherchent et, surtout, ce
  // qu'ils ne trouvent pas (results: 0) — suivi après 1,5 s sans changement.
  const { trackSearch } = useEvents();
  const lastTracked = useRef("");
  useEffect(() => {
    if (loading) return;
    const destName = destinations.find((d) => d.$id === destId)?.name;
    const moods = adventures.filter((a) => selAdv[a.$id]).map((a) => a.name);
    const parts = [
      destName, country, city, ...moods, range ? `${lo}-${hi} DH` : null,
      ...filters.months, ...filters.durations.map((k) => `durée ${k}`), filters.guaranteed ? "départ confirmé" : null,
      ...filters.boards.map((k) => `pension ${k}`), ...filters.stars.map((n) => `${n}★`),
    ].filter(Boolean);
    if (!parts.length) return;
    const label = parts.join(" · ");
    const timer = setTimeout(() => {
      if (label === lastTracked.current) return;
      lastTracked.current = label;
      trackSearch({ label, action: "filters", results: results.length });
    }, 1500);
    return () => clearTimeout(timer);
  }, [loading, destinations, adventures, destId, country, city, selAdv, filters, range, lo, hi, results.length, trackSearch]);

  // Grille : 12 = lignes pleines en 2, 3 ou 4 colonnes (mobile en 2 colonnes).
  const pageSize = view === "list" ? 5 : 12;
  const pages = Math.max(1, Math.ceil(results.length / pageSize));
  const slice = results.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => { if (page > pages) setPage(1); }, [pages, page]);

  const activeCount = activeFilterCount(filters) + (range ? 1 : 0) + (minRating ? 1 : 0) + (featuredOnly ? 1 : 0);

  const reset = () => {
    update(NO_FILTERS); setMinRating(0); setRange(null); setSortBy("default"); setFeaturedOnly(false);
  };

  /** Bloc de filtre à choix multiple (pastilles) ; rien si le filtre n'a pas de valeurs. */
  const chipBlock = (title, options, isOn, onToggle) => options.length > 0 && (
    <section className="mk-sr-block">
      <h4>{title}</h4>
      <ul className="mk-sr-fchips" role="group" aria-label={title}>
        {options.map((o) => (
          <li key={o.key}>
            <button type="button" aria-pressed={isOn(o.key)} className={`mk-sr-fchip${isOn(o.key) ? " is-on" : ""}`} onClick={() => onToggle(o.key)}>
              {o.label} <span>({o.count})</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  // carry the hero-form context (travellers, wished date) into the package page
  const hrefOf = (it) => packageHref(it.id, it.title, { adults: searchParams.get("adults"), date: searchParams.get("date") });
  const go = (it) => navigate(hrefOf(it));
  // Titre en vrai lien (suivi par les moteurs) ; le clic reste géré par la carte.
  const titleLink = (it) => (
    <a href={hrefOf(it)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); go(it); }}>{it.title}</a>
  );

  /* ── sidebar ── */
  const sidebar = (
    <div className="mk-sr-side">
      {/* live map — one pin per resolved location, click filters */}
      {geoMarkers.length > 0 && <GeoMap markers={geoMarkers} height={235} className="mk-sr-geomap" />}

      {facet.length > 0 && (
      <section className="mk-sr-block">
        <h4>{t("sr_dests")}</h4>
        <ul className="mk-sr-cols">
          {facet.map((f) => (
            <li key={f.key}>
              <button className={f.active ? "is-active" : ""} onClick={f.toggle}>
                {f.label} <span>({f.count})</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      )}

      {cityFacet.length > 0 && (
        <section className="mk-sr-block">
          <h4>{t("sr_cities")}</h4>
          <ul className="mk-sr-cols">
            {cityFacet.map((c) => {
              const on = city.toLowerCase() === c.name.toLowerCase();
              return (
                <li key={c.name}>
                  <button className={on ? "is-active" : ""} aria-pressed={on} onClick={() => update({ city: on ? "" : c.name })}>
                    {c.name} <span>({c.count})</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {chipBlock(
        t("sr_f_month"),
        facets.months.map((m) => ({ ...m, label: monthLabel(m.key) })),
        (k) => filters.months.includes(k),
        (k) => update((f) => ({ months: toggleIn(f.months, k) }))
      )}
      {chipBlock(
        t("sr_duration"),
        facets.durations.map((d) => ({ ...d, label: t(`dur_${d.key}`) })),
        (k) => filters.durations.includes(k),
        (k) => update((f) => ({ durations: toggleIn(f.durations, k) }))
      )}
      {facets.guaranteed.show && chipBlock(
        t("sr_f_guaranteed"),
        [{ key: "1", count: facets.guaranteed.count, label: t("sr_f_guaranteed_only") }],
        () => filters.guaranteed,
        () => update((f) => ({ guaranteed: !f.guaranteed }))
      )}
      {chipBlock(
        t("sr_f_board"),
        facets.boards.map((b) => ({ ...b, label: t(`board_${b.key}`) })),
        (k) => filters.boards.includes(k),
        (k) => update((f) => ({ boards: toggleIn(f.boards, k) }))
      )}
      {chipBlock(
        t("sr_f_stars"),
        facets.stars.map((s) => ({ ...s, label: Number(s.key) === 1 ? t("stars_one") : t("stars_n").replace("{n}", String(s.key)) })),
        (k) => filters.stars.includes(k),
        (k) => update((f) => ({ stars: toggleIn(f.stars, k) }))
      )}

      {themes.length > 0 && (
        <section className="mk-sr-block">
          <h4>{t("sr_moods")}</h4>
          <ul className="mk-sr-radios">
            {themes.map((a) => (
              <li key={a.$id}>
                <button
                  className={selAdv[a.$id] ? "is-active" : ""}
                  onClick={() => update((f) => ({ adventures: toggleIn(f.adventures, a.$id) }))}
                >
                  <i /> {a.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mk-sr-block">
        <h4>{t("sr_budget")}</h4>
        <PriceSlider bounds={bounds} value={[lo, hi]} onChange={(v) => { setRange(v); setPage(1); }} />
        <div className="mk-sr-slider-labels">
          <span>{nf.format(lo)} DH</span>
          <span>{nf.format(hi)} DH</span>
        </div>
      </section>

      <section className="mk-sr-block">
        <h4>{hasRatings ? `${t("sr_country")} · ${t("flt_rating")}` : t("sr_country")}</h4>
        <div className="mk-sr-selects">
          <div className="mk-sr-selectwrap">
            <select value={country} aria-label={t("sr_country")} onChange={(e) => update({ country: e.target.value })}>
              <option value="">{t("sr_all_countries")}</option>
              {countries.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {hasRatings && (
            <div className="mk-sr-selectwrap">
              <select value={minRating} onChange={(e) => { setMinRating(Number(e.target.value)); setPage(1); }}>
                <option value={0}>{t("sort_rating")} — ★</option>
                {[3, 4, 5].map((n) => <option key={n} value={n}>{n}★+</option>)}
              </select>
            </div>
          )}
        </div>
      </section>

      <section className="mk-sr-block">
        <h4>{t("sr_quick")}</h4>
        <ul className="mk-sr-quick">
          {quick.map((q) => (
            <li key={q.label}>
              <button
                className={range && lo === q.lo && hi === q.hi ? "is-active" : ""}
                onClick={() => { setRange([q.lo, q.hi]); setPage(1); }}
              >
                {q.label}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {activeCount > 0 && (
        <button className="mk-sr-reset" onClick={reset}>{t("flt_reset")} ({activeCount})</button>
      )}
    </div>
  );

  /* ── cards ── */
  const Stars = ({ r }) =>
    // Pas de « 0.0 » : sans note réelle, rien.
    !(Number(r) > 0) ? null : (
      <span className="mk-sr-stars">
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} className={i < Math.round(r) ? "on" : ""}>{Ico.star}</span>
        ))}
        <b>{Number(r).toFixed(1)}</b>
      </span>
    );

  const Specs = ({ it }) => (
    <dl className="mk-sr-specs">
      <div><dt>{t("sr_country")}</dt><dd>{it.country}</dd></div>
      <div><dt>{t("sr_duration")}</dt><dd>{it.durationLabel ? it.durationLabel.split("·").pop().trim() : "—"}</dd></div>
      <div><dt>{t("sr_formules")}</dt><dd>{it.formules || "—"}</dd></div>
      <div><dt>{t("sr_departures")}</dt><dd>{it.departures || "—"}</dd></div>
    </dl>
  );

  const Price = ({ it }) => (
    <div className="mk-sr-price">
      <b>{nf.format(it.price)}<i>DH</i></b>
      <span>{t("sr_per_person")}</span>
      {it.fees.map((f) => (
        <small key={f.label} className="mk-sr-fee">{t("pk_fee_note").replace("{price}", nf.format(f.price)).replace("{label}", f.label)}</small>
      ))}
    </div>
  );

  const ListCard = ({ it }) => (
    <article className="mk-sr-card">
      <figure onClick={() => go(it)}>
        {it.img ? <MediaImg src={it.img} alt={it.title} sizes="(min-width: 900px) 420px, 100vw" loading="lazy" /> : <span className="mk-sr-imgfall">{it.title.charAt(0)}</span>}
        <FavoriteButton id={it.id} label={it.title} />
      </figure>
      <div className="mk-sr-card-body">
        <div className="mk-sr-card-head">
          <div>
            <h3>{titleLink(it)}</h3>
            <div className="mk-sr-sub">
              <span>{it.country}</span>
              <Stars r={it.rating} />
            </div>
          </div>
          <Price it={it} />
        </div>
        <div className="mk-sr-chips">
          {it.durationLabel && <span className="mk-sr-chip">{it.durationLabel}</span>}
          {it.featured && <span className="mk-sr-chip mk-sr-chip--accent">{t("sr_featured")}</span>}
          {it.flight && <FlightTag />}
        </div>
        <Specs it={it} />
        <div className="mk-sr-actions">
          <button className="mk-btn mk-btn--sm mk-btn--action" onClick={() => go(it)}>{t("card_book")}</button>
          <QuickPrice pkgId={it.id} title={it.title} price={it.price} departureDates={it.departureDates} compact />
        </div>
      </div>
    </article>
  );

  const GridCard = ({ it }) => (
    <article className="mk-sr-gcard" onClick={() => go(it)}>
      <figure>
        {it.img ? <MediaImg src={it.img} alt={it.title} sizes="(min-width: 900px) 420px, 100vw" loading="lazy" /> : <span className="mk-sr-imgfall">{it.title.charAt(0)}</span>}
        <span className="mk-trip-shade" aria-hidden="true" />
        {it.featured && <span className="mk-sr-chip mk-sr-chip--accent">{t("sr_featured")}</span>}
        <FavoriteButton id={it.id} label={it.title} />
        <h3>{titleLink(it)}</h3>
      </figure>
      <div className="mk-sr-gcard-meta">
        <span>{[it.country, it.durationLabel].filter(Boolean).join(" · ")}</span>
        <Stars r={it.rating} />
      </div>
      {it.flight && <div className="mk-sr-gcard-tags"><FlightTag /></div>}
      <div className="mk-sr-gcard-foot">
        <Price it={it} />
        <span className="mk-sr-gcard-go"><Arrow size={14} /></span>
      </div>
      <div className="mk-sr-gcard-more">
        <QuickPrice pkgId={it.id} title={it.title} price={it.price} departureDates={it.departureDates} compact />
      </div>
    </article>
  );

  const CompactRow = ({ it }) => (
    <article className="mk-sr-row" onClick={() => go(it)}>
      <figure>{it.img ? <MediaImg src={it.img} sizes="(min-width: 900px) 420px, 100vw" loading="lazy" /> : <span className="mk-sr-imgfall">{it.title.charAt(0)}</span>}</figure>
      <div className="mk-sr-row-main">
        <h3>{titleLink(it)}</h3>
        <span>{it.country}{it.durationLabel ? ` — ${it.durationLabel}` : ""}</span>
      </div>
      <Price it={it} />
    </article>
  );

  const first = results.length ? (page - 1) * pageSize + 1 : 0;
  const last = Math.min(page * pageSize, results.length);

  const flat = new URLSearchParams(window.location.search).has("flat");

  return (
    <div className={`mk ${flat ? "mk--flat" : ""}`}>
      <Header />
      <main>
        <div className="mk-wrap mk-page-head" style={{ paddingBottom: 28 }}>
          <span className="mk-eyebrow">{t("dest_eyebrow")}</span>
          <h1 className="mk-h2" style={{ marginTop: 16 }}>{t("search_title")}</h1>
        </div>

        {/* toolbar */}
        <div className="mk-wrap">
          <div className="mk-sr-toolbar">
            <div className="mk-sr-sort">
              {Ico.filter}
              <label htmlFor="sr-sort">{t("sort_by")}</label>
              <select id="sr-sort" value={sortBy} onChange={(e) => { setSortBy(e.target.value); setPage(1); }}>
                <option value="default">—</option>
                <option value="price_asc">{t("sort_price_asc")}</option>
                <option value="price_desc">{t("sort_price_desc")}</option>
                {hasRatings && <option value="rating">{t("sort_rating")}</option>}
                <option value="name">{t("sort_name")}</option>
              </select>
            </div>

            <div className="mk-sr-views" role="tablist">
              {[
                { k: "list", ico: Ico.list, label: t("sr_view_list") },
                { k: "grid", ico: Ico.grid, label: t("sr_view_grid") },
                { k: "compact", ico: Ico.rows, label: t("sr_view_compact") },
              ].map((v) => (
                <button key={v.k} role="tab" aria-selected={view === v.k}
                  className={view === v.k ? "is-active" : ""}
                  onClick={() => { setView(v.k); setPage(1); }}>
                  {v.ico}<span>{v.label}</span>
                </button>
              ))}
            </div>

            <div className="mk-sr-pager">
              <span>{loading ? "…" : `${first}–${last} ${t("sr_of")} ${results.length} ${t("search_results")}`}</span>
              <button aria-label={t("hero_prev")} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <span style={{ transform: "scaleX(-1)", display: "flex" }}><Arrow size={13} /></span>
              </button>
              <button aria-label={t("hero_next")} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                <Arrow size={13} />
              </button>
            </div>

            <button className="mk-sr-filterbtn" onClick={() => setDrawer(true)}>
              {Ico.filter} {t("search_filters")}{activeCount ? ` (${activeCount})` : ""}
            </button>
          </div>

          {/* pill filters (reference: toggle · price histogram · amenities) */}
          <div className="mk-fl-row" ref={pillRef}>
            <button
              className={`mk-fl-pill ${featuredOnly ? "is-on" : ""}`}
              onClick={() => { setFeaturedOnly((v) => !v); setPage(1); }}
              role="switch"
              aria-checked={featuredOnly}
            >
              <i className="mk-fl-ico">★</i>
              <span>{t("fl_only_featured")}</span>
              <em className="mk-fl-switch"><u /></em>
            </button>

            <div className="mk-fl-wrap">
              <button className={`mk-fl-pill ${pill === "price" ? "is-open" : ""} ${range ? "is-on" : ""}`}
                onClick={() => setPill(pill === "price" ? null : "price")}>
                <i className="mk-fl-ico">DH</i>
                <span>{t("fl_price")}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              {pill === "price" && (
                <div className="mk-fl-pop">
                  <em className="mk-fl-pop-title">{t("fl_price_pp")}</em>
                  <div className="mk-fl-histo" aria-hidden="true">
                    {histo.map((h, i) => {
                      const [a, b] = bounds;
                      const bl = a + ((b - a) / 12) * i;
                      const br = a + ((b - a) / 12) * (i + 1);
                      const active = br >= lo && bl <= hi;
                      return <i key={i} style={{ height: `${8 + h * 92}%` }} className={active ? "is-on" : ""} />;
                    })}
                  </div>
                  <PriceSlider bounds={bounds} value={[lo, hi]} onChange={(v) => { setRange(v); setPage(1); }} />
                  <div className="mk-sr-slider-labels">
                    <span>{nf.format(lo)} DH</span>
                    <span>{nf.format(hi)} DH</span>
                  </div>
                </div>
              )}
            </div>

            {themes.length > 0 && (
              <div className="mk-fl-wrap">
                <button className={`mk-fl-pill ${pill === "moods" ? "is-open" : ""} ${Object.values(selAdv).some(Boolean) ? "is-on" : ""}`}
                  onClick={() => setPill(pill === "moods" ? null : "moods")}>
                  <i className="mk-fl-ico">◆</i>
                  <span>{t("sr_moods")}</span>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
                </button>
                {pill === "moods" && (
                  <div className="mk-fl-pop mk-fl-pop--checks">
                    {themes.map((a) => (
                      <button key={a.$id}
                        className={`mk-fl-check ${selAdv[a.$id] ? "is-on" : ""}`}
                        onClick={() => update((f) => ({ adventures: toggleIn(f.adventures, a.$id) }))}>
                        <i>{selAdv[a.$id] ? "✓" : ""}</i>
                        {a.emoji && <img src={a.emoji} alt="" />}
                        <span>{a.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* layout */}
        <div className="mk-wrap" style={{ paddingBottom: 110 }}>
          {/* Mobile et tablette : destinations en pastilles qui restent sous l'en-tête pendant le défilement. */}
          {facet.length > 1 && (
            <div className="mk-sr-destchips" role="toolbar" aria-label={t("sr_country")}>
              <button type="button" aria-pressed={!facet.some((f) => f.active)} className={facet.some((f) => f.active) ? "" : "is-on"}
                onClick={() => update({ dest: "", country: "" })}>
                {t("sr_all_dest")}
              </button>
              {facet.map((f) => (
                <button type="button" key={f.key} aria-pressed={f.active} className={f.active ? "is-on" : ""} onClick={f.toggle}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <div className="mk-sr-layout">
            <aside className="mk-sr-aside">{sidebar}</aside>

            <div className="mk-sr-results">
              {slice.length === 0 && loading ? (
                <SiteGridSkeleton label={t("loading")} view={view === "grid" ? "grid" : "list"} count={view === "grid" ? 6 : 3} />
              ) : slice.length === 0 ? (
                <div className="mk-sr-empty">
                  <p className="mk-quote" style={{ fontSize: 26 }}>{t("flt_empty")}</p>
                  <p style={{ color: "var(--ink-2)", margin: "10px 0 22px" }}>{t("flt_widen")}</p>
                  <button className="mk-btn mk-btn--sm" onClick={reset}>{t("flt_reset")}</button>
                </div>
              ) : view === "list" ? (
                <div className="mk-sr-list">{slice.map((it) => <ListCard key={it.id} it={it} />)}</div>
              ) : view === "grid" ? (
                <div className="mk-sr-grid">{slice.map((it) => <GridCard key={it.id} it={it} />)}</div>
              ) : (
                <div className="mk-sr-compact">{slice.map((it) => <CompactRow key={it.id} it={it} />)}</div>
              )}
            </div>
          </div>
        </div>

        <FaqSection faq={faq} />

        {/* mobile drawer */}
        {drawer && <div className="mk-sr-overlay" onClick={() => setDrawer(false)} />}
        <div className={`mk-sr-drawer ${drawer ? "is-open" : ""}`}>
          <div className="mk-sr-drawer-head">
            <b>{t("search_filters")}</b>
            <button onClick={() => setDrawer(false)} aria-label={t("bk_close")}>✕</button>
          </div>
          {sidebar}
          <button type="button" className="mk-btn mk-btn--sm mk-sr-drawer-go" onClick={() => setDrawer(false)}>
            {t("sr_show").replace("{n}", loading ? "…" : String(results.length))}
          </button>
        </div>
      </main>
      <Footer />
    </div>
  );
}
