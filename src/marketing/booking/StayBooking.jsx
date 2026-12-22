// Pré-réservation sans compte (docs/parcours-reservation.md §3), pour un
// voyage ou une Omra. Deux écrans : « Votre séjour » (départ, voyageurs,
// hôtels ou places, compléments, récapitulatif) puis « Vos coordonnées ».
// Le serveur recalcule prix, stock et délais : les montants d'ici ne sont
// qu'un affichage.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useGoogleReCaptcha } from "react-google-recaptcha-v3";
import { useEvents } from "../../context/EventsContext";
import { useLocale } from "../i18n";
import Header from "../Header";
import { Footer } from "../Sections";
import { Arrow } from "../ui";
import { accessPath, createPrereservation, getStayOptions, saveBookingDraft } from "../../services/booking";
import {
  MAX_CHILD_AGE,
  MAX_TRAVELERS,
  agesComplete,
  bookingDraftBody,
  bookingErrorKind,
  adultPrice,
  cheapestPerPerson,
  mixedAdultPrices,
  childAges,
  childDeal,
  findSelection,
  isInfant,
  omraPilgrims,
  omraPlaces,
  omraPlacesTotal,
  optionCompare,
  optionLabel,
  childExtraBeds,
  childBedBands,
  FAMILY_ROOM_KEY,
  prereservationBody,
  recapTotals,
  validateContact,
  wholeRoomType,
} from "../../services/bookingLogic";
import { fill } from "./bookingI18n";
import { NO_FILTERS, SORTS, effectiveFilters, filterSortHotels, hasFilters, hotelFacets } from "./hotelFilters";
import { Notice, Stepper } from "./parts";
import { useDayLabel, useMoney } from "./hooks";
import "./booking.css";
import HotelCover from "../HotelGallery";
import CircuitCover from "./CircuitCover";
import FilterSheet from "./FilterSheet";
import DepartureCard, { DepartureMonths } from "../DepartureCard";
import DatesDialog from "../DatesDialog";
import Icon from "../../icons/Icon";
import { hasIcon } from "../../icons/iconUtils";
import MediaImg from "../MediaImg";
import { useHotelMediaText } from "../hotelMediaText";

const ERROR_KEYS = {
  room_unavailable: "pr_err_room",
  departure_full: "pr_err_full",
  departure_closed: "pr_err_closed",
  validation: "pr_err_validation",
  rate_limited: "pr_err_rate",
  network: "pr_err_network",
};
const STAY_ERRORS = ["room_unavailable", "departure_full", "departure_closed"];

/** Pictos de « La suite » : offre reçue, acceptation en ligne, acompte, réservation confirmée. */
const NEXT_STEPS = [
  <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="m8.5 10.5 2.5 2.5 4.5-4.5M8 21h8M12 17v4" /></>,
  <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10.5h18M7 15h3" /></>,
  <><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" /></>,
];

const ageLabel = (t, a) => (a === 0 ? t("pr_age_infant") : a === 1 ? t("pr_age_year") : fill(t("pr_age_years"), { n: a }));

/**
 * @param {object} props
 * @param {"trip"|"omra"} props.kind
 * @param {{ id: string, title: string, subtitle?: string, image?: string }} props.pkg
 * @param {Array} props.departures  departureOptions() (services/bookingLogic)
 * @param {Array} [props.formulas]  Omra : [{ id, label, hotels: [{ city, name, stars }], from }]
 * @param {object} [props.prefill]  { date, adults, ages, men, women, hotelId, formulaId }
 */
/**
 * Photo et description des chambres d'une combinaison (« 1 Triple ») quand la
 * fiche hôtel en a ; rien sinon. Le nom de la chambre n'est répété que si la
 * combinaison en mêle plusieurs.
 */
/**
 * « Voir le détail » d'une activité en option : description, ce qui est inclus,
 * jours du programme concernés (leurs activités quand « inclus » est vide).
 * Rien n'est affiché si l'éditeur n'a rien renseigné.
 */
function ExtraDetails({ extra }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const { description, includes, days } = extra;
  if (!description && !includes.length && !days.length) return null;
  const id = `bk2-xd-${extra.id}`;
  const list = includes.length ? includes : days.flatMap((d) => d.activities);
  return (
    <div className="bk2-xd">
      <button type="button" className="bk2-xd-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {open ? t("pr_extra_hide") : t("pr_extra_show")}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <div id={id} className="bk2-xd-body" hidden={!open}>
        {description && <p>{description}</p>}
        {list.length > 0 && (
          <>
            <b>{t("pr_extra_includes")}</b>
            <ul>{list.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </>
        )}
        {days.length > 0 && (
          <p className="bk2-xd-days">
            {t("pr_extra_days")} {days.map((d) => [d.num && `${t("pr_extra_day")} ${d.num}`, d.title].filter(Boolean).join(" · ")).join(", ")}
          </p>
        )}
      </div>
    </div>
  );
}

function RoomDetails({ rooms }) {
  const { t } = useHotelMediaText();
  const shown = rooms.filter((r) => r.photo || r.description);
  if (!shown.length) return null;
  const named = rooms.length > 1;
  return (
    <span className="hm-rooms">
      {shown.map((r) => (
        <span key={r.type} className="hm-room">
          {r.photo ? <MediaImg src={r.photo} sizes="56px" alt={t("room", { room: r.label })} loading="lazy" decoding="async" /> : <span className="hm-room-ph" aria-hidden="true" />}
          <span className="hm-room-text">
            {named && <b>{r.label}{r.description ? " : " : ""}</b>}
            {r.description}
          </span>
        </span>
      ))}
    </span>
  );
}

/** Sans règles enfants de l'agence : comportement d'avant (colonnes enfant du voyage seules). */
const NO_CHILD_RULES = { bedFromAge: 0, cotPolicy: "none", familySuite: false };

export default function StayBooking({ kind, pkg, departures, formulas = [], prefill = {}, infantMaxAge = 2, childRules = NO_CHILD_RULES, preview = false, onBack, backLabel }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const money = useMoney();
  const day = useDayLabel();
  const { executeRecaptcha } = useGoogleReCaptcha();
  const { trackBookingStep, trackAbandon, trackPayment } = useEvents();
  const omra = kind === "omra";

  const openDates = departures.filter((d) => !d.closed);
  const [date, setDate] = useState(() => (departures.some((d) => d.date === prefill.date && !d.closed) ? prefill.date : openDates.length === 1 ? openDates[0].date : ""));
  const [adults, setAdults] = useState(() => Math.max(1, Math.min(MAX_TRAVELERS, Number(prefill.adults) || 2)));
  const [men, setMen] = useState(() => Math.max(0, Number(prefill.men) || 0));
  const [women, setWomen] = useState(() => Math.max(0, Number(prefill.women) || (omra && !prefill.men ? 1 : 0)));
  const [ages, setAges] = useState(() => (Array.isArray(prefill.ages) ? prefill.ages.slice(0, 10) : []));
  const [formulaId, setFormulaId] = useState(() => prefill.formulaId || (formulas.length === 1 ? formulas[0].id : ""));
  const [selection, setSelection] = useState(null); // voyage : { hotelId, optionKey }
  const [hoverCard, setHoverCard] = useState(null); // carte survolée : ses photos défilent
  const [filtersOpen, setFiltersOpen] = useState(false); // mobile : panneau des filtres
  // Liste des hôtels : filtres (formule, étoiles, ville, confirmation immédiate) et tri.
  const [hotelFilters, setHotelFilters] = useState(NO_FILTERS);
  const [hotelSort, setHotelSort] = useState("reco");
  const [placeChoice, setPlaceChoice] = useState({}); // Omra : { pèlerin: type }
  const [wholeRoom, setWholeRoom] = useState(false);
  const [extras, setExtras] = useState({});
  const [step, setStep] = useState("stay");
  const [contact, setContact] = useState({ name: "", phone: "", email: "" });
  const [wa, setWa] = useState(false);
  const [notes, setNotes] = useState("");
  const [needs, setNeeds] = useState({ adjacentRooms: false, cot: false, familySuite: false });
  const [attempted, setAttempted] = useState(false);
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState(null); // { kind, message }
  const [done, setDone] = useState(null);
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState({ key: null, stay: null, error: null });

  // Date déjà choisie (fiche voyage, ou touchée) : on n'affiche qu'elle ; « Changer
  // de date » ouvre la liste complète, par mois, dans une fenêtre.
  const [datesOpen, setDatesOpen] = useState(false);
  const changeRef = useRef(null);
  // Relance d'abandon : identifiant du brouillon enregistré à l'étape coordonnées (null si désactivé côté agence).
  const draftIdRef = useRef("");

  /* ── Disponibilités ─────────────────────────────────────────────── */
  const ageList = childAges(ages);
  const agesKey = ages.join(",");
  const group = useMemo(
    () => ({ kind, date, adults, men, women, ages: agesKey ? agesKey.split(",") : [], formulaId }),
    [kind, date, adults, men, women, agesKey, formulaId]
  );
  const ready = !!date && agesComplete(ages) && (omra ? men + women > 0 && !!formulaId : adults > 0);
  const queryKey = ready ? JSON.stringify([pkg.id, group, tick]) : null;
  useEffect(() => {
    if (!queryKey) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      getStayOptions(pkg.id, group).then(
        (stay) => alive && setResult({ key: queryKey, stay, error: null }),
        (error) => alive && setResult({ key: queryKey, stay: null, error })
      );
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [queryKey, pkg.id, group]);
  const loading = !!queryKey && result.key !== queryKey;
  const stay = queryKey && result.key === queryKey ? result.stay : null;
  const stayError = queryKey && result.key === queryKey ? result.error : null;
  const stayErrorKind = stayError ? bookingErrorKind(stayError) : null;

  /* ── Choix ──────────────────────────────────────────────────────── */
  const sel = omra ? null : findSelection(stay, selection);
  const pilgrims = omra ? omraPilgrims({ men, women, ages }, infantMaxAge) : [];
  const placeTypes = stay?.omra?.placeTypes || [];
  const bookable = placeTypes.filter((p) => p.available !== 0);
  const cheapest = bookable.reduce((a, p) => (!a || p.pricePerPerson < a.pricePerPerson ? p : a), null);
  const typeOf = (p) => (bookable.some((x) => x.type === placeChoice[p.id]) ? placeChoice[p.id] : cheapest?.type || "");
  const wholeType = wholeRoomType(pilgrims.length);
  const wholeOffered = !!stay?.omra?.wholeRoom && !!wholeType && bookable.some((x) => x.type === wholeType);
  const wholeOn = wholeOffered && wholeRoom;
  const places = omra ? omraPlaces(pilgrims, Object.fromEntries(pilgrims.map((p) => [p.id, typeOf(p)])), { wholeRoom: wholeOn }) : [];
  const placedCount = places.reduce((a, p) => a + p.count, 0);
  const paxTotal = (omra ? men + women : adults) + ages.length;
  // Enfants (règles de l'agence, voyages seulement) : lit à partir de `bedFromAge` ans, lit bébé
  // et suite familiale sur demande, chambres côte à côte dès deux chambres.
  const bedFromAge = omra ? 0 : Number(childRules.bedFromAge) || 0;
  const knownAges = ageList.filter((a) => a !== null);
  const cotAge = bedFromAge || infantMaxAge;
  const youngKids = !omra && knownAges.some((a) => a < cotAge);
  const roomsChosen = sel ? sel.option.rooms.reduce((s, r) => s + r.qty, 0) : 0;
  const offer = {
    adjacentRooms: roomsChosen > 1,
    cot: youngKids && childRules.cotPolicy === "on_request",
    // Remplacée par la carte « Chambre familiale — prix sur devis » des hôtels (20/12).
    familySuite: false,
  };
  const chosenNeeds = Object.fromEntries(Object.keys(offer).filter((k) => offer[k] && needs[k]).map((k) => [k, true]));
  const toggleNeed = (k) => (e) => setNeeds((n) => ({ ...n, [k]: e.target.checked }));
  const depSupp = stay?.departure.supplement || 0;
  const stayTotal = omra ? omraPlacesTotal(places, placeTypes, depSupp) : sel?.option.total || 0;
  // Chambre familiale sur devis : pas de prix d'hébergement, ni d'acompte, avant l'offre de l'équipe.
  const onQuote = !omra && !!sel?.option.familyRoom;
  const recap = recapTotals({
    stayTotal,
    supplements: stay?.supplements || [],
    chosen: extras,
    paxTotal,
    payingPax: omra ? placedCount : stay?.pax.total || paxTotal,
    departureSupplement: depSupp,
    depositPercent: stay?.deposit.percent || 0,
    seasonSupplement: omra ? 0 : sel?.option.seasonSupplement || 0,
    fullPayment: !!stay?.deposit.full,
  });
  const departure = departures.find((d) => d.date === date) || null;
  const seatsShort = !!stay && stay.departure.remaining !== null && stay.departure.remaining < paxTotal;
  // Nouvelle date (ou groupe) : la chambre choisie reste si elle existe encore, sinon on le dit.
  const choiceLost = !omra && !!selection && !!stay && !loading && !sel;
  const choiceOk = omra ? !!stay && pilgrims.length > 0 && placedCount === pilgrims.length : !!sel;
  const canContinue = ready && !loading && choiceOk && !seatsShort && !stay?.departure.closed;
  const onRequest = omra ? places.some((p) => placeTypes.find((x) => x.type === p.type)?.onRequest) : !!sel?.option.onRequest;

  // Détail du prix (API stay-options) : libellé d'une ligne et résumé des enfants sous l'option.
  const priceLineLabel = (b) =>
    b.kind === "room" ? b.label
      : b.kind === "extraBed" ? fill(t("pr_bd_extra"), { room: b.label })
      : b.kind === "child" ? fill(t("pr_bd_child"), { band: b.label })
      : b.kind === "infant" ? t("pr_bd_infant")
      : t("pr_bd_free");
  const kidsNote = (o) =>
    (o.breakdown || [])
      .filter((b) => b.kind !== "room")
      .map((b) => `${b.persons} × ${priceLineLabel(b)} ${b.unit > 0 ? money(b.unit) : t("pr_free").toLowerCase()}`)
      .join(" · ");
  // Note du lit d'appoint : libellé + âge accepté (tranche tarifée de l'enfant, et « à partir de N ans »).
  const extraBedNote = (o) => {
    const n = childExtraBeds(o);
    if (n <= 0) return null;
    const detail = [...childBedBands(o), ...(bedFromAge > 0 ? [fill(t("pr_from_age"), { age: bedFromAge })] : [])].join(", ");
    const base = t(n > 1 ? "pr_child_extra_beds" : "pr_child_extra_bed");
    return detail ? `${base} (${detail})` : base;
  };
  // Avantage enfant (badge vert) : enfants gratuits et/ou meilleur pourcentage de remise de l'option.
  const kidsBadges = (o) => {
    const { free, reduced, pct } = childDeal(o);
    if (!free && !(reduced && pct > 0)) return null;
    return (
      <>
        {free > 0 && <em className="bk2-badge is-deal">{free > 1 ? fill(t("pr_kids_free_n"), { n: free }) : t("pr_kids_free1")}</em>}
        {reduced > 0 && pct > 0 && <em className="bk2-badge is-deal">{fill(t("pr_kids_reduced"), { pct })}</em>}
      </>
    );
  };

  const facets = hotelFacets(stay?.hotels || []);
  const activeFilters = effectiveFilters(hotelFilters, facets);
  const shownHotels = stay ? filterSortHotels(stay.hotels, activeFilters, hotelSort, { pinnedId: sel?.hotel.hotelId || null, preferredId: prefill.hotelId || null }) : [];
  const showTools = !!stay && stay.hotels.length > 1;
  // Mobile : nombre de filtres choisis (bouton « Filtres · 2 ») ; filtres possibles (sinon pas de bouton).
  const filterCount = ["formula", "stars", "city"].filter((k) => activeFilters[k] !== NO_FILTERS[k]).length + (activeFilters.instant ? 1 : 0);
  const canFilter = facets.formulas.length > 0 || facets.stars.length > 0 || facets.cities.length > 0 || !!facets.instant;
  const setFilter = (key, value) => setHotelFilters((f) => ({ ...f, [key]: value }));
  const SORT_LABELS = { reco: "pr_sort_reco", price_asc: "pr_sort_price_asc", price_desc: "pr_sort_price_desc", stars_desc: "pr_sort_stars" };
  const chipGroup = (key, label, values, empty) => (
    <div className="bk2-chipgroup" role="group" aria-label={label}>
      <span className="bk2-chipgroup-l" aria-hidden="true">{label}</span>
      <button type="button" className={`bk2-chip${activeFilters[key] === empty ? " is-on" : ""}`} aria-pressed={activeFilters[key] === empty} onClick={() => setFilter(key, empty)}>
        {t("pr_f_all")}
      </button>
      {values.map(([value, text]) => (
        <button key={value} type="button" className={`bk2-chip${activeFilters[key] === value ? " is-on" : ""}`} aria-pressed={activeFilters[key] === value} onClick={() => setFilter(key, activeFilters[key] === value ? empty : value)}>
          {text}
        </button>
      ))}
    </div>
  );

  /* ── Coordonnées ────────────────────────────────────────────────── */
  const errors = validateContact(contact);
  const showErr = (k) => (attempted || contact[`_${k}`]) && errors[k];
  const touch = (k) => setContact((c) => ({ ...c, [`_${k}`]: true }));
  const fieldRefs = { name: useRef(null), phone: useRef(null), email: useRef(null) };

  // Relance d'abandon : dès que l'e-mail est valide à l'étape coordonnées, on enregistre un
  // brouillon (débounce). L'API ne retient rien si l'agence a désactivé la relance.
  useEffect(() => {
    if (preview || step !== "contact" || errors.email || !date) return undefined;
    const timer = setTimeout(() => {
      saveBookingDraft(bookingDraftBody({
        kind, draftId: draftIdRef.current, packageId: pkg.id, date, adults, men, women, ages,
        selection: sel ? { hotelId: sel.hotel.hotelId, optionKey: sel.option.key } : null,
        formulaId, contact,
      })).then((r) => { if (r && r.id) draftIdRef.current = r.id; }, () => {});
    }, 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, step, errors.email, contact.email, contact.name, date, adults, men, women, agesKey, sel?.hotel.hotelId, sel?.option.key, formulaId, kind, pkg.id]);

  /* ── Suivi (analytics) ──────────────────────────────────────────── */
  const doneRef = useRef(false);
  useEffect(() => {
    doneRef.current = !!done;
  }, [done]);
  useEffect(
    () => () => {
      if (!doneRef.current && !preview) trackAbandon({ targetId: pkg.id, label: pkg.title, page: window.location.pathname });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const headRef = useRef(null);
  useEffect(() => {
    headRef.current?.focus({ preventScroll: true });
  }, [step]);
  const goStep = (next) => {
    setStep(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  /* ── Changements de groupe : la sélection suit ──────────────────── */
  const setChildren = (n) => setAges((a) => (n > a.length ? [...a, ...Array(n - a.length).fill("")] : a.slice(0, n)));
  const setAge = (i, v) => setAges((a) => a.map((x, n) => (n === i ? (v === "" ? "" : Number(v)) : x)));
  const pickDate = (d) => {
    setDate(d);
    setSubmitError(null);
    if (datesOpen) {
      setDatesOpen(false);
      changeRef.current?.focus({ preventScroll: true });
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setAttempted(true);
    const first = ["name", "phone", "email"].find((k) => errors[k]);
    if (first) {
      fieldRefs[first].current?.focus();
      return;
    }
    if (preview) {
      setSubmitError({ kind: "preview" });
      return;
    }
    setSending(true);
    setSubmitError(null);
    trackBookingStep({ targetId: pkg.id, label: pkg.title, step: "submit", data: { totalPax: paxTotal } });
    try {
      const recaptchaToken = executeRecaptcha ? await executeRecaptcha("prereservation") : null;
      const body = prereservationBody({
        kind, packageId: pkg.id, date, adults, men, women, ages, formulaId,
        selection: sel ? { hotelId: sel.hotel.hotelId, optionKey: sel.option.key } : null,
        places, wholeRoom: wholeOn, supplements: stay?.supplements || [], chosen: extras, paxTotal,
        contact, whatsappConsent: wa, notes, needs: chosenNeeds, recaptchaToken, clientTotal: recap.total,
        conversationId: prefill?.conversationId, quoteId: prefill?.quoteId, draftId: draftIdRef.current,
      });
      const res = await createPrereservation(body);
      setDone({ ...res, email: contact.email.trim() });
      goStep("done");
      trackBookingStep({ targetId: pkg.id, label: pkg.title, step: "success", data: { totalEstimate: recap.total, totalPax: paxTotal } });
      trackPayment({ targetId: pkg.id, label: pkg.title, data: { totalEstimate: recap.total, totalPax: paxTotal } });
    } catch (err) {
      const k = bookingErrorKind(err);
      setSubmitError({ kind: k, message: err?.message || "" });
      trackBookingStep({ targetId: pkg.id, label: pkg.title, step: "error", data: { message: err?.message || k } });
      if (STAY_ERRORS.includes(k)) {
        if (k === "room_unavailable") setSelection(null);
        setTick((n) => n + 1);
        goStep("stay");
      }
    } finally {
      setSending(false);
    }
  };

  const errorText = (se) => (se.kind === "preview" ? t("pr_preview") : ERROR_KEYS[se.kind] ? t(ERROR_KEYS[se.kind]) : se.message || t("pr_err_generic"));

  /* ── Rendu ──────────────────────────────────────────────────────── */
  const otherDates = openDates.filter((d) => d.date !== date).slice(0, 4);
  // Choix du départ : mêmes cartes que la fiche voyage (DepartureCard), par mois, en choix exclusif.
  const depCard = (d, extra = {}) => (
        <DepartureCard
          key={d.date}
          asRadio
          startIso={d.date}
          endIso={d.to || ""}
          fallback={d.label || d.date}
          remaining={d.remaining}
          guaranteed={!!d.guaranteed}
          closed={!!d.closed}
          supplement={d.supplement && !d.fromPrice ? `${d.supplement > 0 ? "+" : "−"}${money(Math.abs(d.supplement))} ${t("pr_per_pers")}` : ""}
          fromPrice={d.fromPrice}
          season={d.season || ""}
          on={d.date === date}
          onClick={() => pickDate(d.date)}
          {...extra}
        />
  );
  const datePills = (list) => (
    <DepartureMonths list={list} isoOf={(d) => d.date} asRadio label={t("pr_departure")} className="bk2-tickets" renderCard={(d) => depCard(d)} />
  );
  // Départ déjà choisi et d'autres dates possibles : résumé + « Changer de date ».
  const compactDate = !!departure && !departure.closed && departures.length > 1;

  const childAgesBlock = ages.length > 0 && (
    <div className="bk2-ages">
      {ages.map((a, i) => (
        <label key={i} className="bk2-field bk2-field--age">
          <span>{fill(t("pr_child_age"), { n: i + 1 })}</span>
          <select value={a === "" ? "" : String(a < infantMaxAge ? 0 : a)} onChange={(e) => setAge(i, e.target.value)} aria-invalid={a === ""}>
            <option value="">{t("pr_age_pick")}</option>
            {/* « Moins de 2 ans » (bébé), puis 2 à 11 ans : à partir de 12 ans, c'est un adulte. */}
            <option value={0}>{fill(t("pr_age_under"), { n: infantMaxAge })}</option>
            {Array.from({ length: Math.max(0, MAX_CHILD_AGE + 1 - infantMaxAge) }, (_, k) => infantMaxAge + k).map((n) => (
              <option key={n} value={n}>{ageLabel(t, n)}</option>
            ))}
          </select>
        </label>
      ))}
      <p className="bk2-hint">{fill(t("pr_infant_note"), { age: infantMaxAge })}</p>
      {bedFromAge > 0 && knownAges.some((a) => a >= infantMaxAge) && <p className="bk2-hint">{fill(t("pr_bed_note"), { age: bedFromAge })}</p>}
      {!agesComplete(ages) && <p className="bk2-hint is-strong">{t("pr_ages_missing")}</p>}
    </div>
  );

  const who = (
    <section className="bk2-sec" aria-labelledby="bk2-who">
      <h3 id="bk2-who">{t("pr_who")}</h3>
      <div className="bk2-card">
        {omra ? (
          <>
            <Stepper id="bk2-men" label={t("pr_men")} value={men} min={0} max={MAX_TRAVELERS} onChange={setMen} />
            <Stepper id="bk2-women" label={t("pr_women")} value={women} min={0} max={MAX_TRAVELERS} onChange={setWomen} />
          </>
        ) : (
          <Stepper id="bk2-adults" label={t("pr_adults")} hint={t("pr_adults_hint")} value={adults} min={1} max={MAX_TRAVELERS} onChange={setAdults} />
        )}
        <Stepper id="bk2-children" label={t("pr_children")} hint={t("pr_children_hint")} value={ages.length} min={0} max={10} onChange={setChildren} />
        {childAgesBlock}
      </div>
    </section>
  );

  const formulaBlock = omra && formulas.length > 0 && (
    <section className="bk2-sec" aria-labelledby="bk2-formula">
      <h3 id="bk2-formula">{t("pr_formula")}</h3>
      <div className="bk2-formulas" role="radiogroup" aria-labelledby="bk2-formula">
        {formulas.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={f.id === formulaId} className={`bk2-formula${f.id === formulaId ? " is-on" : ""}`} onClick={() => setFormulaId(f.id)}>
            <i aria-hidden="true" />
            <span>
              {f.label && <b>{f.label}</b>}
              {f.hotels.map((h) => (
                <small key={h.city}>{h.cityLabel} · {h.name}{h.stars ? ` · ${"★".repeat(h.stars)}` : ""}</small>
              ))}
            </span>
            {f.from > 0 && <em>{t("pr_from")} {money(f.from)}</em>}
          </button>
        ))}
      </div>
    </section>
  );

  // Activités en option : juste sous l'hôtel choisi (voyage), ou après les places (Omra), pas en bas de page.
  // Frais obligatoires (section Visa avec un prix…) : à part, pour chaque voyageur, jamais décochables.
  const isFee = (s) => s.kind === "fee" && s.mandatory;
  const feeList = (stay?.supplements || []).filter(isFee);
  const extraList = (stay?.supplements || []).filter((s) => !isFee(s));
  const extrasSection = (inline) => choiceOk && (feeList.length > 0 || extraList.length > 0) && (<>
    {feeList.length > 0 && (
    <section className={`bk2-sec${inline ? " bk2-extras-inline" : ""}`} aria-labelledby="bk2-fees">
      <h3 id="bk2-fees">{t("pr_fees")}</h3>
      <p className="bk2-hint">{t("pr_fees_hint")}</p>
      <div className="bk2-card">
        {feeList.map((s) => (
          <div key={s.id} className="bk2-extra">
            <div className="bk2-stepper-row">
              <div className={`bk2-stepper-text${hasIcon(s.icon, s.iconData) ? " has-icon" : ""}`}>
                {hasIcon(s.icon, s.iconData) && <Icon value={s.icon} data={s.iconData} color={s.iconColor} size={20} className="bk2-extra-ico" />}
                <span>{s.label}</span>
                <small>{money(s.pricePerPerson)} {t("pr_per_pers")} · {t("pr_fee_each")}</small>
              </div>
              <em className="bk2-badge is-neutral">{paxTotal} × {money(s.pricePerPerson)}</em>
            </div>
            <ExtraDetails extra={s} />
          </div>
        ))}
      </div>
    </section>
    )}
    {extraList.length > 0 && (
    <section className={`bk2-sec${inline ? " bk2-extras-inline" : ""}`} aria-labelledby="bk2-extras">
      <h3 id="bk2-extras">{t("pr_extras")}</h3>
      <p className="bk2-hint">{t("pr_extras_hint")}</p>
      <div className="bk2-card">
        {extraList.map((s) => (
          <div key={s.id} className="bk2-extra">
            {s.mandatory ? (
              <div className="bk2-stepper-row">
                <div className={`bk2-stepper-text${hasIcon(s.icon, s.iconData) ? " has-icon" : ""}`}>
                  {hasIcon(s.icon, s.iconData) && <Icon value={s.icon} data={s.iconData} color={s.iconColor} size={20} className="bk2-extra-ico" />}
                  <span>{s.label}</span>
                  <small>{money(s.pricePerPerson)} {t("pr_per_pers")}</small>
                </div>
                <em className="bk2-badge is-neutral">{t("pr_extra_included")}</em>
              </div>
            ) : (
              <Stepper id={`bk2-x-${s.id}`} icon={hasIcon(s.icon, s.iconData) ? <Icon value={s.icon} data={s.iconData} color={s.iconColor} size={20} className="bk2-extra-ico" /> : null} label={s.label} hint={`${money(s.pricePerPerson)} ${t("pr_per_pers")}`} value={recap.persons[s.id] || 0} min={0} max={paxTotal} onChange={(n) => setExtras((x) => ({ ...x, [s.id]: n }))} />
            )}
            <ExtraDetails extra={s} />
          </div>
        ))}
      </div>
    </section>
    )}
  </>);

  const hotelsBlock = !omra && ready && (
    <section className="bk2-sec" aria-labelledby="bk2-hotels" aria-busy={loading}>
      <h3 id="bk2-hotels">{t("pr_hotels")}</h3>
      <p className="bk2-hint">{t("pr_hotels_hint")}</p>
      {choiceLost && <Notice>{t("pr_choice_lost")}</Notice>}
      {loading && <div className="bk2-skeleton" role="status">{t("pr_loading")}</div>}
      {stayError && (
        <Notice action={<button type="button" className="bk2-link" onClick={() => setTick((n) => n + 1)}>{t("pr_retry")}</button>}>
          {stayErrorKind === "departure_closed" ? t("pr_err_closed") : t("pr_err_options")}
        </Notice>
      )}
      {stay && stay.hotels.length === 0 && (
        <div className="bk2-empty" role="status">
          <b>{t("pr_empty_t")}</b>
          {otherDates.length > 0 && (
            <>
              <span>{t("pr_empty_d")}</span>
              {datePills(otherDates)}
            </>
          )}
        </div>
      )}
      {/* Mobile : une ligne (tri, « Filtres », nombre d'hôtels) ; les filtres dans un panneau du bas. */}
      {showTools && (
        <div className="bk2-mtools">
          <select className="bk2-msort" aria-label={t("pr_sort")} value={hotelSort} onChange={(e) => setHotelSort(e.target.value)}>
            {SORTS.map((k) => <option key={k} value={k}>{t(SORT_LABELS[k])}</option>)}
          </select>
          {canFilter && (
            <button type="button" className={`bk2-mfilter${filterCount ? " is-on" : ""}`} aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M4.5 8h7M7 12h2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
              {t("pr_f_btn")}{filterCount ? ` · ${filterCount}` : ""}
            </button>
          )}
          <span className="bk2-mcount" role="status">{fill(t(shownHotels.length === 1 ? "pr_f_hotels1" : "pr_f_hotels"), { n: shownHotels.length })}</span>
        </div>
      )}
      {showTools && (
        <FilterSheet
          open={filtersOpen}
          title={t("pr_f_label")}
          closeLabel={t("pr_close")}
          onClose={() => setFiltersOpen(false)}
          footer={(
            <>
              <button type="button" className="bk2-link" disabled={!filterCount} onClick={() => setHotelFilters(NO_FILTERS)}>{t("pr_f_reset")}</button>
              <button type="button" className="bk2-sheet-go" onClick={() => setFiltersOpen(false)}>
                {fill(t(shownHotels.length === 1 ? "pr_f_show1" : "pr_f_show"), { n: shownHotels.length })}
              </button>
            </>
          )}
        >
          {facets.formulas.length > 0 && chipGroup("formula", t("pr_f_formula"), facets.formulas.map((v) => [v, v]), "")}
          {facets.stars.length > 0 && chipGroup("stars", t("pr_f_stars"), facets.stars.map((v) => [v, `${v} ★`]), 0)}
          {facets.cities.length > 0 && chipGroup("city", t("pr_f_city"), facets.cities.map((v) => [v, v]), "")}
          {facets.instant && (
            <button type="button" className={`bk2-chip${activeFilters.instant ? " is-on" : ""}`} aria-pressed={activeFilters.instant} onClick={() => setFilter("instant", !activeFilters.instant)}>
              {t("pr_f_instant")}
            </button>
          )}
        </FilterSheet>
      )}
      {showTools && (
        <div className="bk2-tools" role="group" aria-label={t("pr_f_label")}>
          <label className="bk2-sort">
            <span>{t("pr_sort")}</span>
            <select value={hotelSort} onChange={(e) => setHotelSort(e.target.value)}>
              {SORTS.map((k) => <option key={k} value={k}>{t(SORT_LABELS[k])}</option>)}
            </select>
          </label>
          {facets.formulas.length > 0 && chipGroup("formula", t("pr_f_formula"), facets.formulas.map((v) => [v, v]), "")}
          {facets.stars.length > 0 && chipGroup("stars", t("pr_f_stars"), facets.stars.map((v) => [v, `${v} ★`]), 0)}
          {facets.cities.length > 0 && chipGroup("city", t("pr_f_city"), facets.cities.map((v) => [v, v]), "")}
          {facets.instant && (
            <button type="button" className={`bk2-chip${activeFilters.instant ? " is-on" : ""}`} aria-pressed={activeFilters.instant} onClick={() => setFilter("instant", !activeFilters.instant)}>
              {t("pr_f_instant")}
            </button>
          )}
          <p className="bk2-tools-count" role="status">
            {fill(t("pr_f_count"), { n: shownHotels.length, total: stay.hotels.length })}
            {hasFilters(activeFilters) && (
              <button type="button" className="bk2-link" onClick={() => setHotelFilters(NO_FILTERS)}>{t("pr_f_reset")}</button>
            )}
          </p>
        </div>
      )}
      {stay && stay.hotels.length > 0 && shownHotels.length === 0 && (
        <div className="bk2-empty" role="status">
          <b>{t("pr_f_none")}</b>
          <button type="button" className="bk2-link" onClick={() => setHotelFilters(NO_FILTERS)}>{t("pr_f_reset")}</button>
        </div>
      )}
      {stay && shownHotels.length > 0 && (
        <div className="bk2-hotels">
          {shownHotels
            .map((h, hi) => {
              const from = cheapestPerPerson(h);
              // Comparaison des répartitions (façon Expedia) : moins chère repérée, écart sur les autres.
              const cmp = optionCompare(h.options);
              // Circuit : les hôtels des étapes en carrousel, l'itinéraire à la place de la ville,
              // pas d'étiquette qui répète le nom de la formule ni d'étoiles d'un seul hôtel.
              const circuit = h.itinerary.length > 1;
              const pkgImgs = (pkg.images || []).slice(hi % Math.max(1, (pkg.images || []).length)).concat(pkg.images || []);
              return (
                <Fragment key={h.hotelId}>
                <article
                  className={`bk2-hotel${sel?.hotel.hotelId === h.hotelId ? " is-on" : ""}`}
                  onMouseEnter={() => setHoverCard(h.hotelId)}
                  onMouseLeave={() => setHoverCard((x) => (x === h.hotelId ? null : x))}
                >
                  <div className="bk2-hotel-img">
                    {circuit ? (
                      <CircuitCover stages={h.itinerary} fallback={pkgImgs} t={t} nightsLabel={(n) => (n === 1 ? t("pr_night") : fill(t("pr_nights"), { n }))} />
                    ) : (
                      <HotelCover play={hoverCard === h.hotelId || sel?.hotel.hotelId === h.hotelId} name={h.name} photos={h.photos.length ? h.photos : h.photo ? [{ url: h.photo, alt: "" }] : pkg.images?.length ? [{ url: pkg.images[hi % pkg.images.length], alt: "" }] : []} sizes="(min-width: 640px) 200px, 100vw" />
                    )}
                  </div>
                  <div className="bk2-hotel-body">
                    {!circuit && (h.stars > 0 || h.formula) && (
                      <div className="bk2-hotel-top">
                        {h.stars > 0 ? <span className="bk2-stars" aria-label={`${h.stars} ★`}>{"★".repeat(h.stars)}</span> : <span />}
                        {/* Formule (package) de l'hôtel, en tag en haut à droite. */}
                        {h.formula && h.formula !== h.name && <span className="bk2-hotel-tag">{h.formula}</span>}
                      </div>
                    )}
                    <h4 id={`bk2-h-${h.hotelId}`}>{h.name}</h4>
                    <p className="bk2-meta">
                      {[circuit ? h.itinerary.map((s) => s.city || s.name).join(" → ") : h.city, h.nights ? (h.nights === 1 ? t("pr_night") : fill(t("pr_nights"), { n: h.nights })) : ""].filter(Boolean).join(" · ")}
                      {from !== null && <> · {t("pr_from")} <b>{money(from)}</b> {t(h.options.some((o) => adultPrice(o) !== null) ? "pr_per_adult" : "pr_per_pers")}</>}
                    </p>
                    {h.itinerary.length > 1 && (
                      <ol className="bk2-itin" aria-label={t("pr_itinerary")}>
                        {h.itinerary.map((s, i) => (
                          <li key={i}><b>{s.city || s.name}</b> <span>{s.name}{s.nights ? ` · ${s.nights === 1 ? t("pr_night") : fill(t("pr_nights"), { n: s.nights })}` : ""}</span></li>
                        ))}
                      </ol>
                    )}
                    <div className="bk2-options" role="radiogroup" aria-labelledby={`bk2-h-${h.hotelId}`}>
                      {h.options.map((o) => {
                        const on = sel?.hotel.hotelId === h.hotelId && sel.option.key === o.key;
                        return (
                          <button key={o.key} type="button" role="radio" aria-checked={on} className={`bk2-option${on ? " is-on" : ""}`} onClick={() => setSelection({ hotelId: h.hotelId, optionKey: o.key })}>
                            <i aria-hidden="true" />
                            <span className="bk2-option-main">
                              <b>{optionLabel(o)}</b>
                              {o.key === cmp.cheapestKey && <em className="bk2-badge is-best">{t("pr_cheapest")}</em>}
                              {o.onRequest && <em className="bk2-badge">{t("pr_on_request")}</em>}
                              {kidsBadges(o)}
                              {childExtraBeds(o) > 0 && <small className="bk2-option-note">{extraBedNote(o)}</small>}
                              {kidsNote(o) && <small className="bk2-option-note">{kidsNote(o)}</small>}
                              <RoomDetails rooms={o.rooms} />
                            </span>
                            <span className="bk2-option-price">
                              <small>{adultPrice(o) !== null ? `${mixedAdultPrices(o) ? `${t("pr_from")} ` : ""}${money(adultPrice(o))} ${t("pr_per_adult")}` : `${money(o.perPerson)} ${t("pr_per_pers")}`}</small>
                              <b>{money(o.total)}</b>
                              {cmp.delta[o.key] > 0 && <small className="bk2-option-delta">{fill(t("pr_delta"), { amount: money(cmp.delta[o.key]) })}</small>}
                            </span>
                          </button>
                        );
                      })}
                      {h.familyRoom && (() => {
                        const on = sel?.hotel.hotelId === h.hotelId && !!sel.option.familyRoom;
                        return (
                          <button type="button" role="radio" aria-checked={on} className={`bk2-option is-quote${on ? " is-on" : ""}`} onClick={() => setSelection({ hotelId: h.hotelId, optionKey: FAMILY_ROOM_KEY })}>
                            <i aria-hidden="true" />
                            <span className="bk2-option-main">
                              <b>{t("pr_family_room")}</b>
                              <small className="bk2-option-note">{t("pr_family_room_hint")}</small>
                            </span>
                            <span className="bk2-option-price">
                              <b>{t("pr_on_quote")}</b>
                            </span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                </article>
                {sel?.hotel.hotelId === h.hotelId && extrasSection(true)}
                </Fragment>
              );
            })}
        </div>
      )}
    </section>
  );

  const placesBlock = omra && ready && (
    <section className="bk2-sec" aria-labelledby="bk2-places" aria-busy={loading}>
      <h3 id="bk2-places">{t("pr_places")}</h3>
      <p className="bk2-hint">{t("pr_places_hint")}</p>
      {loading && <div className="bk2-skeleton" role="status">{t("pr_loading")}</div>}
      {stayError && (
        <Notice action={<button type="button" className="bk2-link" onClick={() => setTick((n) => n + 1)}>{t("pr_retry")}</button>}>
          {stayErrorKind === "departure_closed" ? t("pr_err_closed") : t("pr_err_options")}
        </Notice>
      )}
      {stay && bookable.length === 0 && (
        <div className="bk2-empty" role="status">
          <b>{t("pr_empty_t")}</b>
          {otherDates.length > 0 && (<><span>{t("pr_empty_d")}</span>{datePills(otherDates)}</>)}
        </div>
      )}
      {stay && bookable.length > 0 && (
        <div className="bk2-card">
          {wholeOffered && (
            <label className="bk2-check">
              <input type="checkbox" checked={wholeRoom} onChange={(e) => setWholeRoom(e.target.checked)} />
              <span>
                <b>{t("pr_whole_room")}</b>
                <small>{fill(t("pr_whole_room_hint"), { type: t(`pr_place_${wholeType}`) })}</small>
              </span>
            </label>
          )}
          {!wholeOn && (() => {
            let m = 0, f = 0, c = 0;
            return pilgrims.map((p) => {
              const label = p.gender === "m" ? fill(t("pr_man"), { n: ++m }) : p.gender === "f" ? fill(t("pr_woman"), { n: ++f }) : `${fill(t("pr_child"), { n: ++c })} · ${ageLabel(t, p.age)}`;
              return (
                <label key={p.id} className="bk2-field bk2-field--row">
                  <span>{label}</span>
                  <select value={typeOf(p)} onChange={(e) => setPlaceChoice((x) => ({ ...x, [p.id]: e.target.value }))}>
                    {placeTypes.map((pt) => (
                      <option key={pt.type} value={pt.type} disabled={pt.available === 0}>
                        {t(`pr_place_${pt.type}`)} · {money(pt.pricePerPerson + depSupp)}{pt.available === 0 ? ` · ${t("pr_place_out")}` : pt.onRequest ? ` · ${t("pr_on_request")}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              );
            });
          })()}
          {ageList.some((a) => isInfant(a, infantMaxAge)) && <p className="bk2-hint">{fill(t("pr_infant_note"), { age: infantMaxAge })}</p>}
        </div>
      )}
    </section>
  );

  const recapAside = (cta) => (
    <aside className="bk2-recap" aria-labelledby="bk2-recap-t">
      <div className="bk2-recap-trip">
        {pkg.image ? <img src={pkg.image} alt="" /> : <span aria-hidden="true" />}
        <div>
          <b>{pkg.title}</b>
          {departure && <small>{day(departure.date, { weekday: "long", day: "numeric", month: "long" })}{departure.to ? ` → ${day(departure.to, { day: "numeric", month: "long" })}` : ""}</small>}
        </div>
      </div>
      <h3 id="bk2-recap-t">{t("pr_recap")}</h3>
      <dl className="bk2-recap-rows">
        {onQuote && (
          <div>
            <dt>{sel.hotel.name}<small>{t("pr_family_room")}</small></dt>
            <dd>{t("pr_on_quote")}</dd>
          </div>
        )}
        {stayTotal > 0 && (
          <div>
            <dt>
              {omra ? t("pr_recap_stay") : sel.hotel.name}
              <small>{omra ? places.map((p) => `${p.count} × ${t(`pr_place_${p.type}`)}`).join(" · ") : optionLabel(sel.option)}</small>
            </dt>
            <dd>{money(stayTotal)}</dd>
          </div>
        )}
        {stayTotal > 0 && !omra && (sel.option.breakdown || []).map((b, i) => (
          <div key={`bd-${i}`} className="is-sub">
            <dt>{priceLineLabel(b)} <small>× {b.persons}{b.unit > 0 ? ` · ${money(b.unit)}` : ""}</small></dt>
            <dd>{b.total > 0 ? money(b.total) : t("pr_free")}</dd>
          </div>
        ))}
        {recap.seasonTotal !== 0 && (
          <div className="is-sub"><dt>{stay?.departure.label ? fill(t("pr_recap_season"), { label: stay.departure.label }) : t("pr_recap_season_plain")}</dt><dd>{money(recap.seasonTotal)}</dd></div>
        )}
        {recap.departureTotal !== 0 && (
          <div className="is-sub"><dt>{t("pr_recap_dep_supp")}</dt><dd>{money(recap.departureTotal)}</dd></div>
        )}
        {recap.supplementLines.map((l) => (
          <div key={l.id}><dt>{l.label} <small>× {l.persons}</small></dt><dd>{money(l.total)}</dd></div>
        ))}
      </dl>
      <div className="bk2-total">
        <span>{t("pr_total")}</span>
        <b>{onQuote ? t("pr_on_quote") : stayTotal > 0 ? money(recap.total) : "—"}</b>
      </div>
      {stayTotal > 0 && stay?.deposit.percent > 0 && (
        <p className="bk2-deposit">
          {/* Départ proche (solde J-x déjà atteint) : tout se règle après acceptation, comme l'échéancier du dossier. */}
          {recap.fullPayment ? t("pr_recap_full") : fill(t("pr_recap_deposit"), { p: stay.deposit.percent })} <b>{money(recap.deposit)}</b>
        </p>
      )}
      {onQuote ? <p className="bk2-hint">{t("pr_family_room_recap")}</p> : onRequest && <p className="bk2-hint"><em className="bk2-badge">{t("pr_on_request")}</em> {t("pr_on_request_hint")}</p>}
      {stay?.cancellation?.length > 0 && (
        <div className="bk2-cancel">
          <b>{t("pr_cancel_t")}</b>
          <ul>{stay.cancellation.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      )}
      <p className="bk2-nopay"><b>{t("pr_no_payment")}</b> {t("pr_no_payment_d")}</p>
      {cta}
    </aside>
  );

  let body;
  if (step === "done" && done) {
    body = (
      <div className="bk2-done">
        <span className="mk-eyebrow">{t("pr_done_t")}</span>
        {done.ref && (
          <p className="bk2-ref"><span>{t("pr_done_ref")}</span><b>{done.ref}</b></p>
        )}
        <p className="bk2-done-lead">{t("pr_done_d")}</p>
        {done.email && <p className="bk2-hint">{fill(t("pr_done_mail"), { email: done.email })}</p>}
        <button type="button" className="mk-btn" onClick={() => navigate(accessPath(done.accessUrl, done.id))}>
          {t("pr_done_open")} <span className="mk-btn-arrow"><Arrow size={14} /></span>
        </button>
        <h3>{t("pr_next_t")}</h3>
        {/* La suite en 4 étapes illustrées (retour du gérant du 30/11). */}
        <ol className="bk2-steps">
          {NEXT_STEPS.map((icon, i) => (
            <li key={i} className="bk2-step">
              <span className="bk2-step-ico" aria-hidden="true">
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
                <i>{i + 1}</i>
              </span>
              <b>{t(`pr_next_${i + 1}t`)}</b>
              <span>{t(`pr_next_${i + 1}`)}</span>
            </li>
          ))}
        </ol>
      </div>
    );
  } else if (step === "contact") {
    const field = (k, { help, ...props }) => (
      <label className="bk2-field">
        <span>{t(`pr_${k}`)} <em>{t("pr_required")}</em></span>
        <input
          ref={fieldRefs[k]}
          value={contact[k]}
          onChange={(e) => setContact((c) => ({ ...c, [k]: e.target.value }))}
          onBlur={() => touch(k)}
          aria-invalid={!!showErr(k)}
          aria-describedby={`bk2-${k}-help`}
          required
          {...props}
        />
        <small id={`bk2-${k}-help`} className={showErr(k) ? "is-error" : ""}>
          {showErr(k) ? t(errors[k]) : help ? t(help) : ""}
        </small>
      </label>
    );
    body = (
      <div className="bk2-grid">
        <form className="bk2-form" onSubmit={submit} noValidate>
          <section className="bk2-sec">
            {field("name", { autoComplete: "name" })}
            {field("phone", { type: "tel", inputMode: "tel", autoComplete: "tel", help: "pr_phone_hint" })}
            {field("email", { type: "email", inputMode: "email", autoComplete: "email", help: "pr_email_hint" })}
            <label className="bk2-check">
              <input type="checkbox" checked={wa} onChange={(e) => setWa(e.target.checked)} />
              <span>
                <b>{t("pr_whatsapp")}</b>
                <small>{t("pr_whatsapp_hint")}</small>
              </span>
            </label>
            {(offer.adjacentRooms || offer.cot || offer.familySuite || (youngKids && childRules.cotPolicy === "provided")) && (
              <fieldset className="bk2-needs">
                <legend>{t("pr_needs")}</legend>
                {offer.adjacentRooms && (
                  <label className="bk2-check">
                    <input type="checkbox" checked={needs.adjacentRooms} onChange={toggleNeed("adjacentRooms")} />
                    <span>
                      <b>{t("pr_need_adjacent")}</b>
                      <small>{t("pr_need_adjacent_hint")}</small>
                    </span>
                  </label>
                )}
                {offer.cot && (
                  <label className="bk2-check">
                    <input type="checkbox" checked={needs.cot} onChange={toggleNeed("cot")} />
                    <span>
                      <b>{t("pr_need_cot")}</b>
                      <small>{fill(t("pr_need_cot_hint"), { age: cotAge })}</small>
                    </span>
                  </label>
                )}
                {youngKids && childRules.cotPolicy === "provided" && <p className="bk2-hint">{fill(t("pr_cot_provided"), { age: cotAge })}</p>}
                {offer.familySuite && (
                  <label className="bk2-check">
                    <input type="checkbox" checked={needs.familySuite} onChange={toggleNeed("familySuite")} />
                    <span>
                      <b>{t("pr_need_family")}</b>
                      <small>{t("pr_need_family_hint")}</small>
                    </span>
                  </label>
                )}
              </fieldset>
            )}
            <label className="bk2-field">
              <span>{t("pr_notes")}</span>
              <textarea rows={3} value={notes} maxLength={1000} placeholder={t("pr_notes_ph")} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </section>
          {submitError && <Notice tone={submitError.kind === "preview" ? "info" : "error"}>{errorText(submitError)}</Notice>}
          <div className="bk2-actions">
            <button type="button" className="mk-btn mk-btn--ghost mk-btn--sm" onClick={() => goStep("stay")}>{t("pr_back")}</button>
            <button type="submit" className="mk-btn mk-btn--action" disabled={sending}>{sending ? t("pr_sending") : t("pr_submit")}</button>
          </div>
        </form>
        {recapAside(null)}
      </div>
    );
  } else {
    const cta = (
      <>
        {!canContinue && ready && !loading && stay && <p className="bk2-hint">{t(omra ? "pr_choose_places" : "pr_choose_first")}</p>}
        <button type="button" className="mk-btn mk-btn--action bk2-next" disabled={!canContinue} onClick={() => goStep("contact")}>
          {t("pr_continue")} <span className="mk-btn-arrow"><Arrow size={14} /></span>
        </button>
      </>
    );
    body = (
      <div className="bk2-grid">
        <div className="bk2-form">
          {submitError && <Notice>{errorText(submitError)}</Notice>}
          <section className="bk2-sec" aria-labelledby="bk2-dep">
            <h3 id="bk2-dep">{t("pr_departure")}</h3>
            {departures.length === 0 ? (
              <p className="bk2-hint">{t("pr_no_dates")}</p>
            ) : compactDate ? (
              <div className="bk2-depsel">
                {depCard(departure, {
                  summary: true,
                  action: (
                    <button ref={changeRef} type="button" className="bk2-depsel-change" aria-haspopup="dialog" aria-label={t("pr_change_date")} onClick={() => setDatesOpen(true)}>
                      {t("pr_change")}
                    </button>
                  ),
                })}
              </div>
            ) : (
              datePills(departures)
            )}
            {seatsShort && <Notice>{t("pr_err_full")}</Notice>}
          </section>
          {formulaBlock}
          {who}
          {hotelsBlock}
          {placesBlock}
          {omra && extrasSection(false)}
        </div>
        {recapAside(cta)}
        {datesOpen && compactDate && (
          <DatesDialog title={t("pr_dates_title")} closeLabel={t("pr_close")} onClose={() => { setDatesOpen(false); changeRef.current?.focus({ preventScroll: true }); }}>
            {datePills(departures)}
          </DatesDialog>
        )}
        {/* Mobile : barre fixe au-dessus des onglets — départ choisi, montant, « Continuer ». */}
        {departure && (
          <div className="bk2-bar">
            <div className="bk2-bar-info">
              <span>{day(departure.date, { day: "numeric", month: "short" })}{departure.to ? ` → ${day(departure.to, { day: "numeric", month: "short" })}` : ""}</span>
              {canContinue ? <b>{onQuote ? t("pr_on_quote") : money(recap.total)}</b> : <small>{t(omra ? "pr_choose_places" : "pr_choose_first")}</small>}
            </div>
            <button type="button" className="mk-btn mk-btn--sm mk-btn--action" disabled={!canContinue} onClick={() => goStep("contact")}>{t("pr_continue")}</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mk bk2-page">
      {!preview && <Header />}
      <main className="mk-wrap bk2-main">
        <button type="button" className="bk2-back" onClick={onBack}>
          <span aria-hidden="true"><Arrow size={13} /></span>
          {backLabel || t("pr_back_trip")}
        </button>
        <header className="bk2-head">
          <div>
            <span className="mk-eyebrow">{t("pr_eyebrow")}</span>
            <h1 className="mk-h2">{pkg.title}</h1>
            {pkg.subtitle && <p className="bk2-sub">{pkg.subtitle}</p>}
          </div>
          {step !== "done" && (
            <ol className="bk2-steps" aria-label={t("pr_eyebrow")}>
              <li aria-current={step === "stay" ? "step" : undefined} className={step === "stay" ? "is-on" : "is-done"}>1 · {t("pr_step_stay")}</li>
              <li aria-current={step === "contact" ? "step" : undefined} className={step === "contact" ? "is-on" : ""}>2 · {t("pr_step_contact")}</li>
            </ol>
          )}
        </header>
        <h2 ref={headRef} tabIndex={-1} className="bk2-sr">{step === "done" ? t("pr_done_t") : t(step === "contact" ? "pr_step_contact" : "pr_step_stay")}</h2>
        {body}
      </main>
      {!preview && <Footer />}
    </div>
  );
}
