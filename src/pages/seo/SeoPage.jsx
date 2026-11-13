import { useSearchParams } from "react-router-dom";
import { Page } from "../../components/ops/OpsUI";
import SeoPagesTab from "./SeoPagesTab";
import SeoAgentTab from "./SeoAgentTab";
import SeoIndexingTab from "./SeoIndexingTab";
import "./seo.css";

const TABS = [
  { key: "pages", label: "Pages", Comp: SeoPagesTab },
  { key: "agent", label: "Agent IA", Comp: SeoAgentTab },
  { key: "indexation", label: "Indexation", Comp: SeoIndexingTab },
];

/**
 * Dashboard → SEO (admin + conseiller) : textes SEO des pages publiques,
 * propositions de l'agent IA à valider, sitemap / IndexNow / Search Console.
 * Onglet dans l'URL (?tab=agent, ?tab=agent&view=keywords) pour les liens directs ;
 * ?page=<clé> ouvre l'éditeur d'une page (liens de l'agent IA).
 */
export default function SeoPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get("tab")) || TABS[0];
  const select = (key) =>
    setParams((p) => {
      // Sous-vue et sélection de l'onglet quitté (?view=, ?p=, ?page=) : sans objet ailleurs.
      for (const k of ["view", "p", "page"]) p.delete(k);
      if (key === TABS[0].key) p.delete("tab");
      else p.set("tab", key);
      return p;
    }, { replace: true });
  const onKeyDown = (e) => {
    const i = TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length] : e.key === "ArrowLeft" ? TABS[(i + TABS.length - 1) % TABS.length] : null;
    if (!next) return;
    e.preventDefault();
    select(next.key);
    document.getElementById(`seo-tab-${next.key}`)?.focus();
  };
  const Comp = tab.Comp;

  return (
    <Page
      title="SEO"
      subtitle="Titres, descriptions et contenus que Google voit sur le site public. L'agent IA propose des optimisations, l'équipe les valide."
    >
      <div className="res-tabs seo-tabs" role="tablist" aria-label="Sections SEO" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.key}
            id={`seo-tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={t.key === tab.key}
            aria-controls="seo-panel"
            tabIndex={t.key === tab.key ? 0 : -1}
            className={`res-tab ${t.key === tab.key ? "active" : ""}`}
            onClick={() => select(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="seo-panel" role="tabpanel" aria-labelledby={`seo-tab-${tab.key}`} className="seo-panel">
        <Comp key={tab.key} />
      </div>
    </Page>
  );
}
