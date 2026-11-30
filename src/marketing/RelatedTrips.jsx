// Fin de la fiche voyage : carrousel des autres voyages de la même destination
// (« Nos voyages en Turquie »), à la place du simple lien (retour du gérant du
// 30/11). Sans autre voyage de la destination : d'autres voyages en ligne.
// La fiche n'est pas sous TravelDataProvider : le catalogue est lu ici (public).
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import db, { Collections } from "../services/database";
import { isPubliclyVisible, isSiteDoc } from "../services/siteDocs";
import { useLocale } from "./i18n";
import { Arrow, ArrowLink, Rail, Reveal } from "./ui";
import { dayLabel, packageCards } from "./homeData";
import { packagePath } from "./seo";
import { inPlace, packageDestinationId } from "./destinations";
import MediaImg from "./MediaImg";

const MAX = 8;

/**
 * `doc` : document du voyage affiché ; `destPage` : page destination
 * ({ path, label, entityId }) ou null.
 */
export default function RelatedTrips({ doc, destPage }) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const [docs, setDocs] = useState(null);
  const nf = useMemo(() => new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA"), [locale]);

  useEffect(() => {
    let alive = true;
    db.listAll(Collections.PRODUCTS)
      .then((res) => alive && setDocs((res.documents ?? []).filter((p) => !isSiteDoc(p) && isPubliclyVisible(p))))
      .catch(() => alive && setDocs([]));
    return () => {
      alive = false;
    };
  }, []);

  const { same, cards } = useMemo(() => {
    if (!docs || !doc) return { same: false, cards: [] };
    const others = docs.filter((p) => p.$id !== doc.$id);
    const destId = destPage?.entityId || packageDestinationId(doc);
    const mine = others.filter((p) => (destId && packageDestinationId(p) === destId) || (!destId && doc.country && p.country === doc.country));
    const list = mine.length ? mine : others;
    return { same: mine.length > 0, cards: packageCards(list, [], locale).slice(0, MAX) };
  }, [docs, doc, destPage, locale]);

  if (!cards.length) return null;

  const place = destPage?.label || doc?.country || "";
  const title = same && place
    ? t("pk_related_title").replace("{place}", inPlace(place)).replace("{name}", place)
    : t("pk_related_other");
  const go = (c) => navigate(packagePath(c.id, c.title));

  return (
    <section className="mk-section mk-pk-related" aria-label={title}>
      <div className="mk-wrap">
      <div className="mk-pk-related-head">
        <h2 className="mk-h2">{title}</h2>
        {destPage && (
          <ArrowLink onClick={() => navigate(destPage.path)}>
            {t("pk_related_all")}
          </ArrowLink>
        )}
      </div>
      <Rail as="ol" className="mk-depcards">
        {cards.map((c, i) => (
          <Reveal as="li" key={c.id} delay={i * 50}>
            <a className="mk-depc" href={packagePath(c.id, c.title)} onClick={(e) => { e.preventDefault(); go(c); }}>
              <span className="mk-depc-fig">
                {c.img ? <MediaImg src={c.img} alt="" sizes="(min-width: 1100px) 290px, min(80vw, 290px)" loading="lazy" /> : <span className="mk-depc-fallback" aria-hidden="true">{(c.title || "—").charAt(0)}</span>}
              </span>
              <span className="mk-depc-body">
                <strong>{c.title}</strong>
                <span className="mk-depc-meta">
                  {[c.country, c.duration, c.next ? `${t("trips_next")} : ${dayLabel(c.next, locale, { day: "numeric", month: "short" })}` : ""].filter(Boolean).join(" · ")}
                </span>
                <span className="mk-depc-foot">
                  <span className="mk-dep-price">
                    {c.price > 0 && <><span className="mk-dep-from">{t("trips_from")}</span><b>{nf.format(c.price)}</b> DH</>}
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
