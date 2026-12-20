// « Tarifs par période » (Hôtels & Formules) — décision du gérant du 08/12/2026,
// docs/rapports/tarifs-par-periode.html. On crée les périodes ; dans chacune on règle les
// packages proposés, les hôtels cochés et leurs prix. Un départ prend tout de sa période
// (la plus courte qui le contient) ; sans période, il n'est pas réservable.
import { useState } from "react";
import { normalizeDDMM } from "../../services/opsFields";
import { parseDDMM } from "../../marketing/dates";
import { formuleMode } from "../../services/formules";
import { useAgency } from "../../services/useAgency";
import { parsePriceCell } from "../../services/roomTypes";
import {
  childColumns, childPriceAlerts, departuresWithoutTariff, duplicatePeriod, legacyDepartures, periodsFromLegacy, firstPeriod, formuleIn, hotelIn, hotelPrice, isPerPersonTrip,
  inTariffPeriod, periodDepartures, priceColumns, setFormuleOpen, setHotelOpen, setHotelPrice, tariffPeriodFor,
} from "../../services/tariffPeriods";

const newId = () => `per-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const depText = (d) => `${d.from} → ${d.to}`;

/** Champ texte enregistré en quittant la case (ou Entrée). */
function LazyInput({ value, onCommit, className = "ed-input", invalid, ...rest }) {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? String(value ?? "");
  const commit = () => {
    if (draft === null) return;
    onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <input
      {...rest}
      className={`${className}${invalid?.(shown) ? " is-invalid" : ""}`}
      value={shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setDraft(null); }}
    />
  );
}

const badDay = (v) => v.trim() !== "" && !parseDDMM(v);

/** Bloc d'un package dans la période : interrupteur « Proposé », hôtels cochés et prix. */
function FormuleBlock({ period, cat, tripNights, onChange }) {
  const f = formuleIn(period, cat);
  const types = priceColumns(cat);
  // Cases enfant vides ou à 0 : surlignées (alerte « prix enfant manquants » du panneau).
  const childIdx = new Set(childColumns(cat).map((t) => t.colIdx));
  const hotels = cat.hotels || [];
  const circuit = formuleMode(cat, tripNights) === "circuit" && hotels.length > 1;
  const price = (rows, colIdx, label) => (
    <LazyInput
      className="ed-input ed-tp-price"
      inputMode="numeric"
      aria-label={label}
      invalid={childIdx.has(colIdx) ? (v) => !(parsePriceCell(v) > 0) : undefined}
      placeholder="—"
      value={hotelPrice(period, cat, rows[0], colIdx)}
      onCommit={(v) => onChange(setHotelPrice(period, cat, rows, colIdx, v.replace(/[^\d.,\s]/g, "")))}
    />
  );
  return (
    <div className={`ed-tp-formule${f.open ? "" : " is-off"}`}>
      <div className="ed-tp-fhead">
        <b>{cat.label || "Package sans nom"}</b>
        <label className="ed-tp-switch">
          <input type="checkbox" checked={!!f.open} onChange={(e) => onChange(setFormuleOpen(period, cat, e.target.checked))} />
          <span>{f.open ? "Proposé" : "Non proposé"}</span>
        </label>
      </div>
      {!f.open ? (
        <p className="ed-tp-offnote">Pas vendu pendant cette période : il n'apparaît pas à la réservation pour ces départs.</p>
      ) : !hotels.length ? (
        <p className="ed-tp-offnote">Ajoutez d'abord ses hôtels dans la formule, au-dessus.</p>
      ) : !types.length ? (
        <p className="ed-tp-offnote">Ajoutez d'abord les colonnes de chambre (Double, Triple…) dans la formule, au-dessus.</p>
      ) : (
        <div className="ed-rates-scroll">
          <table className="ed-rates-table ed-tp-table">
            <thead>
              <tr>
                {!circuit && <th scope="col" className="ck"><span className="sr-only">Proposé</span></th>}
                <th scope="col">{circuit ? "Circuit" : "Hôtel"}</th>
                {types.map((t) => <th key={t.key} scope="col">{t.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {circuit ? (
                <tr>
                  <th scope="row">{hotels.map((h) => h.city || h.name).filter(Boolean).join(" → ") || "Circuit"}<small>Prix du circuit, toutes étapes comprises</small></th>
                  {types.map((t) => <td key={t.key}>{price(hotels, t.colIdx, `Prix du circuit — ${t.label}`)}</td>)}
                </tr>
              ) : (
                hotels.map((h) => {
                  const on = !!hotelIn(period, cat, h).open;
                  return (
                    <tr key={h.id ?? h.name} className={on ? "" : "is-off"}>
                      <td className="ck">
                        <input type="checkbox" checked={on} aria-label={`${h.name || "Hôtel"} proposé pendant la période`} onChange={(e) => onChange(setHotelOpen(period, cat, h, e.target.checked))} />
                      </td>
                      <th scope="row">{h.name || "Hôtel sans nom"}{!on && <small>non proposé</small>}</th>
                      {types.map((t) => <td key={t.key}>{on ? price([h], t.colIdx, `Prix ${h.name} — ${t.label}`) : <span className="ed-tp-dash">—</span>}</td>)}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * Panneau des périodes du voyage. `onPeriods(next)` enregistre les périodes ;
 * `onAddFormule(periodId)` crée un package proposé seulement dans cette période.
 */
export default function TariffPeriods({ pkg, tripNights = 0, onPeriods, onDepartures, onAddFormule }) {
  const periods = Array.isArray(pkg?.tariffPeriods) ? pkg.tariffPeriods : [];
  const [activeId, setActiveId] = useState(null);
  const active = periods.find((p) => p.id === activeId) || periods[0] || null;
  const cats = pkg?.hotelCategories || [];
  const perPerson = isPerPersonTrip(pkg);
  const without = departuresWithoutTariff(pkg);
  const kids = childPriceAlerts(pkg, tripNights);
  const agency = useAgency();
  const bedAge = Number(agency?.childBedFromAge) || 0;
  const kidsMissing = new Set(kids.items.map((i) => i.periodId));
  // Restes de l'ancien système sur les départs (supplément, libellé, prix) : ignorés au calcul.
  const legacy = legacyDepartures(pkg);
  const convertLegacy = () => {
    const out = periodsFromLegacy(pkg, newId);
    if (!out) return;
    onPeriods(out.periods);
    onDepartures?.(out.departures);
    setActiveId(out.created[0]?.id ?? null);
  };
  const setActive = (next) => onPeriods(periods.map((p) => (p.id === active.id ? next : p)));
  const add = (p) => {
    onPeriods([...periods, p]);
    setActiveId(p.id);
  };
  const remove = () => {
    const n = periodDepartures(pkg, active).length;
    if (!window.confirm(`Supprimer la période « ${active.name || "sans nom"} » ?${n ? ` ${n} départ${n > 1 ? "s" : ""} change${n > 1 ? "nt" : ""} de prix ou ne ser${n > 1 ? "ont" : "a"} plus réservable${n > 1 ? "s" : ""}.` : ""}`)) return;
    onPeriods(periods.filter((p) => p.id !== active.id));
    setActiveId(null);
  };

  return (
    <section className="ed-tp" aria-label="Tarifs par période">
      <div className="ed-tp-title">
        <h3>Tarifs par période</h3>
        <p className="ed-ops-hint">Chaque période dit quels packages et quels hôtels sont proposés, et à quel prix. Un départ prend tout de sa période ; si deux périodes le couvrent, la plus courte l'emporte (Noël dans « Toute l'année »).</p>
      </div>

      {without.length > 0 && (
        <p className="ed-tp-warn" role="status">
          ⚠ {without.length} départ{without.length > 1 ? "s" : ""} sans tarif, non réservable{without.length > 1 ? "s" : ""} : {without.map(depText).join(", ")}. Créez ou élargissez une période pour les vendre.
        </p>
      )}

      {kids.items.length > 0 && (
        <div className="ed-tp-warn ed-tp-kids" role="status">
          <b>⚠ Prix enfant manquants.</b> Sans eux, le site ne compte pas de prix enfant :{" "}
          {bedAge > 0 ? `moins de ${bedAge} ans gratuit, à partir de ${bedAge} ans au prix de la chambre` : "l'enfant paie le prix de la chambre"}, bébé au tarif de l'agence.
          <ul>
            {kids.items.map((i) => (
              <li key={`${i.periodId}-${i.formule}`}>
                <button type="button" className="res-link-btn" onClick={() => setActiveId(i.periodId)}>{i.period} › {i.formule}</button>
                {" : "}
                {i.kind === "noColumns"
                  ? <>aucune colonne enfant — ajoutez « -5 ans », « -12 ans », « bébé » dans le package (au-dessus).</>
                  : i.hotels.map((h) => `${h.hotel} (${h.columns.join(", ")})`).join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {kids.none && periods.length > 0 && !perPerson && (
        <p className="ed-tp-cover">Aucun prix enfant dans ce voyage : {bedAge > 0 ? `moins de ${bedAge} ans gratuit, à partir de ${bedAge} ans au prix de la chambre` : "l'enfant paie le prix de la chambre"}. Pour les tarifer, ajoutez des colonnes « -5 ans », « -12 ans », « bébé » dans les packages.</p>
      )}

      {legacy.length > 0 && (
        <div className="ed-tp-warn" role="status">
          ⚠ {legacy.length} départ{legacy.length > 1 ? "s portent" : " porte"} encore un supplément, un libellé ou des prix saisis sur le départ (ancien système), <b>ignorés</b> : {legacy.map((d) => `${d.from}${Number(d.supplement) ? ` (+${Number(d.supplement)} DH)` : ""}`).join(", ")}.
          {" "}<button type="button" className="res-btn small" onClick={convertLegacy}>Transformer en période</button>
        </div>
      )}

      {!periods.length ? (
        <div className="ed-tp-empty">
          <p><b>Aucune période</b> : les prix se saisissent par période (Toute l'année, Noël, Été…).</p>
          <div className="ed-tp-actions">
            <button type="button" className="res-btn small" onClick={() => add(firstPeriod(pkg, newId()))}>Créer « Toute l'année » avec les prix actuels</button>
            <button type="button" className="res-btn ghost small" onClick={() => add({ id: newId(), name: "", from: "", to: "", supplement: 0, formules: {} })}>Nouvelle période vide</button>
          </div>
        </div>
      ) : (
        <>
          <div className="ed-tp-tabs" role="tablist" aria-label="Périodes">
            {periods.map((p) => {
              const n = periodDepartures(pkg, p).length;
              return (
                <button key={p.id} type="button" role="tab" aria-selected={p === active} className={p === active ? "is-on" : ""} onClick={() => setActiveId(p.id)}>
                  {p.name || "Sans nom"}{kidsMissing.has(p.id) && <span className="ed-tp-kidsdot" title="Prix enfant manquants"> ⚠</span>}
                  <small>{p.from && p.to ? `${p.from} → ${p.to}` : "dates à choisir"} · {n} départ{n > 1 ? "s" : ""}</small>
                </button>
              );
            })}
            <button type="button" className="is-add" onClick={() => add({ id: newId(), name: "", from: "", to: "", supplement: 0, formules: {} })}>+ Nouvelle période</button>
          </div>

          {active && (
            <div className="ed-tp-panel" role="tabpanel">
              <div className="ed-tp-phead">
                <label className="ed-tp-field wide">
                  <span>Nom affiché</span>
                  <input className="ed-input" placeholder="Toute l'année, Noël, Été…" value={active.name ?? ""} onChange={(e) => setActive({ ...active, name: e.target.value })} />
                </label>
                <label className="ed-tp-field">
                  <span>Du</span>
                  <LazyInput inputMode="numeric" maxLength={5} placeholder="JJ/MM" value={active.from} invalid={badDay} onCommit={(v) => setActive({ ...active, from: normalizeDDMM(v) || v })} />
                </label>
                <label className="ed-tp-field">
                  <span>Au</span>
                  <LazyInput inputMode="numeric" maxLength={5} placeholder="JJ/MM" value={active.to} invalid={badDay} onCommit={(v) => setActive({ ...active, to: normalizeDDMM(v) || v })} />
                </label>
                {perPerson ? (
                  <label className="ed-tp-field">
                    <span>Prix par personne (DH)</span>
                    <LazyInput inputMode="numeric" placeholder="0" value={active.pricePerPerson ?? ""} onCommit={(v) => setActive({ ...active, pricePerPerson: v === "" ? undefined : Number(v.replace(/[^\d.]/g, "")) })} />
                  </label>
                ) : (
                  <label className="ed-tp-field">
                    <span>Supplément / pers. (vol…)</span>
                    <LazyInput inputMode="numeric" placeholder="0" value={active.supplement || ""} onCommit={(v) => setActive({ ...active, supplement: v === "" ? 0 : Number(v.replace(/[^\d.-]/g, "")) || 0 })} />
                  </label>
                )}
                <div className="ed-tp-actions">
                  <button type="button" className="res-btn ghost small" onClick={() => add(duplicatePeriod(active, newId()))}>Dupliquer…</button>
                  <button type="button" className="res-btn ghost small" onClick={remove}>Supprimer</button>
                </div>
              </div>

              <Coverage pkg={pkg} period={active} />

              {cats.map((c) => (
                <FormuleBlock key={c.id ?? c.label} period={active} cat={c} tripNights={tripNights} onChange={setActive} />
              ))}
              <button type="button" className="res-btn ghost small ed-tp-addformule" onClick={() => onAddFormule?.(active.id)}>+ Nouveau package pour cette période</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Départs couverts par la période, et ceux qu'une période plus courte lui prend. */
function Coverage({ pkg, period }) {
  if (!parseDDMM(period.from) || !parseDDMM(period.to)) {
    return <p className="ed-tp-cover">Indiquez les deux dates (JJ/MM) : la période s'applique aux départs qui commencent entre elles.</p>;
  }
  const mine = periodDepartures(pkg, period);
  // Départs dans ses dates mais pris par une période plus courte (Noël dans « Toute l'année »).
  const taken = (pkg.departureDates || []).filter((d) => inTariffPeriod(d.from, period) && tariffPeriodFor(pkg, d.from) !== period);
  return (
    <p className="ed-tp-cover">
      {mine.length ? <>S'applique à <b>{mine.length} départ{mine.length > 1 ? "s" : ""}</b> : {mine.map(depText).join(", ")}</> : "Aucun départ dans cette période pour l'instant : ceux que vous ajouterez la prendront automatiquement."}
      {taken.length > 0 && <span className="ed-tp-muted"> · {taken.length} autre{taken.length > 1 ? "s" : ""} pris par une période plus courte ({[...new Set(taken.map((d) => tariffPeriodFor(pkg, d.from)?.name || "sans nom"))].join(", ")})</span>}
    </p>
  );
}

