import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { GoogleReCaptchaProvider } from "react-google-recaptcha-v3";
import { RECAPTCHA_SITE_KEY } from "../services/recaptcha";
import { usePackages } from "../context/PackageViewerContext";
import { getAvailability } from "../services/operations";
import { departureOptions } from "../services/bookingLogic";
import { useAgency } from "../services/useAgency";
import { useLocale } from "./i18n";
import Header from "./Header";
import { Footer } from "./Sections";
import StayBooking from "./booking/StayBooking";
import { bookingPrefill } from "./booking/prefill";
import { upcomingDepartures } from "./dates";
import { packageFromDoc } from "./packageDoc";
import { packagePath } from "./seo";
import { usePageMeta } from "./usePageMeta";
import { SiteBookingSkeleton } from "../components/skeleton/SiteSkeletons";
import "./marketing.css";

/**
 * Pré-réservation d'un voyage : /reserver/<id>?date=AAAA-MM-JJ&adults=2&ages=4,9&h=<hôtel>
 * (ouverte depuis la fiche voyage ; anciens liens acceptés, voir booking/prefill.js). Non indexée.
 */
export default function BookingPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t, locale } = useLocale();
  const { fetchById, selectedPkg, loading } = usePackages();
  const agency = useAgency();

  useEffect(() => {
    if (id) fetchById(id).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Places restantes, supplément, « garanti » et date ISO de chaque départ (agrégats publics).
  const [avail, setAvail] = useState({ id: null, departures: [] });
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    getAvailability(id).then(
      (a) => alive && setAvail({ id, departures: a?.departures || [] }),
      () => alive && setAvail({ id, departures: [] })
    );
    return () => {
      alive = false;
    };
  }, [id]);

  // selectedPkg peut encore être le voyage précédent pendant le chargement.
  const doc = selectedPkg?.$id === id ? selectedPkg : null;
  const pkg = useMemo(() => packageFromDoc(doc, locale), [doc, locale]);
  const departures = useMemo(
    () => (pkg ? departureOptions({ trip: upcomingDepartures(pkg.departureDates), availability: avail.id === id ? avail.departures : [] }) : []),
    [pkg, avail, id]
  );

  usePageMeta(pkg ? `${t("pk_book")} — ${pkg.title || pkg.destination}` : t("pk_book"), undefined, { noindex: true });

  // Le parcours démarre une fois la disponibilité connue (dates ISO de l'API).
  if (!pkg || avail.id !== id) {
    const notFound = !loading && !pkg;
    return (
      <div className="mk">
        <Header />
        {notFound ? (
          <main className="mk-wrap mk-page-head" style={{ minHeight: "60vh" }}>
            <h1 className="mk-h2">{t("pk_notfound")}</h1>
          </main>
        ) : (
          <main><SiteBookingSkeleton label={t("loading")} /></main>
        )}
        {notFound && <Footer />}
      </div>
    );
  }

  const title = pkg.title || `${pkg.destination ?? ""}${pkg.destinationAccent ?? ""}`;
  return (
    <GoogleReCaptchaProvider reCaptchaKey={RECAPTCHA_SITE_KEY}>
      <StayBooking
        key={id}
        kind="trip"
        pkg={{ id: pkg.$id, title, subtitle: [pkg.country, pkg.durationLabel].filter(Boolean).join(" · "), image: pkg.heroBg, images: [...new Set([pkg.heroBg, ...(pkg.gallery || []).map((g) => g.url)].filter(Boolean))] }}
        departures={departures}
        prefill={bookingPrefill(searchParams, { departures, hotelCategories: pkg.hotelCategories })}
        infantMaxAge={Number(agency.infantMaxAge) || 2}
        childRules={{ bedFromAge: Number(agency.childBedFromAge) || 0, cotPolicy: agency.cotPolicy || "on_request", familySuite: agency.familySuiteOnRequest !== false }}
        onBack={() => navigate(packagePath(pkg.$id, pkg.title))}
      />
    </GoogleReCaptchaProvider>
  );
}
