// Sections de la page d'accueil centrées sur les voyages : prochains départs,
// sélection de packages, déroulé de la réservation, chiffres de l'agence,
// bandeau destinations et demande de voyage sur mesure.
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLocale } from "./i18n";
import { Reveal, Lines, SectionHead, ArrowLink, Arrow, CountUp, FavoriteButton, Rail } from "./ui";
import QuickPrice from "./QuickPrice";
import { FEW_SEATS, dayLabel, soonLabel } from "./homeData";
import { packageHref, packagePath } from "./seo";
import { agencyStats, whatsappLink } from "../services/agency";
import { useGoogleReviews } from "../services/googleReviews";
import { destinationPagePath, useSeoPages } from "../services/seoPages";
import { submitLead } from "../services/operations";
import { useEvents } from "../context/EventsContext";
import { useAuth } from "../context/AuthContext";
import MediaImg from "./MediaImg";
import { TRIP_TYPES, customTripLead, isTripType } from "./requests";

const useMoney = () => {
  const { locale } = useLocale();
  return useMemo(() => new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA"), [locale]);
};

const PLANE = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10.5 13.5 3 11l1.5-1.5 7.5 1L16 6c.8-.8 2.2-1.2 3-.4s.4 2.2-.4 3l-4.5 4 1 7.5L13.5 21 11 13.5" />
  </svg>
);

/** Repère « Vol inclus » (vol compris dans le prix, voir flightIncluded). */
export function FlightTag() {
  const { t } = useLocale();
  return <span className="mk-chip mk-chip--flight">{PLANE}{t("flight_incl")}</span>;
}

/** Pastille d'état d'un départ : complet, dernières places, garanti, ouvert. */
function SeatChip({ closed, remaining, guaranteed, quiet = false }) {
  const { t } = useLocale();
  if (closed) return <span className="mk-chip mk-chip--off">{t("dep_full")}</span>;
  if (remaining !== null && remaining !== undefined && remaining <= FEW_SEATS) {
    return <span className="mk-chip mk-chip--hot">{remaining} {t("dep_seats_left")}</span>;
  }
  if (guaranteed) return <span className="mk-chip mk-chip--ok">{t("dep_guaranteed")}</span>;
  return quiet ? null : <span className="mk-chip">{t("dep_open")}</span>;
}

/* ─── Prochains départs ──────────────────────────────────────────────────── */
// `head` : en-tête de section remplacé (eyebrow, title, intro, aside), ex. page destination.
export function UpcomingDepartures({ departures, head }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const nf = useMoney();
  const { trackClick } = useEvents();
  const rows = (departures || []).slice(0, 8);
  if (!rows.length) return null;

  const open = (d) => {
    trackClick({ category: "home", action: "departure", label: d.title, targetId: d.packageId });
    navigate(packageHref(d.packageId, d.title, { date: d.start }));
  };

  return (
    <section className="mk-section" id="departures">
      <div className="mk-wrap">
        {/* Pas de surtitre sur l'accueil (« Prochains départs » doublait « Bientôt au départ ») ; la page destination passe le sien dans `head`. */}
        <SectionHead
          title={<Lines text={t("dep_title")} />}
          aside={<ArrowLink onClick={() => navigate("/search")}>{t("dep_all")}</ArrowLink>}
          {...head}
        />
        {/* Rail horizontal de cartes (défilement + aimantation) */}
        <Rail as="ol" className="mk-depcards">
          {rows.map((d, i) => (
            <Reveal as="li" key={`${d.packageId}-${d.start}`} delay={i * 50}>
              <a
                className={`mk-depc ${d.closed ? "is-closed" : ""}`}
                href={packageHref(d.packageId, d.title, { date: d.start })}
                onClick={(e) => { e.preventDefault(); open(d); }}
              >
                <span className="mk-depc-fig">
                  {d.image ? <MediaImg src={d.image} sizes="(min-width: 1100px) 290px, min(80vw, 290px)" loading="lazy" /> : <span className="mk-depc-fallback" aria-hidden="true">{(d.title || "—").charAt(0)}</span>}
                  <span className="mk-dep-date">
                    <b>{dayLabel(d.start, locale, { day: "numeric" })}</b>
                    <span>{dayLabel(d.start, locale, { month: "short" })}</span>
                  </span>
                  <span className="mk-depc-seat">
                    <SeatChip closed={d.closed} remaining={d.remaining} guaranteed={d.guaranteed} />
                  </span>
                </span>
                <span className="mk-depc-body">
                  <strong>{d.title}</strong>
                  <span className="mk-depc-meta">{[d.country, d.durationLabel, `${dayLabel(d.start, locale)} → ${dayLabel(d.end, locale)}`].filter(Boolean).join(" · ")}</span>
                  <span className="mk-depc-foot">
                    <span className="mk-dep-price">
                      {d.price > 0 && <><span className="mk-dep-from">{t("trips_from")}</span><b>{nf.format(d.price)}</b> DH</>}
                    </span>
                    <span className="mk-roundgo" aria-hidden="true"><Arrow size={14} /></span>
                  </span>
                </span>
              </a>
            </Reveal>
          ))}
        </Rail>
      </div>
    </section>
  );
}

/* ─── Sélection de voyages (filtres par continent) ───────────────────────── */
// `rails` (accueil) : sur mobile, seules les 3 premières cartes (« À la une »
// d'abord) restent en grand et les rayons horizontaux de <TripRails> suivent
// (décision du gérant du 04/12/2026, rapport docs/rapports/packages-mobile.html).
export function TripsShowcase({ cards, max = 9, head, id = "trips", rails = null }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const nf = useMoney();
  const { trackClick } = useEvents();
  const [tab, setTab] = useState("");

  // Onglets : les continents les plus représentés (au moins 2 pour filtrer).
  const tabs = useMemo(() => {
    const count = new Map();
    for (const c of cards) if (c.continent) count.set(c.continent, (count.get(c.continent) || 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
  }, [cards]);

  if (!cards.length) return null;
  const shown = (tab ? cards.filter((c) => c.continent === tab) : cards).slice(0, max);

  const open = (p) => {
    trackClick({ category: "home", action: "trip", label: p.title, targetId: p.id });
    navigate(packagePath(p.id, p.title));
  };

  return (
    <section className="mk-section" id={id}>
      <div className="mk-wrap">
        <SectionHead
          // Accueil (gérant, 04/12) : « Voyages signés Asfari » en surtitre, « Circuits & voyages organisés » en titre, sans phrase d'intro.
          eyebrow={t("trips_title").replace(/\s*\n\s*/g, " ")}
          title={<Lines text={t("trips_eyebrow")} />}
          aside={<ArrowLink onClick={() => navigate("/search")}>{t("trips_all")}</ArrowLink>}
          {...head}
        />
        {tabs.length > 1 && (
          <div className={`mk-tabs ${rails ? "mk-tabs--desk" : ""}`} role="tablist">
            {["", ...tabs].map((k) => (
              <button key={k || "all"} role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>
                {k || t("trips_tab_all")}
              </button>
            ))}
          </div>
        )}
        <div className={`mk-trips-grid ${rails ? "mk-trips-grid--top3" : ""}`}>
          {shown.map((p, i) => (
            <Reveal as="article" key={p.id} delay={(i % 3) * 80} className="mk-trip" onClick={() => open(p)} style={{ cursor: "pointer" }}>
              <figure>
                {p.img ? (
                  <MediaImg src={p.img} alt={p.title} sizes="(min-width: 1100px) 400px, (min-width: 700px) 50vw, 100vw" loading="lazy" />
                ) : (
                  <span className="mk-trip-fallback" aria-hidden="true">{(p.title || "—").charAt(0)}</span>
                )}
                <span className="mk-trip-shade" aria-hidden="true" />
                {(p.featured || p.flight) && (
                  <span className="mk-trip-flags">
                    {p.featured && <span className="mk-trip-flag">{t("trips_featured")}</span>}
                    {p.flight && <span className="mk-trip-flag mk-trip-flag--flight">{PLANE}{t("flight_incl")}</span>}
                  </span>
                )}
                <FavoriteButton id={p.id} label={p.title} />
                <h3>
                  <a href={packagePath(p.id, p.title)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); open(p); }}>{p.title}</a>
                </h3>
              </figure>
              <div className="mk-trip-meta">
                <span>{p.country || "—"}</span>
                <span>{p.duration}</span>
              </div>
              {p.next && (
                <p className="mk-trip-next">
                  {t("trips_next")} : <b>{dayLabel(p.next, locale, { day: "numeric", month: "long" })}</b>
                  {soonLabel(p.next, t) && <span className="mk-trip-soon">({soonLabel(p.next, t)})</span>}
                  <SeatChip remaining={p.remaining} guaranteed={p.guaranteed} quiet />
                </p>
              )}
              <div className="mk-trip-foot">
                <span className="mk-trip-price">
                  {t("trips_from")}<b>{nf.format(p.price || 0)}</b>DH <small>{t("per_pers")}</small>
                </span>
                <QuickPrice pkgId={p.id} title={p.title} price={p.price} departureDates={p.departureDates} compact />
              </div>
            </Reveal>
          ))}
        </div>
        {rails && <TripRails cards={cards} destinations={rails.destinations} skip={cards.slice(0, 3).map((c) => c.id)} />}
      </div>
    </section>
  );
}

/* ─── Rayons horizontaux (accueil mobile) ────────────────────────────────── */
/** Une rangée ne s'affiche qu'à partir de ce nombre d'éléments. */
const RAIL_MIN = 3;
/** Cartes par rangée ; au-delà, une carte « Voir les N voyages » termine la rangée. */
const RAIL_MAX = 10;
const isMorocco = (country) => /^(maroc|morocco|المغرب)$/i.test(String(country || "").trim());

function RailHead({ title, sub, to }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  return (
    <div className="mk-trail-head">
      <div>
        <h3>{title}</h3>
        {sub && <p>{sub}</p>}
      </div>
      {to && <a href={to} onClick={(e) => { e.preventDefault(); navigate(to); }}>{t("rails_all")}</a>}
    </div>
  );
}

/**
 * Rayons calculés depuis les voyages en ligne : À l'étranger et Au Maroc en
 * cartes moyennes, Petits prix en listes de 3 par colonne, puis les
 * destinations. Visible sur mobile seulement (CSS) : sur ordinateur, la
 * grille au-dessus montre déjà tout.
 */
// `skip` : voyages déjà dans le carrousel « à la une », retirés des rayons par pays.
export function TripRails({ cards, destinations, skip = [] }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const nf = useMoney();
  const { trackClick } = useEvents();
  const seo = useSeoPages();
  // Clé texte : `skip` est un nouveau tableau à chaque rendu.
  const skipKey = skip.join(",");

  const { abroad, morocco, cheap, places } = useMemo(() => {
    const skipped = new Set(skipKey.split(","));
    const priced = cards.filter((c) => c.price > 0);
    const byCountry = new Map();
    for (const c of cards) {
      if (!c.country) continue;
      const g = byCountry.get(c.country) || { name: c.country, count: 0, img: "" };
      g.count += 1;
      g.img ||= c.img;
      byCountry.set(c.country, g);
    }
    const norm = (s) => String(s || "").trim().toLowerCase();
    const rest = cards.filter((c) => !skipped.has(c.id));
    return {
      abroad: rest.filter((c) => c.country && !isMorocco(c.country)),
      morocco: rest.filter((c) => isMorocco(c.country)),
      cheap: [...priced].sort((a, b) => a.price - b.price).slice(0, 9),
      places: [...byCountry.values()]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .map((g) => {
          const d = (destinations || []).find((x) => x.status !== "draft" && norm(x.name) === norm(g.name));
          const to = (d && (destinationPagePath(seo, d.$id) || `/search?dest=${encodeURIComponent(d.$id)}`)) || `/search?country=${encodeURIComponent(g.name)}`;
          return { ...g, to };
        }),
    };
  }, [cards, destinations, seo, skipKey]);

  const open = (p, rail) => {
    trackClick({ category: "home", action: "rail", label: `${rail} · ${p.title}`, targetId: p.id });
    navigate(packagePath(p.id, p.title));
  };
  const count = (n) => (n > 1 ? t("rails_trips").replace("{n}", n) : t("rails_trip"));
  const go = (to) => (e) => { e.preventDefault(); navigate(to); };

  const cardRail = (list, rail, to) => (
    <Rail className="mk-trail-cards">
      {list.slice(0, RAIL_MAX).map((p) => (
        <li key={p.id}>
          <article className="mk-tcard" onClick={() => open(p, rail)}>
            <figure>
              {p.img ? <MediaImg src={p.img} alt={p.title} sizes="260px" loading="lazy" /> : <span className="mk-trip-fallback" aria-hidden="true">{(p.title || "—").charAt(0)}</span>}
              {p.next && (
                <span className="mk-tcard-badge">
                  {soonLabel(p.next, t) ? t("dep_soon").replace("{when}", soonLabel(p.next, t)) : `${t("trips_next")} · ${dayLabel(p.next, locale)}`}
                </span>
              )}
              <FavoriteButton id={p.id} label={p.title} />
            </figure>
            <h4>
              <a href={packagePath(p.id, p.title)} onClick={(e) => { e.preventDefault(); e.stopPropagation(); open(p, rail); }}>{p.title}</a>
            </h4>
            <p>{[p.country, p.duration].filter(Boolean).join(" · ")}</p>
            {p.price > 0 && (
              <p className="mk-tcard-price">
                {t("trips_from")} <b>{nf.format(p.price)}</b> DH {t("per_pers")}
              </p>
            )}
            {p.flight && <p className="mk-tcard-flight">{PLANE}{t("flight_incl")}</p>}
          </article>
        </li>
      ))}
      {list.length > RAIL_MAX && (
        <li>
          <a className="mk-tcard-more" href={to} onClick={go(to)}>
            <span aria-hidden="true"><Arrow size={16} /></span>
            {t("rails_more").replace("{n}", list.length)}
          </a>
        </li>
      )}
    </Rail>
  );

  // Colonnes de 3 lignes (format « liste » de l'App Store).
  const columns = [];
  for (let i = 0; i < cheap.length; i += 3) columns.push(cheap.slice(i, i + 3));

  return (
    <div className="mk-trails">
      {abroad.length >= RAIL_MIN && (
        <section className="mk-trail">
          <RailHead title={t("rails_abroad")} sub={t("rails_abroad_sub")} to="/search" />
          {cardRail(abroad, "abroad", "/search")}
        </section>
      )}
      {morocco.length >= RAIL_MIN && (
        <section className="mk-trail">
          <RailHead title={t("rails_morocco")} sub={t("rails_morocco_sub")} to={`/search?country=${encodeURIComponent(morocco[0].country)}`} />
          {cardRail(morocco, "morocco", `/search?country=${encodeURIComponent(morocco[0].country)}`)}
        </section>
      )}
      {cheap.length >= RAIL_MIN && (
        <section className="mk-trail">
          <RailHead title={t("rails_budget")} sub={t("rails_budget_sub")} to="/search" />
          <Rail className="mk-trail-cols">
            {columns.map((col, i) => (
              <li key={i}>
                <div className="mk-tcol">
                  {col.map((p) => (
                    <a key={p.id} className="mk-trow" href={packagePath(p.id, p.title)} onClick={(e) => { e.preventDefault(); open(p, "budget"); }}>
                      {p.img ? <MediaImg src={p.img} alt="" sizes="64px" loading="lazy" /> : <span className="mk-trow-fallback" aria-hidden="true">{(p.title || "—").charAt(0)}</span>}
                      <span className="mk-trow-txt">
                        <b>{p.title}</b>
                        <small>{[p.country, p.duration, p.next && dayLabel(p.next, locale)].filter(Boolean).join(" · ")}</small>
                      </span>
                      <span className="mk-trow-go">
                        <em>{t("rails_see")}</em>
                        <small>{nf.format(p.price)} DH</small>
                      </span>
                    </a>
                  ))}
                </div>
              </li>
            ))}
          </Rail>
        </section>
      )}
      {places.length >= RAIL_MIN && (
        <section className="mk-trail">
          <RailHead title={t("dest_band")} />
          <Rail className="mk-trail-dest">
            {places.map((g) => (
              <li key={g.name}>
                <a className="mk-tdest" href={g.to} onClick={go(g.to)}>
                  {g.img ? <MediaImg src={g.img} alt="" sizes="104px" loading="lazy" /> : <span className="mk-trow-fallback" aria-hidden="true">{g.name.charAt(0)}</span>}
                  <b>{g.name}</b>
                  <small>{count(g.count)}</small>
                </a>
              </li>
            ))}
          </Rail>
        </section>
      )}
    </div>
  );
}

/* ─── Comment ça marche ──────────────────────────────────────────────────── */
// Trois étapes courtes ; avec au moins 3 photos de voyages en ligne (`photos`),
// chaque étape porte une photo (retour du gérant du 30/11 : « il manque des
// photos, trop de texte »).
export function HowItWorks({ agency, photos = [] }) {
  const { t } = useLocale();
  const fill = (s) =>
    s.replace("{deposit}", String(Number(agency.depositPercent) || 30)).replace("{balance}", String(Number(agency.balanceDaysBeforeDeparture) || 30));
  const steps = [
    [t("how_1t"), t("how_1d")],
    [t("how_2t"), fill(t("how_2d"))],
    [t("how_3t"), fill(t("how_3d"))],
  ];
  const pics = photos.length >= steps.length ? photos.slice(0, steps.length) : [];
  return (
    <section className="mk-section mk-how" id="how">
      <div className="mk-wrap">
        {/* Gérant (04/12) : « Réserver, simplement » en surtitre, « Comment ça marche » en titre. */}
        <SectionHead eyebrow={t("how_title").replace(/\s*\n\s*/g, " ")} title={<Lines text={t("how_eyebrow")} />} />
        <ol className={`mk-how-steps${pics.length ? " has-photos" : ""}`}>
          {steps.map(([h, p], i) => (
            <Reveal as="li" key={h} delay={i * 90} className="mk-how-step">
              {pics[i] && (
                <span className="mk-how-fig">
                  <MediaImg src={pics[i]} alt="" sizes="(min-width: 900px) 380px, 92vw" loading="lazy" />
                </span>
              )}
              <i>{String(i + 1).padStart(2, "0")}</i>
              <h3>{h}</h3>
              <p>{p}</p>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ─── Chiffres de l'agence (Paramètres → Agence ; vides = masqués) ───────── */
export function AgencyStats({ agency }) {
  const { t } = useLocale();
  const google = useGoogleReviews();
  // Note et nombre d'avis Google à jour (API) quand ils sont disponibles.
  const s = { ...agencyStats(agency) };
  if (google?.enabled && google.rating) Object.assign(s, { rating: google.rating, reviews: google.count, reviewsUrl: google.url || s.reviewsUrl });
  const big = (v) => (v >= 1000 ? { to: Math.floor(v / 1000), suf: "k+" } : { to: v, suf: "" });
  const rows = [
    s.years && { to: s.years, suf: "", label: t("stats_years") },
    s.travelers && { ...big(s.travelers), label: t("stats_travelers") },
    s.destinations && { to: s.destinations, suf: "", label: t("stats_destinations") },
    s.rating && {
      to: s.rating,
      dec: 1,
      suf: "/5",
      label: `${t("stats_rating")}${s.reviews ? ` · ${s.reviews} ${t("stats_reviews")}` : ""}`,
      href: s.reviewsUrl,
    },
  ].filter(Boolean);
  if (!rows.length) return null;

  return (
    <section className="mk-section" style={{ paddingBlock: 0 }}>
      <div className="mk-wrap">
        <div className={`mk-stats mk-stats--${rows.length}`}>
          {rows.map((r) => {
            const body = (
              <>
                <b>
                  <CountUp to={r.to} decimals={r.dec || 0} />
                  {r.suf && <sup>{r.suf}</sup>}
                </b>
                <span>{r.label}</span>
              </>
            );
            return (
              <Reveal key={r.label} className="mk-stat">
                {r.href ? <a href={r.href} target="_blank" rel="noreferrer">{body}</a> : body}
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ─── Bandeau destinations ───────────────────────────────────────────────── */
export function DestinationsBand({ destinations, cards }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  // Pages destination publiées par l'API SEO : les tuiles y mènent (sinon, la recherche filtrée).
  const seo = useSeoPages();
  const chips = useMemo(() => {
    // Photo de la tuile : l'image de la destination (CMS), sinon celle d'un voyage du même pays.
    const photo = (name) => cards.find((c) => c.img && c.country && c.country.toLowerCase() === String(name).toLowerCase())?.img || "";
    const isUrl = (v) => typeof v === "string" && /^(https?:|\/)/.test(v);
    const published = (destinations || []).filter((d) => d.status !== "draft" && d.name);
    if (published.length) {
      return published.map((d) => ({
        key: d.$id,
        name: d.name,
        img: isUrl(d.emoji) ? d.emoji : photo(d.name),
        count: d.listing || "",
        to: destinationPagePath(seo, d.$id) || `/search?dest=${encodeURIComponent(d.$id)}`,
      }));
    }
    const countries = [...new Set(cards.map((c) => c.country).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return countries.map((c) => ({ key: c, name: c, img: photo(c), count: "", to: `/search?country=${encodeURIComponent(c)}` }));
  }, [destinations, cards, seo]);
  if (!chips.length) return null;

  return (
    <section className="mk-section mk-destband" id="destinations">
      <div className="mk-wrap">
        <Reveal as="span" className="mk-eyebrow">{t("dest_band")}</Reveal>
        <Reveal className="mk-destband-tiles" delay={80}>
          {chips.map((c) => (
            <a key={c.key} href={c.to} className="mk-desttile" onClick={(e) => { e.preventDefault(); navigate(c.to); }}>
              {c.img ? <MediaImg src={c.img} sizes="240px" loading="lazy" /> : <span className="mk-desttile-fallback" aria-hidden="true">{c.name.charAt(0)}</span>}
              <span className="mk-desttile-txt">
                <b>{c.name}</b>
                {c.count && <span>{c.count}</span>}
              </span>
            </a>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

/* ─── Voyage sur mesure / groupes ────────────────────────────────────────── */
const EMPTY = { name: "", email: "", phone: "", destination: "", period: "", travelers: "2", budget: "", message: "" };
// name/email absents = pas encore saisis : on affiche ceux du compte connecté.
const START = { ...EMPTY, name: undefined, email: undefined };

// `destination` : pré-remplit le champ destination (page destination).
// `tripType` : type de voyage choisi d'avance (page /sur-mesure?type=…) ;
// `titleAs` : niveau du titre (h1 sur la page /sur-mesure, h2 ailleurs).
export function CustomTrip({ agency, destination = "", tripType = "", titleAs = "h2" }) {
  const { t } = useLocale();
  const { trackLead } = useEvents();
  const { user } = useAuth();
  const [form, setForm] = useState(() => (destination ? { ...START, destination } : START));
  // Type de voyage (noces, famille, groupe…) : repris dans le message et l'objet de la demande.
  const [type, setType] = useState(() => (isTripType(tripType) ? tripType : ""));
  const val = (k) => form[k] ?? (k === "name" ? user?.name : k === "email" ? user?.email : "") ?? "";
  const [status, setStatus] = useState("idle"); // idle | sending | ok | error | invalid
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (status === "invalid" || status === "error") setStatus("idle");
  };
  const wa = whatsappLink(agency, "Bonjour, je souhaite un devis pour un voyage sur mesure.");

  const submit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, String(val(k)).trim()]));
    if (!data.name || !/^\S+@\S+\.\S+$/.test(data.email)) {
      setStatus("invalid");
      return;
    }
    setStatus("sending");
    try {
      await submitLead(customTripLead(data, type));
      trackLead({ action: "quote", label: [type, data.destination].filter(Boolean).join(" · ") || "sur mesure" });
      setStatus("ok");
      setForm(EMPTY);
      setType("");
    } catch {
      setStatus("error");
    }
  };

  const field = (k, label, props = {}) => (
    <label className="mk-ct-field">
      <span>{label}</span>
      <input value={val(k)} onChange={set(k)} {...props} />
    </label>
  );

  return (
    <section className="mk-section mk-ct" id="custom-trip">
      <div className="mk-wrap">
      <div className="mk-ct-grid">
        <div>
          <Reveal as="span" className="mk-eyebrow">{t("ct_eyebrow")}</Reveal>
          <Reveal as={titleAs} delay={80} className="mk-h2" style={{ margin: "20px 0 24px" }}>
            <Lines text={t("ct_title")} />
          </Reveal>
          <Reveal as="p" delay={160} className="mk-lead">{t("ct_intro")}</Reveal>
          <Reveal as="ul" delay={220} className="mk-ct-points">
            <li>{t("ct_point_1")}</li>
            <li>{t("ct_point_2")}</li>
            <li>{t("ct_point_3")}</li>
          </Reveal>
          {wa && (
            <Reveal delay={260}>
              <a className="mk-alink" href={wa} target="_blank" rel="noreferrer">WhatsApp <Arrow /></a>
            </Reveal>
          )}
        </div>
        <Reveal as="form" delay={120} className="mk-ct-form" onSubmit={submit} noValidate>
          {status === "ok" ? (
            <p className="mk-ct-ok" role="status">{t("ct_ok")}</p>
          ) : (
            <>
              <label className="mk-ct-field">
                <span>{t("ct_type")}</span>
                <select value={type} onChange={(e) => { setType(e.target.value); if (status === "invalid" || status === "error") setStatus("idle"); }}>
                  <option value="">{t("ct_type_ph")}</option>
                  {TRIP_TYPES.map(([k]) => <option key={k} value={k}>{t(`tt_${k}`)}</option>)}
                </select>
              </label>
              <div className="mk-ct-row">
                {field("name", t("ct_name"), { autoComplete: "name", required: true })}
                {field("email", t("ct_email"), { type: "email", autoComplete: "email", required: true })}
              </div>
              <div className="mk-ct-row">
                {field("phone", t("ct_phone"), { type: "tel", autoComplete: "tel" })}
                {field("destination", t("ct_dest"))}
              </div>
              <div className="mk-ct-row mk-ct-row--3">
                {field("period", t("ct_period"), { placeholder: t("ct_period_ph") })}
                {field("travelers", t("ct_travelers"), { type: "number", min: 1, max: 500 })}
                {field("budget", t("ct_budget"), { placeholder: "DH" })}
              </div>
              <label className="mk-ct-field">
                <span>{t("ct_message")}</span>
                <textarea rows={4} value={form.message} onChange={set("message")} />
              </label>
              {(status === "invalid" || status === "error") && (
                <p className="mk-ct-err" role="alert">{t(status === "invalid" ? "ct_invalid" : "ct_err")}</p>
              )}
              <button className="mk-btn mk-btn--action" type="submit" disabled={status === "sending"}>
                {status === "sending" ? t("ct_sending") : t("ct_send")}
                <span className="mk-btn-arrow"><Arrow size={14} /></span>
              </button>
            </>
          )}
        </Reveal>
      </div>
      </div>
    </section>
  );
}

/* ─── Selon vos envies (thèmes) ──────────────────────────────────────────── */
/** Identifiants des thèmes d'un package (champ `adventures` : texte ou liste). */
const adventureIds = (p) => (Array.isArray(p?.adventures) ? p.adventures : p?.adventures ? [p.adventures] : []);

/**
 * Thèmes (collection « adventures ») qui ont au moins un voyage en ligne, en
 * pastilles vers la recherche filtrée (?adventures=). Affiché à partir de 3
 * thèmes. `packages` : voyages en ligne (sans les documents du site).
 */
export function ThemesBand({ adventures, packages }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const { trackClick } = useEvents();
  const themes = useMemo(() => {
    const count = new Map();
    for (const p of packages || []) for (const id of new Set(adventureIds(p))) count.set(id, (count.get(id) || 0) + 1);
    return (adventures || [])
      .filter((a) => a.status !== "draft" && a.name && count.has(a.$id))
      .map((a) => ({ id: a.$id, name: a.name, icon: /^(https?:|\/)/.test(a.emoji || "") ? a.emoji : "", count: count.get(a.$id) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [adventures, packages]);
  if (themes.length < RAIL_MIN) return null;

  return (
    <section className="mk-themes" aria-labelledby="themes-title">
      <div className="mk-wrap">
        <h2 id="themes-title" className="mk-themes-title">{t("themes_title")}</h2>
        <div className="mk-themes-row">
          {themes.map((a) => {
            const to = `/search?adventures=${encodeURIComponent(a.id)}`;
            return (
              <a key={a.id} href={to} className="mk-theme" onClick={(e) => { e.preventDefault(); trackClick({ category: "home", action: "theme", label: a.name, targetId: a.id }); navigate(to); }}>
                {a.icon ? <img src={a.icon} alt="" width="22" height="22" loading="lazy" /> : null}
                <span>{a.name}</span>
                <small>{a.count}</small>
              </a>
            );
          })}
        </div>
      </div>
    </section>
  );
}
