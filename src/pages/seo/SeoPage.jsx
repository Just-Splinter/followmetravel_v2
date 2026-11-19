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
/** `only` : onglets de cette place (Admin : agent IA ; Console : pages, indexation). */
export default function SeoPage({ only = null, title = "SEO", subtitle = null }) {
  const [params, setParams] = useSearchParams();
  const tabs = only ? TABS.filter((t) => only.includes(t.key)) : TABS;
  const tab = tabs.find((t) => t.key === params.get("tab")) || tabs[0];
  const select = (key) =>
    setParams((p) => {
      // Sous-vue et sélection de l'onglet quitté (?view=, ?p=, ?page=) : sans objet ailleurs.
      for (const k of ["view", "p", "page"]) p.delete(k);
      if (key === tabs[0].key) p.delete("tab");
      else p.set("tab", key);
      return p;
    }, { replace: true });
  const onKeyDown = (e) => {
    const i = tabs.indexOf(tab);
    const next = e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length] : e.key === "ArrowLeft" ? tabs[(i + tabs.length - 1) % tabs.length] : null;
    if (!next) return;
    e.preventDefault();
    select(next.key);
    document.getElementById(`seo-tab-${next.key}`)?.focus();
  };
  const Comp = tab.Comp;

  return (
    <Page
      title={title}
      subtitle={subtitle || "Titres, descriptions et contenus que Google voit sur le site public. L'agent IA propose des optimisations, l'équipe les valide."}
    >
      {tabs.length > 1 && (
      <div className="res-tabs seo-tabs" role="tablist" aria-label="Sections SEO" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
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
      )}
      <div id="seo-panel" role="tabpanel" aria-labelledby={`seo-tab-${tab.key}`} className="seo-panel">
        <Comp key={tab.key} />
      </div>
    </Page>
  );
}
