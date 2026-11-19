import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { isAdmin } from "../../services/roles";
import { request } from "../../services/api";
import db, { Collections, Query } from "../../services/database";
import { agencyFromPackages } from "../../services/agency";
import { getSeoIndexing } from "../../services/seoAdmin";
import { listSocialAccounts } from "../../services/social";
import { normalizeAccounts } from "../../services/socialFormat";
import { globalSetupItems } from "../../services/socialSetup";
import { listDevices, currentEnvironment } from "../../services/push";
import { pushSetupItems } from "../../services/pushSetup";
import "./SetupCard.css";

/** Fiche agence (même lecture que le site : document `products` data.kind = "agency"). */
async function loadAgencyDoc() {
  const res = await db.list(Collections.PRODUCTS, [Query.search("data", '"kind":"agency"'), Query.limit(1)]);
  return agencyFromPackages(res.documents);
}

// Chaque source qui échoue (404, erreur, droits) vaut null : elle est ignorée.
const quiet = (p) => p.then((v) => v).catch(() => null);

const TONE_LABEL = { todo: "À faire", warn: "À corriger", info: "Info" };

/**
 * « Mise en route » : configurations encore à faire sur le site — clés
 * d'intégration, Search Console, réseaux sociaux, fiche agence, page
 * « Bientôt en ligne » (admin) — et, pour chaque membre de l'équipe, les
 * notifications push sur son téléphone (pushSetup.js). Masquée quand tout
 * est fait ou pendant la lecture.
 */
/**
 * `variant="line"` (Admin › Aujourd'hui, gérant) : une ligne qui mène à Console › Mise en route ;
 * `variant="card"` : la liste complète (Console, ou conseiller pour ses notifications).
 */
export default function SetupCard({ reloadKey = 0, variant = "card", empty = null }) {
  const { user } = useAuth() || {};
  const admin = isAdmin(user);
  const staff = !!user;
  const [items, setItems] = useState(null);

  useEffect(() => {
    if (!staff) return;
    let alive = true;
    const none = Promise.resolve(null);
    Promise.all([
      admin ? quiet(request("GET", "/v1/settings/integrations").then((r) => (Array.isArray(r?.integrations) ? r.integrations : null))) : none,
      admin ? quiet(getSeoIndexing()) : none,
      admin ? quiet(listSocialAccounts().then(normalizeAccounts)) : none,
      admin ? quiet(loadAgencyDoc()) : none,
      quiet(listDevices()),
    ]).then(([integrations, indexing, socialAccounts, agency, devices]) => {
      if (!alive) return;
      setItems([
        ...pushSetupItems({ devices, environment: currentEnvironment() }),
        ...(admin ? globalSetupItems({ integrations, indexing, socialAccounts, agency }) : []),
      ]);
    });
    return () => {
      alive = false;
    };
  }, [admin, staff, reloadKey]);

  if (!staff || !items) return null;
  if (!items.length) return empty;

  if (variant === "line" && admin) {
    return (
      <Link to="/console/mise-en-route" className="su-line">
        <span className="su-dot warn" aria-hidden="true" />
        <span><b>{items.length} réglage{items.length > 1 ? "s" : ""} à terminer</b> · Console › Mise en route</span>
        <ChevronRight size={15} className="td-chevron" aria-hidden="true" />
      </Link>
    );
  }

  return (
    <section className="su-root" aria-labelledby="su-title">
      <div className="su-head">
        <h2 id="su-title" className="td-title">Mise en route</h2>
        <span className="su-count">{items.length} configuration{items.length > 1 ? "s" : ""} à terminer</span>
      </div>
      <ul className="su-list">
        {items.map((it) => (
          <li key={it.key}>
            <Link to={it.to} className="su-item">
              <span className={`su-dot ${it.tone}`} aria-hidden="true" />
              <span className="su-text">
                <b>{it.label}</b>
                <span>{it.hint}</span>
              </span>
              <span className={`su-tone ${it.tone}`}>{TONE_LABEL[it.tone]}</span>
              <ChevronRight size={15} className="td-chevron" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
