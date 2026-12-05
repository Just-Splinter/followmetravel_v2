// Prix des hôtels par date de départ, saisis en prix réels (Hôtels & Formules › « Par date de
// départ », et onglet « Tarifs hôtels » du panneau d'un départ). Les prix par défaut de la grille
// sont repris pour chaque départ (« clone ») ; on ne modifie que ce qui change. Enregistré en
// écart dans `hotelSupplements` (docs/tarifs-par-depart.md) : calcul de l'API inchangé.
import { useState } from "react";
import { toast } from "react-toastify";
import { parseDDMM } from "../../marketing/dates";
import { copyCategoryPrices, customPricesCount, groupDeparturePrice, nextOccurrence, priceGroups, resetCategoryPrices, setGroupDeparturePrice } from "../../services/departureRates";
import { parsePriceCell, roomTypesFor } from "../../services/roomTypes";
import { isFormuleClosed } from "../../services/pricePeriods";

/**
 * Prix saisis à la main sur un départ : s'il appartient à une période tarifaire, ce sont
 * désormais ses prix propres (la période ne les écrase plus, services/pricePeriods.js).
 */
const withOwnRates = (x, hotelSupplements) => ({ ...x, hotelSupplements, ...(x.periodId ? { periodOwn: true } : {}) });

/** « 5 déc. → 12 déc. » (prochaine occurrence du départ), sinon « 05/12 → 12/12 ». */
function shortPeriod(d) {
  const a = nextOccurrence(d.from);
  const to = parseDDMM(d.to);
  if (!a || !to) return `${d.from} → ${d.to}`;
  let b = new Date(a.getFullYear(), to.month - 1, to.day);
  if (b < a) b = new Date(a.getFullYear() + 1, to.month - 1, to.day);
  const f = (x) => x.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  return `${f(a)} → ${f(b)}`;
}

/** Case de prix : saisie libre, enregistrée en quittant la case (ou Entrée) ; vide = prix par défaut. */
function PriceCell({ value, base, custom, label, onCommit }) {
  const [draft, setDraft] = useState(null);
  const commit = () => {
    if (draft === null) return;
    onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <input
      className={`ed-input${custom ? " is-custom" : ""}`}
      type="number"
      step="50"
      min="0"
      inputMode="numeric"
      aria-label={label}
      placeholder={String(base)}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setDraft(null); }}
    />
  );
}

/**
 * Prix par personne de chaque hôtel d'une formule pour un départ, pré-remplis avec les prix par
 * défaut de la grille (« clone ») : on ne modifie que ce qui change. En or : prix propres au
 * départ. Enregistré en écart dans `hotelSupplements` (calcul de l'API inchangé).
 */
export function DeparturePriceGrid({ d, cat, onRates, tripNights = 0 }) {
  const types = roomTypesFor(cat).filter((rt) => (cat.hotels || []).some((h) => parsePriceCell(h?.cols?.[rt.colIdx]) > 0));
  if (!types.length) return <p className="ed-ops-hint">Saisissez d'abord les prix par défaut des hôtels de cette formule.</p>;
  const fmt = (n) => Number(n).toLocaleString("fr-FR");
  return (
    <div className="ed-rates-scroll">
      <table className="ed-rates-table">
        <thead>
          <tr>
            <th scope="col">Hôtel</th>
            {types.map((rt) => <th key={rt.key} scope="col">{rt.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {/* Circuit : une seule ligne, au prix de la formule (les étapes ne s'additionnent pas). */}
          {priceGroups(cat, tripNights).map((g) => (
            <tr key={g.key}>
              <th scope="row">{g.name}</th>
              {types.map((rt) => {
                const { base, delta, price } = groupDeparturePrice(d, cat.label, g.stages, rt.label, rt.colIdx);
                if (!(base > 0)) return <td key={rt.key} className="is-off">—</td>;
                return (
                  <td key={rt.key}>
                    <PriceCell
                      value={price}
                      base={base}
                      custom={!!delta}
                      label={`Prix ${g.name} — ${rt.label} pour ce départ (DH / pers.)`}
                      onCommit={(v) => onRates(setGroupDeparturePrice(d, cat.label, g.stages, rt.label, rt.colIdx, v))}
                    />
                    <small className={delta ? "is-set" : ""}>
                      {delta ? `${delta > 0 ? "+" : "−"}${fmt(Math.abs(delta))} vs défaut (${fmt(base)})` : "prix par défaut"}
                    </small>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Onglet « Par date de départ » d'une formule : un départ à la fois, prix clonés du défaut. */
export function FormuleDatesPrices({ category, departures, onChange, focusDepId = null, tripNights = 0 }) {
  const list = (departures || []).map((d, i) => ({ d, i })).filter(({ d }) => d.from && d.to);
  const [selIdx, setSelIdx] = useState(null);
  const [targets, setTargets] = useState([]);
  const current = list.find(({ i }) => i === selIdx) ?? list.find(({ d }) => focusDepId && String(d.id) === String(focusDepId)) ?? list[0];
  if (!list.length) return <p className="ed-ops-hint">Ajoutez d'abord des dates dans « Dates de départ ».</p>;
  const d = current.d;
  const count = customPricesCount(d, category.label);
  const setRates = (hotelSupplements) => onChange(departures.map((x, i) => (i === current.i ? withOwnRates(x, hotelSupplements) : x)));
  // Départ d'une période aux prix modifiés à la main : retour aux prix de la période.
  const backToPeriod = () => onChange(departures.map((x, i) => (i === current.i ? { ...x, periodOwn: false } : x)));
  const short = shortPeriod;
  const sources = list.filter(({ i, d: x }) => i !== current.i && customPricesCount(x, category.label) > 0);
  const copyFrom = (idx) => {
    const src = departures[Number(idx)];
    if (!src) return;
    if (count && !window.confirm(`Remplacer les prix de ce départ par ceux du ${short(src)} ?`)) return;
    setRates(copyCategoryPrices(src, d, category.label));
    toast.success(`Prix repris du départ ${short(src)}.`);
  };
  const reset = () => {
    if (!window.confirm("Revenir aux prix par défaut pour ce départ ?")) return;
    setRates(resetCategoryPrices(d, category.label));
  };
  const depSupp = Number(d.supplement) || 0;
  const others = list.filter(({ i }) => i !== current.i);
  const applyTo = () => {
    if (!targets.length) return;
    onChange(departures.map((x, i) => (targets.includes(i) ? withOwnRates(x, copyCategoryPrices(d, x, category.label)) : x)));
    toast.success(`Prix de « ${category.label || "cette formule"} » appliqués à ${targets.length} autre${targets.length > 1 ? "s" : ""} départ${targets.length > 1 ? "s" : ""}.`);
    setTargets([]);
  };
  return (
    <div className="ed-fdp">
      <div className="ed-fdp-deps" role="tablist" aria-label="Départ">
        {list.map(({ d: x, i }) => {
          const n = customPricesCount(x, category.label);
          return (
            <button key={x.id ?? i} type="button" role="tab" aria-selected={i === current.i} className={i === current.i ? "is-on" : ""} onClick={() => setSelIdx(i)}>
              {short(x)}
              {n > 0 && <span className="ed-fdp-dot" title={`${n} prix propre${n > 1 ? "s" : ""} à ce départ`} />}
            </button>
          );
        })}
      </div>
      <div className="ed-fdp-bar">
        <span className="ed-fdp-state">
          {count ? <><b>{count} prix propre{count > 1 ? "s" : ""}</b> à ce départ</> : "Prix par défaut (aucun changement)"}
          {String(d.label ?? "").trim() ? ` · ${d.label}` : ""}
        </span>
        {sources.length > 0 && (
          <select className="ed-input" value="" aria-label="Copier les prix d'un autre départ" onChange={(e) => copyFrom(e.target.value)}>
            <option value="">Copier les prix du départ…</option>
            {sources.map(({ d: x, i }) => <option key={x.id ?? i} value={i}>{short(x)}{String(x.label ?? "").trim() ? ` · ${x.label}` : ""}</option>)}
          </select>
        )}
        {d.periodId && d.periodOwn && (
          <button type="button" className="res-btn ghost small" onClick={backToPeriod}>Reprendre les prix de la période{String(d.label ?? "").trim() ? ` « ${d.label} »` : ""}</button>
        )}
        <button type="button" className="res-btn ghost small" disabled={!count} onClick={reset}>Revenir aux prix par défaut</button>
      </div>
      {d.periodId && (
        <p className="ed-ops-hint">
          {d.periodOwn
            ? "Ce départ fait partie d'une période tarifaire, mais ses prix ont été modifiés à la main : la période ne les change plus."
            : "Prix donnés par la période tarifaire de ce départ (rubrique Périodes tarifaires). Les modifier ici les rend propres à ce départ."}
        </p>
      )}
      {isFormuleClosed(d, category.label) && (
        <p className="ed-per-warn">Formule non proposée pour ce départ (période tarifaire) : elle n'apparaît pas à la réservation.</p>
      )}
      <p className="ed-ops-hint">
        Prix par personne pour ce départ, repris des prix par défaut : modifiez seulement ce qui change (en or : prix propres à ce départ).
        {depSupp ? ` Le supplément du départ (${depSupp > 0 ? "+" : ""}${Number(depSupp).toLocaleString("fr-FR")} DH / pers., rubrique Dates de départ) s'ajoute en plus.` : ""}
      </p>
      <DeparturePriceGrid d={d} cat={category} onRates={setRates} tripNights={tripNights} />
      {others.length > 0 && (
        <details className="ed-fdp-apply">
          <summary>Appliquer ces prix à d'autres départs…</summary>
          <div className="ed-fdp-targets">
            {others.map(({ d: x, i }) => (
              <label key={x.id ?? i}>
                <input type="checkbox" checked={targets.includes(i)} onChange={(e) => setTargets((t) => (e.target.checked ? [...t, i] : t.filter((k) => k !== i)))} />
                {short(x)}{String(x.label ?? "").trim() ? ` · ${x.label}` : ""}
              </label>
            ))}
          </div>
          <button type="button" className="res-btn small" disabled={!targets.length} onClick={applyTo}>
            Appliquer à {targets.length || ""} départ{targets.length > 1 ? "s" : ""}
          </button>
        </details>
      )}
    </div>
  );
}
