import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLocale } from "./i18n";
import { travelersLabel } from "./travelersLabel";
import { useClickOutside } from "../components/ClickOutSide";
import { useEvents } from "../context/EventsContext";
import { REQUEST_PATHS } from "./requests";
import { useTravelDataOptional } from "../context/TravelDataContext";
import { isSiteDoc } from "../services/siteDocs";
import { packagePath } from "./seo";
import { catalogTrips, cityIndex, foldPlace, tripMonths } from "./tripPlaces";
import { sameName } from "./destinations";

const S = 1.5;
const I = {
  search: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={S} strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5" /></svg>,
  cal: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={S} strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></svg>,
  users: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={S} strokeLinecap="round"><circle cx="9" cy="8" r="3.2" /><path d="M3 19.5c1.2-2.9 3.4-4.3 6-4.3s4.8 1.4 6 4.3" /><circle cx="17" cy="9" r="2.4" /><path d="M17.6 14.6c1.9.4 3.1 1.6 3.9 3.4" /></svg>,
  chev: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>,
};

/** « Janvier 2027 » (ou « Janvier » avec `short`) pour une clé AAAA-MM. */
const fmtMonth = (key, locale, short = false) => {
  const [y, m] = String(key).split("-").map(Number);
  const s = new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", short ? { month: "long" } : { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** Mise en page mobile / tablette (≤ 1023 px) : les sélecteurs s'ouvrent en panneau plein écran ou en bas d'écran. */
const SHEET_MQ = "(max-width: 1023px)";

const CLOSE = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
);

/**
 * Sélecteur ouvert. Ordinateur : popover sous le champ (ou à côté de la carte).
 * Mobile : panneau avec voile, titre et bouton Fermer, toujours affiché en entier.
 */
function Pop({ className = "", title, closeLabel, onClose, children }) {
  return (
    <>
      <div className="mk-hsearch-scrim" onClick={onClose} aria-hidden="true" />
      <div className={`mk-hsearch-pop ${className}`} role="dialog" aria-label={title}>
        <div className="mk-hsearch-pophead">
          <b>{title}</b>
          <button type="button" onClick={onClose} aria-label={closeLabel}>{CLOSE}</button>
        </div>
        {children}
      </div>
    </>
  );
}

/**
 * Recherche classique de l'accueil (onglet « Rechercher », affiché par défaut) :
 * destination avec suggestions, mois de départ, voyageurs, bouton → /search.
 * Le mois remplace les dates d'arrivée et de départ (04/12/2026) : nos voyages
 * partent à dates fixes, le visiteur choisit un mois parmi ceux qui ont des
 * départs (?mois=AAAA-MM). Sous le bouton, des idées : prochains mois, pays
 * les plus fournis, Omra.
 * Les anciens onglets Vols, Hôtels et Transferts (qui renvoyaient vers Contact,
 * « sur demande ») sont retirés : l'assistant prend ces demandes.
 * `top` : sélecteur Rechercher / Notre agent IA affiché en tête de la carte.
 */
export default function HeroSearch({ destinations, heroSlides, top = null }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const { trackSearch } = useEvents();

  const [query, setQuery] = useState("");
  const [destId, setDestId] = useState(null);
  const [city, setCity] = useState("");
  // Voyages en ligne : villes du parcours (Istanbul, Louxor…) et titres, en plus des pays.
  const travel = useTravelDataOptional();
  const trips = useMemo(() => catalogTrips(travel?.packages, isSiteDoc), [travel?.packages]);
  const cities = useMemo(() => cityIndex(trips), [trips]);
  const [panel, setPanel] = useState(null); // 'dest' | 'month' | 'guests'
  // Mois de départ (AAAA-MM) parmi ceux du catalogue ; "" = toutes les dates.
  const [month, setMonth] = useState("");
  const months = useMemo(() => tripMonths(trips), [trips]);
  // Idées : les 2 prochains mois, les 2 pays qui ont le plus de voyages, l'Omra.
  const ideas = useMemo(() => {
    const byCountry = new Map();
    for (const tr of trips) if (tr.country) byCountry.set(tr.country, (byCountry.get(tr.country) || 0) + 1);
    const countries = [...byCountry.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 2)
      .map(([name]) => {
        const d = (destinations || []).find((x) => sameName(x.name, name));
        return { key: `c:${name}`, label: d?.name || name, to: d ? `/search?dest=${encodeURIComponent(d.$id)}` : `/search?country=${encodeURIComponent(name)}` };
      });
    return [
      ...months.slice(0, 2).map((m) => ({ key: `m:${m.key}`, label: fmtMonth(m.key, locale, true), to: `/search?mois=${m.key}` })),
      ...countries,
      { key: "omra", label: t("nav_omra"), to: "/omra" },
    ];
  }, [trips, months, destinations, locale, t]);
  const [roomsList, setRoomsList] = useState([{ adults: 2, children: 0 }]);

  const boxRef = useRef(null);
  useClickOutside(boxRef, () => setPanel(null));

  /** Ferme le sélecteur et rend le focus au champ qui l'a ouvert. */
  const openerRef = useRef(null);
  const toggle = (name, e) => {
    openerRef.current = e.currentTarget;
    setPanel(panel === name ? null : name);
  };
  const close = () => {
    setPanel(null);
    openerRef.current?.focus();
  };

  // Mobile : la page ne défile pas derrière le panneau ; Échap ferme partout.
  useEffect(() => {
    if (!panel) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        setPanel(null);
        openerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const lock = window.matchMedia?.(SHEET_MQ).matches;
    const root = document.documentElement;
    const prev = root.style.overflow;
    if (lock) root.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      if (lock) root.style.overflow = prev;
    };
  }, [panel]);

  /* Suggestions : destinations (pays), villes des voyages, puis voyages dont le titre correspond. */
  const groups = useMemo(() => {
    const q = foldPlace(query);
    const match = (s) => !q || foldPlace(s).includes(q);
    const g = [];
    const dests = (destinations || []).filter((d) => match(d.name));
    if (dests.length) g.push({ key: "dest", title: t("sr_dests"), items: dests.map((d) => ({ kind: "dest", id: d.$id, name: d.name })) });
    const slideNames = (heroSlides || []).filter((s) => match(s.name)).map((s) => ({ kind: "dest", id: null, name: s.name }));
    if (!dests.length && !cities.length && slideNames.length) g.push({ key: "slides", title: t("sr_dests"), items: slideNames });
    const cityItems = cities.filter((c) => match(c.name)).map((c) => ({ kind: "city", id: `city:${c.name}`, name: c.name, count: c.count }));
    if (cityItems.length) g.push({ key: "city", title: t("sr_cities"), items: cityItems });
    if (q.length >= 2) {
      const tripItems = trips
        .filter((tr) => match(tr.title) || tr.cities.some(match))
        .map((tr) => ({ kind: "trip", id: `trip:${tr.id}`, name: tr.title, to: packagePath(tr.id, tr.title) }));
      if (tripItems.length) g.push({ key: "trip", title: t("sr_trips"), items: tripItems });
    }
    return g;
  }, [destinations, heroSlides, cities, trips, query, t]);

  /** Choix d'une suggestion : pays ou ville gardés pour « Explorer », voyage ouvert directement. */
  const pick = (o) => {
    if (o.kind === "trip") {
      trackSearch({ label: query.trim() || o.name, action: "trip" });
      navigate(o.to);
      return;
    }
    setQuery(o.name);
    setDestId(o.kind === "dest" ? o.id : null);
    setCity(o.kind === "city" ? o.name : "");
    setPanel(null);
  };

  const totalPax = roomsList.reduce((a, r) => a + r.adults + r.children, 0);
  const totalAdults = roomsList.reduce((a, r) => a + r.adults, 0);
  const totalChildren = roomsList.reduce((a, r) => a + r.children, 0);

  const setRoom = (i, key, delta) =>
    setRoomsList((prev) =>
      prev.map((r, idx) =>
        idx === i ? { ...r, [key]: Math.max(key === "adults" ? 1 : 0, r[key] + delta) } : r
      )
    );

  const explore = () => {
    // Texte tapé sans choisir de suggestion : premier pays, sinon première ville qui correspond.
    let dest = destId;
    let ville = city;
    if (!dest && !ville && query.trim()) {
      const first = groups.flatMap((g) => g.items).find((o) => o.kind !== "trip");
      if (first?.kind === "dest") dest = first.id;
      else if (first?.kind === "city") ville = first.name;
    }
    trackSearch({ label: query.trim() || "(any destination)", action: dest ? "destination" : ville ? "city" : "text" });
    const params = new URLSearchParams();
    if (dest) params.set("dest", dest);
    if (ville) params.set("ville", ville);
    if (month) params.set("mois", month);
    params.set("adults", String(totalAdults + totalChildren));
    if (totalChildren) params.set("children", String(totalChildren));
    navigate(`/search?${params.toString()}`);
  };

  const tripsCount = (n) => (n > 1 ? t("rails_trips").replace("{n}", n) : t("rails_trip"));
  const idea = (o) => (e) => {
    e.preventDefault();
    trackSearch({ label: o.label, action: "idea" });
    navigate(o.to);
  };

  return (
    <div className={`mk-hsearch${panel ? " has-pop" : ""}`} ref={boxRef}>
      {top}
      <h2 className="mk-hsearch-title">{t("hs_title")}</h2>

      {/* destination */}
      <div className="mk-hsearch-boxfield" style={{ position: "relative" }}>
        <button className="mk-hsearch-fieldbtn" aria-haspopup="dialog" aria-expanded={panel === "dest"} onClick={(e) => toggle("dest", e)}>
          {I.search}
          <span className="mk-hsearch-fb-main">
            <em>{t("hs_dest")}</em>
            <b className={destId || query ? "" : "is-ph"}>{query || t("hs_dest_ph")}</b>
          </span>
          {I.chev}
        </button>
        {panel === "dest" && (
          <Pop title={t("hs_dest")} closeLabel={t("bk_close")} onClose={close}>
            <input
              autoFocus
              className="mk-hsearch-popinput"
              value={query}
              placeholder={t("hs_dest_ph")}
              onChange={(e) => { setQuery(e.target.value); setDestId(null); setCity(""); }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const first = groups.flatMap((g) => g.items)[0];
                if (first) pick(first);
              }}
            />
            {groups.map((g) => (
              <div key={g.key} className="mk-hsearch-group">
                <em>{g.title}</em>
                {g.items.slice(0, g.key === "city" ? 6 : 5).map((o) => (
                  <button key={o.id ?? o.name}
                    className={(o.kind === "dest" && o.id && destId === o.id) || (o.kind === "city" && city === o.name) ? "is-active" : ""}
                    onClick={() => pick(o)}>
                    {o.name}
                    <i>›</i>
                  </button>
                ))}
              </div>
            ))}
            {query.trim() && !groups.length && <p className="mk-hsearch-none">{t("hs_no_match")}</p>}
          </Pop>
        )}
      </div>

      {/* mois de départ (voyages à dates fixes) */}
      <div className="mk-hsearch-boxfield" style={{ position: "relative" }}>
        <button className="mk-hsearch-fieldbtn" aria-haspopup="dialog" aria-expanded={panel === "month"} onClick={(e) => toggle("month", e)}>
          {I.cal}
          <span className="mk-hsearch-fb-main">
            <em>{t("hs_month")}</em>
            <b className={month ? "" : "is-ph"}>{month ? fmtMonth(month, locale) : t("hs_month_any")}</b>
          </span>
          {I.chev}
        </button>
        {panel === "month" && (
          <Pop title={t("hs_month")} closeLabel={t("bk_close")} onClose={close}>
            <div className="mk-hsearch-group">
              <button className={month ? "" : "is-active"} onClick={() => { setMonth(""); close(); }}>
                {t("hs_month_any")}
                <i>›</i>
              </button>
              {months.map((m) => (
                <button key={m.key} className={month === m.key ? "is-active" : ""} onClick={() => { setMonth(m.key); close(); }}>
                  <span>{fmtMonth(m.key, locale)} <small className="mk-hsearch-count">· {tripsCount(m.count)}</small></span>
                  <i>›</i>
                </button>
              ))}
            </div>
          </Pop>
        )}
      </div>

      {/* guests */}
      <div className="mk-hsearch-boxfield" style={{ position: "relative" }}>
        <button className="mk-hsearch-fieldbtn" aria-haspopup="dialog" aria-expanded={panel === "guests"} onClick={(e) => toggle("guests", e)}>
          {I.users}
          <span className="mk-hsearch-fb-main">
            <em>{t("hs_guests")} · {roomsList.length} {roomsList.length > 1 ? t("hs_rooms_pl") : t("hs_room").toLowerCase()}</em>
            <b>{travelersLabel(t, totalPax)}</b>
          </span>
          {I.chev}
        </button>
        {panel === "guests" && (
          <Pop className="mk-hsearch-pop--guests" title={t("hs_guests")} closeLabel={t("bk_close")} onClose={close}>
            {roomsList.map((r, i) => (
              <div key={i} className="mk-hsearch-roomblock">
                <div className="mk-hsearch-roomhead">
                  <em>{t("hs_room")} {i + 1}</em>
                  {i === 0 ? (
                    <button className="mk-hsearch-addroom" onClick={() => setRoomsList((p) => [...p, { adults: 2, children: 0 }])}>
                      {t("hs_add_room")} +
                    </button>
                  ) : (
                    <button className="mk-hsearch-addroom" onClick={() => setRoomsList((p) => p.filter((_, x) => x !== i))}>✕</button>
                  )}
                </div>
                {[
                  { key: "adults", label: t("hs_adults"), hint: t("hs_adults_hint") },
                  { key: "children", label: t("hs_children"), hint: t("hs_children_hint") },
                ].map((row) => (
                  <div key={row.key} className="mk-hsearch-guestrow">
                    <div>
                      <b>{row.label}</b>
                      <span>{row.hint}</span>
                    </div>
                    <div className="mk-bk-stepper">
                      <button disabled={r[row.key] <= (row.key === "adults" ? 1 : 0)} onClick={() => setRoom(i, row.key, -1)}>−</button>
                      <b>{r[row.key]}</b>
                      <button onClick={() => setRoom(i, row.key, 1)}>+</button>
                    </div>
                  </div>
                ))}
              </div>
            ))}
            <button className="mk-btn mk-btn--sm mk-btn--action" style={{ width: "100%" }} onClick={close}>
              {t("hs_select")}
            </button>
          </Pop>
        )}
      </div>

      <button className="mk-btn mk-btn--action mk-hsearch-cta" onClick={explore}>
        {t("hs_explore")}
      </button>

      {ideas.length > 1 && (
        <div className="mk-hsearch-ideas">
          <em>{t("hs_ideas")}</em>
          {ideas.map((o) => (
            <a key={o.key} href={o.to} onClick={idea(o)}>{o.label}</a>
          ))}
        </div>
      )}

      {/* Pas de moteur vols / hôtels : un lien discret vers les demandes traitées par un conseiller. */}
      <p className="mk-hsearch-alone">
        <span>{t("hs_alone")}</span>
        <a href={REQUEST_PATHS.flight} onClick={(e) => { e.preventDefault(); navigate(REQUEST_PATHS.flight); }}>{t("nav_rq_flight")}</a>
        <i aria-hidden="true">·</i>
        <a href={REQUEST_PATHS.hotel} onClick={(e) => { e.preventDefault(); navigate(REQUEST_PATHS.hotel); }}>{t("nav_rq_hotel")}</a>
      </p>
    </div>
  );
}
