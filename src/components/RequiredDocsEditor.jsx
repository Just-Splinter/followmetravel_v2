// Pièces exigées par voyageur (docs/parcours-reservation.md §5) : liste
// choisie parmi passeport, CIN, passeport ou CIN, photo, vaccin, autre (libellé).
// Valeur : ["passport", "photo", { kind: "other", label: "…" }, { kind: "other", label: "…" }] ;
// jusqu'à 5 pièces « autre », chacune avec son libellé (l'API ignore un libellé vide ou en double).
import { MAX_OTHER_DOCUMENTS, normalizeRequiredDocs } from "../services/bookingLogic";

const DOC_LABELS = {
  passport: "Passeport",
  cin: "CIN",
  passport_or_cin: "Passeport ou CIN",
  photo: "Photo d'identité",
  vaccine: "Certificat de vaccination",
};

/** Liste normalisée → valeur enregistrée (chaînes, « autre » en objet). */
const toValue = (docs) => docs.map((d) => (d.kind === "other" ? { kind: "other", label: d.label } : d.kind));

export default function RequiredDocsEditor({ value, onChange, idPrefix = "rd", inputClass = "cms-input" }) {
  const docs = normalizeRequiredDocs(value);
  const has = (k) => docs.some((d) => d.kind === k);
  const toggle = (k, on) => {
    // Passeport, CIN et « l'un ou l'autre » s'excluent : une seule règle d'identité.
    const identity = ["passport", "cin", "passport_or_cin"];
    const kept = docs.filter((d) => d.kind !== k && !(on && identity.includes(k) && identity.includes(d.kind)));
    onChange(toValue(on ? [...kept, { kind: k, label: "" }] : kept));
  };
  const others = docs.filter((d) => d.kind === "other");
  const setOther = (i, label) => {
    let n = -1;
    onChange(toValue(docs.map((d) => (d.kind === "other" && ++n === i ? { ...d, label } : d))));
  };
  const removeOther = (i) => {
    let n = -1;
    onChange(toValue(docs.filter((d) => !(d.kind === "other" && ++n === i))));
  };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div role="group" aria-label="Pièces exigées" style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px" }}>
        {Object.entries(DOC_LABELS).map(([k, label]) => (
          <label key={k} htmlFor={`${idPrefix}-${k}`} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13.5 }}>
            <input id={`${idPrefix}-${k}`} type="checkbox" checked={has(k)} onChange={(e) => toggle(k, e.target.checked)} />
            {label}
          </label>
        ))}
      </div>
      {others.map((d, i) => (
        <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input className={inputClass} aria-label={`Autre pièce ${i + 1}`} value={d.label} placeholder="Ex. Attestation de travail" onChange={(e) => setOther(i, e.target.value)} />
          <button type="button" className="em-btn-secondary cms-btn-sm" onClick={() => removeOther(i)}>Retirer</button>
        </div>
      ))}
      {others.length < MAX_OTHER_DOCUMENTS && (
        <button type="button" className="em-btn-secondary cms-btn-sm" style={{ justifySelf: "start" }} disabled={others.some((d) => !d.label.trim())} title={others.some((d) => !d.label.trim()) ? "Nommez d'abord la pièce ajoutée" : undefined} onClick={() => onChange([...toValue(docs), { kind: "other", label: "" }])}>
          Ajouter une autre pièce
        </button>
      )}
    </div>
  );
}
