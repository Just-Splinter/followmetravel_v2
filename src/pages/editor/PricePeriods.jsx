// Rubrique « Périodes tarifaires » de l'éditeur de voyage (décision du gérant du
// 05/12/2026, docs/tarifs-par-depart.md § 8). Une période (Noël, été…) porte un nom,
// des dates, les formules proposées et une grille de prix par hôtel ; elle remplit
// les départs qui commencent entre ses deux dates (services/pricePeriods.js).
import { useState } from "react";
import { normalizeDDMM } from "../../services/opsFields";
import { customPricesCount } from "../../services/departureRates";
import { departuresInPeriod, isFormuleClosed, newPeriod, overlappingPeriods, periodHasDates, toggleFormule } from "../../services/pricePeriods";
import { parseDDMM } from "../../marketing/dates";
import { DeparturePriceGrid } from "./DeparturePrices";

const newId = () => `per-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Champ JJ/MM : saisie libre, remise en forme en quittant le champ (« 2/1 » → « 02/01 »). */
function DayField({ label, value, onChange }) {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? String(value ?? "");
  const bad = shown.trim() !== "" && !parseDDMM(shown);
  const commit = () => {
    if (draft === null) return;
    onChange(normalizeDDMM(draft) || draft.trim());
    setDraft(null);
  };
  return (
    <label className="ed-per-day">
      <span>{label}</span>
      <input
        className={`ed-input${bad ? " is-invalid" : ""}`}
        inputMode="numeric"
        maxLength={5}
        placeholder="JJ/MM"
        aria-invalid={bad || undefined}
        value={shown}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </label>
  );
}

function PeriodCard({ period, categories, departures, tripNights, onChange, onRemove }) {
  const deps = departuresInPeriod(departures, period);
  const set = (fields) => onChange({ ...period, ...fields });
  const open = categories.filter((c) => !isFormuleClosed(period, c.label));
  return (
    <article className="ed-per-card">
      <div className="ed-per-head">
        <label className="ed-per-name">
          <span>Nom affiché</span>
          <input className="ed-input" placeholder="Noël, Été, Vacances de janvier…" value={period.name ?? ""} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <DayField label="Du" value={period.from} onChange={(from) => set({ from })} />
        <DayField label="Au" value={period.to} onChange={(to) => set({ to })} />
        <button type="button" className="res-btn ghost small" onClick={onRemove}>Supprimer</button>
      </div>

      <p className="ed-per-deps">
        {!periodHasDates(period)
          ? "Indiquez les deux dates (JJ/MM) : la période s'applique aux départs qui commencent entre elles."
          : deps.length
            ? <>S'applique à <b>{deps.length} départ{deps.length > 1 ? "s" : ""}</b> : {deps.map((d) => `${d.from} → ${d.to}`).join(", ")}{deps.some((d) => d.periodOwn) ? " (les départs aux prix modifiés à la main gardent leurs prix)" : ""}</>
            : "Aucun départ ne commence dans cette période pour l'instant : ceux que vous ajouterez la prendront automatiquement."}
      </p>

      {categories.length > 0 && (
        <fieldset className="ed-per-formules">
          <legend>Formules proposées pendant la période</legend>
          {categories.map((c) => (
            <label key={c.id ?? c.label}>
              <input type="checkbox" checked={!isFormuleClosed(period, c.label)} onChange={(e) => set({ closedFormules: toggleFormule(period, c.label, e.target.checked) })} />
              {c.label || "Formule sans nom"}
            </label>
          ))}
          {!open.length && <small className="ed-per-warn">Aucune formule proposée : ces départs ne pourront pas être réservés.</small>}
        </fieldset>
      )}

      {open.map((c) => {
        const n = customPricesCount(period, c.label);
        return (
          <details key={c.id ?? c.label} className="ed-per-prices">
            <summary>
              Prix · {c.label || "Formule"} <small>{n ? `${n} prix modifié${n > 1 ? "s" : ""}` : "prix par défaut"}</small>
            </summary>
            <p className="ed-ops-hint">Prix par personne pendant la période, repris des prix par défaut : modifiez seulement ce qui change (en or : prix de la période).</p>
            <DeparturePriceGrid d={period} cat={c} tripNights={tripNights} onRates={(hotelSupplements) => set({ hotelSupplements })} />
          </details>
        );
      })}
    </article>
  );
}

/**
 * Liste des périodes du voyage. `onChange(periods)` : l'éditeur réapplique alors
 * les périodes aux départs (applyPeriods, dans la fonction de mise à jour).
 */
export default function PricePeriods({ periods = [], categories = [], departures = [], tripNights = 0, onChange }) {
  const list = Array.isArray(periods) ? periods : [];
  const overlaps = overlappingPeriods(list);
  const setAt = (i, p) => onChange(list.map((x, k) => (k === i ? p : x)));
  const removeAt = (i) => {
    const p = list[i];
    const n = departuresInPeriod(departures, p).length;
    if (n && !window.confirm(`Supprimer la période « ${p.name || "sans nom"} » ? ${n} départ${n > 1 ? "s reviennent" : " revient"} aux prix par défaut.`)) return;
    onChange(list.filter((_, k) => k !== i));
  };
  return (
    <div className="ed-per">
      <div className="ed-gallery-hint">
        Une période (Noël, été…) donne son nom, ses formules et ses prix à tous les départs qui commencent entre ses deux dates, y compris ceux ajoutés plus tard.
        Un départ dont vous modifiez les prix à la main (Hôtels &amp; Formules › Par date de départ) garde ses prix.
      </div>
      {overlaps.map(([a, b]) => (
        <p key={`${a.id}-${b.id}`} className="ed-per-warn">
          « {a.name || "Sans nom"} » et « {b.name || "Sans nom"} » se chevauchent : sur les départs communs, « {a.name || "Sans nom"} » (la première de la liste) s'applique.
        </p>
      ))}
      {list.map((p, i) => (
        <PeriodCard key={p.id ?? i} period={p} categories={categories} departures={departures} tripNights={tripNights} onChange={(next) => setAt(i, next)} onRemove={() => removeAt(i)} />
      ))}
      <button type="button" className="res-btn small" onClick={() => onChange([...list, newPeriod(newId())])}>+ Ajouter une période</button>
    </div>
  );
}
