import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Badge, Card, ErrorNote, Loading } from "../../components/ops/OpsUI";
import { SITE_URL } from "../../marketing/seo";
import { dateFr } from "../../services/opsFormat";
import { getSeoIndexing, isUnavailable } from "../../services/seoAdmin";
import { Unavailable } from "./SeoShared";

const when = (iso) => (iso ? dateFr(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const host = (url) => String(url || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");

/** Search Console : vérification de la propriété de domaine (TXT dans la zone DNS cPanel), puis sitemap. */
function SearchConsoleGuide({ siteUrl, sitemapUrl, connected }) {
  const domain = host(siteUrl);
  return (
    <Card label="Google Search Console">
      <div className="seo-idx-head">
        <h2 className="seo-h2">Google Search Console</h2>
        <Badge cls={connected ? "ok" : "muted"}>{connected ? "Connecté" : "Non connecté"}</Badge>
      </div>
      <p className="seo-p">
        Search Console montre les recherches qui mènent au site, les pages indexées et les erreurs d'exploration. La propriété se vérifie une
        seule fois, par un enregistrement DNS.
      </p>
      <ol className="seo-guide">
        <li>
          Ouvrez <a href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Google Search Console</a> avec le compte
          Google de l'agence, puis <b>Ajouter une propriété</b> → type <b>Domaine</b> → saisissez <code>{domain}</code>.
        </li>
        <li>Google affiche un enregistrement <b>TXT</b> (<code>google-site-verification=…</code>) : copiez-le.</li>
        <li>
          Dans cPanel, ouvrez <b>Zone Editor</b> (Éditeur de zone) → ligne <code>{domain}</code> → <b>Gérer</b> → <b>Ajouter un
          enregistrement</b> : type <b>TXT</b>, nom <code>{domain}.</code> (la racine du domaine), valeur collée, TTL par défaut. Enregistrez.
        </li>
        <li>Revenez dans Search Console et cliquez sur <b>Valider</b>. La propagation DNS peut prendre de quelques minutes à quelques heures.</li>
        <li>
          Menu <b>Sitemaps</b> → ajoutez <code>{sitemapUrl}</code> → <b>Envoyer</b>. Google relit ensuite le sitemap de lui-même.
        </li>
      </ol>
    </Card>
  );
}

export default function SeoIndexingTab() {
  const [state, setState] = useState({ status: "loading", data: null, error: null });

  useEffect(() => {
    let alive = true;
    getSeoIndexing()
      .then((data) => alive && setState({ status: "ready", data: data || {}, error: null }))
      .catch((e) => alive && setState({ status: isUnavailable(e) ? "unavailable" : "error", data: null, error: e }));
    return () => {
      alive = false;
    };
  }, []);

  if (state.status === "loading") return <Card><Loading label="Chargement…" /></Card>;

  const d = state.data || {};
  const siteUrl = d.siteUrl || SITE_URL;
  const sitemapUrl = d.sitemapUrl || `${siteUrl.replace(/\/$/, "")}/sitemap.xml`;
  const idx = d.indexNow || {};
  const pings = idx.lastPings || [];

  return (
    <>
      {state.status === "unavailable" && (
        <Unavailable>
          L'API en service ne génère pas encore le sitemap dynamique ni les notifications IndexNow. Le guide Search Console ci-dessous est déjà
          utilisable.
        </Unavailable>
      )}
      {state.status === "error" && <ErrorNote error={state.error} />}

      {state.status === "ready" && (
        <div className="ops-grid-2">
          <Card label="Sitemap">
            <div className="seo-idx-head">
              <h2 className="seo-h2">Sitemap</h2>
              <Badge cls="ok">Automatique</Badge>
            </div>
            <p className="seo-p">Liste des pages indexables, mise à jour à chaque modification du catalogue ou des textes SEO.</p>
            <a className="seo-urlbox" href={sitemapUrl} target="_blank" rel="noreferrer">
              <span>{sitemapUrl}</span>
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          </Card>

          <Card label="IndexNow">
            <div className="seo-idx-head">
              <h2 className="seo-h2">IndexNow</h2>
              <Badge cls={idx.enabled ? "ok" : "muted"}>{idx.enabled ? "Actif" : "Inactif"}</Badge>
            </div>
            <p className="seo-p">
              Prévient Bing, Yandex et les moteurs partenaires dès qu'une page change (Google, lui, relit le sitemap).
              {idx.keyUrl && (
                <>
                  {" "}Clé publique : <a className="seo-mono" href={idx.keyUrl} target="_blank" rel="noreferrer">{idx.keyUrl.replace(/^https?:\/\//, "")}</a>
                </>
              )}
            </p>
            {pings.length ? (
              <table className="ops-table seo-pings">
                <thead><tr><th>Envoi</th><th>Pages</th><th>Réponse</th></tr></thead>
                <tbody>
                  {pings.slice(0, 8).map((p, i) => {
                    const urls = Array.isArray(p.urls) ? p.urls : [];
                    const ok = typeof p.ok === "boolean" ? p.ok : Number(p.status) >= 200 && Number(p.status) < 300;
                    return (
                      <tr key={`${p.at}-${i}`}>
                        <td>{when(p.at)}</td>
                        <td title={urls.join("\n")}>
                          <span className="seo-mono">{urls[0] ? urls[0].replace(/^https?:\/\/[^/]+/, "") || "/" : "—"}</span>
                          {urls.length > 1 && <span className="ops-muted"> +{urls.length - 1}</span>}
                        </td>
                        <td><Badge cls={ok ? "ok" : "danger"}>{p.status ?? "—"}</Badge></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="seo-p">Aucun envoi pour l'instant.</p>
            )}
          </Card>
        </div>
      )}

      <SearchConsoleGuide siteUrl={siteUrl} sitemapUrl={sitemapUrl} connected={!!d.searchConsole?.connected} />
    </>
  );
}
