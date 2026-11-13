// Briques de la page SEO du dashboard (aperçu Google, compteur, valeur d'un
// champ, aide « Variables disponibles », état « API pas encore à jour »).
import { CloudOff } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import { LIMITS, breadcrumbUrl, lengthTone, splitVariables } from "../../services/seoAdmin";

/** L'API en service n'a pas encore les routes SEO (404). */
export function Unavailable({ children }) {
  return (
    <section className="ops-card seo-unavailable">
      <div className="seo-unavailable-head">
        <span className="ops-empty-icon" aria-hidden="true"><CloudOff size={18} strokeWidth={1.8} /></span>
        <div>
          <h2>Disponible après la mise à jour de l'API</h2>
          <p>{children}</p>
        </div>
        <Badge cls="warn">Mise à jour requise</Badge>
      </div>
    </section>
  );
}

/** Compteur de caractères avec la plage conseillée. */
export function Counter({ field, value }) {
  const n = String(value || "").length;
  const [min, max] = LIMITS[field] || [];
  const tone = lengthTone(field, n);
  return (
    <span className={`seo-counter ${tone}`} title={max ? `Conseillé : ${min} à ${max} caractères` : undefined}>
      {n}{max ? ` / ${max}` : ""}
    </span>
  );
}

/** Aperçu « résultat Google » : titre bleu, URL, description. */
export function GooglePreview({ title, path, description, siteUrl }) {
  const desc = String(description || "");
  return (
    <div className="seo-serp" aria-label="Aperçu du résultat Google">
      <div className="seo-serp-site">
        <span className="seo-serp-fav" aria-hidden="true">F</span>
        <span className="seo-serp-host">
          <b>Follow Me Travel</b>
          <span>{breadcrumbUrl(siteUrl, path)}</span>
        </span>
      </div>
      <p className="seo-serp-title">{title}</p>
      <p className="seo-serp-desc">{desc.length > 160 ? `${desc.slice(0, 157).trimEnd()}…` : desc || "—"}</p>
    </div>
  );
}

/** Texte avec ses variables mises en évidence ({prix} → pastille). */
export function WithVariables({ text }) {
  return splitVariables(text).map((part, i) => (part.variable ? <code key={i} className="seo-var">{part.text}</code> : part.text));
}

/**
 * Aide « Variables disponibles » : chaque variable de la page avec sa valeur
 * du jour ; un clic l'insère au curseur du dernier champ texte utilisé
 * (`targetLabel`, null tant qu'aucun champ n'a été choisi).
 */
export function VariablesHelp({ variables, targetLabel, onInsert }) {
  const list = Array.isArray(variables) ? variables : [];
  if (!list.length) return null;
  return (
    <details className="seo-vars" open>
      <summary>
        <span className="seo-field-label">Variables disponibles</span>
        <span className="ops-muted">remplacées par les valeurs du catalogue à chaque affichage</span>
      </summary>
      <p className="seo-vars-hint" aria-live="polite">
        {targetLabel ? <>Un clic insère la variable dans <b>{targetLabel}</b>, au curseur.</> : "Cliquez dans un champ de texte, puis sur une variable pour l'insérer."}
        {" "}Sans valeur aujourd'hui, la phrase qui la contient n'est pas publiée.
      </p>
      <ul className="seo-vars-list">
        {list.map((v) => (
          <li key={v.name}>
            <button
              type="button"
              className="seo-var-btn"
              onMouseDown={(e) => e.preventDefault()} // garde le curseur dans le champ
              onClick={() => onInsert(v.token)}
              disabled={!targetLabel}
              aria-label={`Insérer ${v.token} (${v.label})`}
            >
              {v.token}
            </button>
            <span className="seo-var-meta">
              <span>{v.label}</span>
              <b className={v.value ? "" : "is-empty"}>{v.value || "aucune valeur aujourd'hui"}</b>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Valeur lisible d'un champ SEO (comparaison avant/après). */
export function FieldValue({ field, value }) {
  if (field === "faq") {
    const items = Array.isArray(value) ? value : [];
    if (!items.length) return <span className="ops-muted">Aucune question</span>;
    return (
      <ol className="seo-faqview">
        {items.map((x, i) => (
          <li key={i}>
            <b><WithVariables text={x.q} /></b>
            <span><WithVariables text={x.a} /></span>
          </li>
        ))}
      </ol>
    );
  }
  if (field === "keywords") {
    const items = Array.isArray(value) ? value : String(value || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!items.length) return <span className="ops-muted">—</span>;
    return <span className="ops-tags">{items.map((k) => <Badge key={k} cls="muted">{k}</Badge>)}</span>;
  }
  if (field === "noindex") return <span>{value ? "Oui (masquée de Google)" : "Non (indexée)"}</span>;
  const text = String(value ?? "").trim();
  return text ? <span className="seo-text" dir="auto"><WithVariables text={text} /></span> : <span className="ops-muted">Valeur par défaut</span>;
}
