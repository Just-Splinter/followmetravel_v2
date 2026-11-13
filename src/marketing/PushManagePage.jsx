import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Header from "./Header";
import { Footer } from "./Sections";
import { useLocale } from "./i18n";
import { pushT } from "./pushI18n";
import { usePageMeta } from "./usePageMeta";
import PushOptIn from "./PushOptIn";
import InstallApp from "./InstallApp";
import { useTravelDataOptional } from "../context/TravelDataContext";
import { useSeoPages } from "../services/seoPages";
import { currentEnvironment, lookupHere, unsubscribeOneClick, updateOffersHere } from "../services/pushPublic";
import "./marketing.css";
import "./push.css";

/**
 * /notifications : les notifications de ce navigateur. Lien « Se désabonner »
 * des notifications d'offres (?unsub=<id>.<jeton>) : désinscription en un
 * clic dès l'ouverture. Puis : sujets suivis, retrait, arrêt des offres.
 */
export default function PushManagePage() {
  const { locale } = useLocale();
  const t = pushT(locale);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const travel = useTravelDataOptional();
  const seo = useSeoPages();
  usePageMeta(t("mg_title"), undefined, { noindex: true });

  const [banner, setBanner] = useState(null); // { tone, text }
  const [here, setHere] = useState(undefined); // undefined : lecture ; null : pas abonné
  const [busy, setBusy] = useState(false);
  const env = currentEnvironment();
  const unsub = params.get("unsub");

  useEffect(() => {
    let alive = true;
    (async () => {
      if (unsub) {
        const r = await unsubscribeOneClick(unsub).catch(() => null);
        if (alive) setBanner(r?.unsubscribed ? { tone: "ok", text: t("mg_unsub_ok") } : { tone: "bad", text: t("mg_unsub_err") });
        setParams((p) => { p.delete("unsub"); return p; }, { replace: true });
      }
      const r = await lookupHere().catch(() => null);
      if (alive) setHere(r);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Noms des destinations (catalogue, pages SEO) pour les identifiants suivis. */
  const names = useMemo(() => {
    const m = new Map();
    for (const d of travel?.destinations || []) if (d?.$id && d.name) m.set(d.$id, d.name);
    for (const p of seo?.destinations || []) if (p.entityId && p.label) m.set(p.entityId, p.label);
    return m;
  }, [travel?.destinations, seo]);
  const label = (id) => names.get(id) || id.replace(/^pays:/, "").replace(/-/g, " ");

  const save = async (interests) => {
    setBusy(true);
    try {
      const marketing = interests.omra || interests.destinations.length > 0 || here?.interests?.all === true;
      const r = await updateOffersHere({ marketing, interests, lang: locale });
      setHere((h) => (r?.subscribed === false ? null : { ...h, marketing, interests }));
      if (!marketing) setBanner({ tone: "ok", text: t("mg_stopped") });
    } catch {
      setBanner({ tone: "bad", text: t("offer_error") });
    } finally {
      setBusy(false);
    }
  };

  const stopAll = () => save({ destinations: [], omra: false });
  const interests = here?.interests || { destinations: [], omra: false };
  const topics = [
    ...(interests.omra ? [{ key: "omra", text: t("mg_omra"), next: { ...interests, omra: false } }] : []),
    ...interests.destinations.map((d) => ({ key: d, text: t("mg_dest", { name: label(d) }), next: { ...interests, destinations: interests.destinations.filter((x) => x !== d) } })),
  ];
  const go = (path) => (e) => {
    e.preventDefault();
    navigate(path);
  };

  return (
    <div className="mk">
      <Header />
      <main style={{ minHeight: "60vh" }}>
        <div className="mk-wrap mk-page-head" style={{ paddingBottom: 20 }}>
          <span className="mk-eyebrow">Follow Me Travel</span>
          <h1 className="mk-h2" style={{ marginTop: 16 }}>{t("mg_title")}</h1>
        </div>
        <div className="mk-wrap">
        <div className="mk-push-page">
          <p className="mk-push-lead">{t("mg_lead")}</p>

          {banner && <p className={`mk-push-banner is-${banner.tone}`} role="status">{banner.text}</p>}

          {["unsupported", "ios-old"].includes(env) ? (
            <section className="mk-push-card"><p>{t("mg_unsupported")}</p></section>
          ) : here === undefined ? null : here?.marketing ? (
            <section className="mk-push-card" aria-label={t("mg_topics")}>
              <h2>{t("mg_topics")}</h2>
              <ul className="mk-push-topics">
                {topics.length ? topics.map((x) => (
                  <li key={x.key}>
                    <span>{x.text}</span>
                    <button type="button" className="mk-push-link" disabled={busy} onClick={() => save(x.next)}>{t("mg_remove")}</button>
                  </li>
                )) : <li><span>{t("mg_all")}</span></li>}
              </ul>
              <div className="mk-push-row">
                <button type="button" className="mk-btn mk-btn--sm mk-btn--ghost" disabled={busy} onClick={stopAll}>{t("mg_stop")}</button>
              </div>
            </section>
          ) : (
            <>
              <section className="mk-push-card"><p>{t("mg_none")}</p></section>
              <PushOptIn kind="all" interest={{}} force className="is-wide" />
            </>
          )}

          <section className="mk-push-card">
            <p>
              {t("mg_client")}{" "}
              <a className="mk-push-link" href="/profil#notifications" onClick={go("/profil#notifications")}>{t("mg_client_link")}</a>
            </p>
            <div className="mk-push-row"><InstallApp /></div>
          </section>
        </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
