import { useEffect, useMemo, useRef, useState } from "react";
import BrochureField from "../../components/BrochureField";
import { brochureDraft, brochureFileError } from "../../services/brochure";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, Languages, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import { OMRA_CITIES, OMRA_LANGS, OMRA_MEALS, OMRA_ROOMS, omraId } from "../../services/omra";
import { translateOmra } from "../../services/omraImport";
import TranslationTag from "../../components/TranslationTag";
import { omraTranslation, omraTranslationStamp } from "../../services/translationStatus";
import RequiredDocsEditor from "../../components/RequiredDocsEditor";
import {
  chainStays,
  departureNights,
  emptyDeparture,
  emptyFlight,
  emptyFormula,
  linesToList,
  move,
  omraWarnings,
  removeTier,
  updateStay,
  validateOmra,
} from "./omraForm";

const TABS = [
  { key: "general", label: "Général" },
  { key: "departures", label: "Départs" },
  { key: "flights", label: "Vols" },
  { key: "formulas", label: "Formules" },
  { key: "texts", label: "Textes" },
];
const LANG_LABEL = { ar: "AR", fr: "FR", en: "EN" };
const LANG_NAME = { ar: "arabe", fr: "français", en: "anglais" };
const rtl = (lang) => (lang === "ar" ? { dir: "rtl", lang: "ar" } : {});

/* ─── Petits champs ─────────────────────────────────────────────────────── */
function Field({ label, hint, full, children }) {
  return (
    <label className={`oa-field ${full ? "full" : ""}`}>
      <span>{label}</span>
      {children}
      {hint && <small className="oa-hint">{hint}</small>}
    </label>
  );
}

function LangSwitch({ value, onChange, filled }) {
  return (
    <div className="ops-seg" role="group" aria-label="Langue du texte">
      {OMRA_LANGS.map((l) => (
        <button key={l} type="button" aria-pressed={value === l} onClick={() => onChange(l)} title={`Texte en ${LANG_NAME[l]}`}>
          {LANG_LABEL[l]}
          {filled && !filled[l] && <span className="oa-dot-empty" aria-label="vide" />}
        </button>
      ))}
    </div>
  );
}

/** Liste « une ligne par élément » : garde le texte brut pendant la frappe. */
function LinesField({ value, onChange, lang, placeholder }) {
  const [text, setText] = useState(() => (value || []).join("\n"));
  return (
    <textarea
      className="oa-input"
      rows={8}
      {...rtl(lang)}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        onChange(linesToList(e.target.value));
      }}
    />
  );
}

function IconBtn({ label, onClick, disabled, danger, children }) {
  return (
    <button type="button" className={`ops-icon-btn ${danger ? "oa-danger" : ""}`} onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      {children}
    </button>
  );
}

function Messages({ errors, warnings }) {
  if (!errors?.length && !warnings?.length) return null;
  return (
    <>
      {errors?.length > 0 && (
        <div className="ops-alert danger" role="alert">
          <ul className="oa-msgs">{errors.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
      {warnings?.length > 0 && (
        <div className="ops-alert warn">
          <ul className="oa-msgs">{warnings.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
    </>
  );
}

/* ─── Onglets ───────────────────────────────────────────────────────────── */
function GeneralTab({ form, set, setText, lang, setLang }) {
  const t = form.text[lang];
  const filled = Object.fromEntries(OMRA_LANGS.map((l) => [l, !!form.text[l]?.title]));
  const numOrEmpty = (v) => (v ? v : "");
  return (
    <>
      <section className="oa-block">
        <div className="oa-block-head">
          <h3>Titre et sous-titre</h3>
          <LangSwitch value={lang} onChange={setLang} filled={filled} />
        </div>
        <div className="oa-grid">
          <Field label={`Titre (${LANG_NAME[lang]})`} full>
            <input className="oa-input" {...rtl(lang)} value={t.title} onChange={(e) => setText(lang, { title: e.target.value })} placeholder={lang === "ar" ? "عمرة نونبر 1448" : "Omra novembre 1448"} />
          </Field>
          <Field label={`Sous-titre (${LANG_NAME[lang]})`} full>
            <input className="oa-input" {...rtl(lang)} value={t.subtitle} onChange={(e) => setText(lang, { subtitle: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="oa-block">
        <h3>Programme</h3>
        <div className="oa-grid">
          <Field label="Année hégirienne">
            <input className="oa-input" value={form.hijriYear} onChange={(e) => set({ hijriYear: e.target.value })} placeholder="1448" />
          </Field>
          <Field label="Année">
            <input className="oa-input" type="number" value={numOrEmpty(form.year)} onChange={(e) => set({ year: Number(e.target.value) || "" })} />
          </Field>
          <Field label="Statut">
            <select className="oa-input" value={form.status === "draft" ? "draft" : "published"} onChange={(e) => set({ status: e.target.value })}>
              <option value="draft">Brouillon (non visible)</option>
              <option value="published">Publié</option>
            </select>
          </Field>
          <Field label="Ordre d'affichage" hint="Plus petit = affiché en premier">
            <input className="oa-input" type="number" min={0} value={form.order || 0} onChange={(e) => set({ order: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Durée" hint="Ex. 15 jours / 14 nuits">
            <input className="oa-input" value={form.duration} onChange={(e) => set({ duration: e.target.value })} />
          </Field>
          <Field label="Prix enfant (DH)" hint="Vide : pas de tarif enfant">
            <input className="oa-input" type="number" min={0} value={numOrEmpty(form.childPrice)} onChange={(e) => set({ childPrice: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="oa-block">
        <h3>Réservation en ligne <span className="oa-hint">sinon les réglages de l'agence</span></h3>
        <div className="oa-grid">
          <Field label="Solde dû (jours avant le départ)" hint="Vide : réglage de l'agence (15 jours par défaut)">
            <input className="oa-input" type="number" min={0} value={form.balanceDaysBeforeDeparture ?? ""} onChange={(e) => set({ balanceDaysBeforeDeparture: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
          <Field label="Pièces exigées par pèlerin" full hint="Par défaut pour l'Omra : passeport, photo d'identité, certificat de vaccination (méningite)">
            {Array.isArray(form.requiredDocuments) ? (
              <>
                <RequiredDocsEditor idPrefix="oa-docs" inputClass="oa-input" value={form.requiredDocuments} onChange={(v) => set({ requiredDocuments: v })} />
                <button type="button" className="res-btn ghost small" onClick={() => set({ requiredDocuments: undefined })}>Revenir aux pièces par défaut</button>
              </>
            ) : (
              <button type="button" className="res-btn ghost small" onClick={() => set({ requiredDocuments: ["passport", "photo", "vaccine"] })}>Définir les pièces de ce programme</button>
            )}
          </Field>
        </div>
      </section>

      <section className="oa-block">
        <h3>Transport</h3>
        <div className="oa-grid">
          <Field label="Compagnie aérienne">
            <input className="oa-input" value={form.airline} onChange={(e) => set({ airline: e.target.value })} placeholder="Royal Air Maroc" />
          </Field>
          <Field label="Ville de départ">
            <input className="oa-input" value={form.departureCity} onChange={(e) => set({ departureCity: e.target.value })} placeholder="Casablanca" />
          </Field>
          <Field label="Aéroport d'arrivée">
            <input className="oa-input" value={form.arrivalAirport} onChange={(e) => set({ arrivalAirport: e.target.value })} placeholder="Jeddah" />
          </Field>
          <Field label="Aéroport de retour">
            <input className="oa-input" value={form.returnAirport} onChange={(e) => set({ returnAirport: e.target.value })} placeholder="Madinah" />
          </Field>
          <Field label="Remarque complémentaire" full hint="Affichée sous les prix (ex. conditions, acompte)">
            <textarea className="oa-input" rows={2} value={form.extraNote} onChange={(e) => set({ extraNote: e.target.value })} />
          </Field>
        </div>
      </section>
    </>
  );
}

function DeparturesTab({ form, set, errors, warnings }) {
  const deps = form.departures;
  const setDeps = (next) => set({ departures: next });
  const patchDep = (i, patch) => setDeps(deps.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const patchStay = (i, k, patch) => patchDep(i, { stays: deps[i].stays.map((s, j) => (j === k ? updateStay(s, patch) : s)) });

  return (
    <>
      <Messages errors={errors} warnings={warnings} />
      {deps.length === 0 && <p className="oa-empty">Aucun départ. Ajoutez-en un avec ses dates.</p>}
      {deps.map((d, i) => {
        const n = departureNights(d);
        return (
          <section key={d.id} className="oa-block">
            <div className="oa-block-head">
              <h3>Départ {i + 1}{d.label ? ` · ${d.label}` : ""}</h3>
              <div className="oa-row-actions">
                <IconBtn label="Monter" onClick={() => setDeps(move(deps, i, -1))} disabled={i === 0}><ArrowUp size={14} /></IconBtn>
                <IconBtn label="Descendre" onClick={() => setDeps(move(deps, i, 1))} disabled={i === deps.length - 1}><ArrowDown size={14} /></IconBtn>
                <IconBtn label="Dupliquer le départ" onClick={() => setDeps([...deps.slice(0, i + 1), { ...d, id: omraId("d"), stays: d.stays.map((s) => ({ ...s })) }, ...deps.slice(i + 1)])}><Copy size={14} /></IconBtn>
                <IconBtn label="Retirer le départ" danger onClick={() => setDeps(deps.filter((_, j) => j !== i))}><Trash2 size={14} /></IconBtn>
              </div>
            </div>
            <div className="oa-grid">
              <Field label="Date de départ">
                <input className="oa-input" type="date" value={d.from} aria-invalid={!d.from && errors?.length ? true : undefined} onChange={(e) => patchDep(i, { from: e.target.value })} />
              </Field>
              <Field label="Date de retour">
                <input className="oa-input" type="date" value={d.to} min={d.from || undefined} onChange={(e) => patchDep(i, { to: e.target.value })} />
              </Field>
              <Field label="Libellé (facultatif)" hint="Ex. Ramadan, vacances scolaires">
                <input className="oa-input" value={d.label} onChange={(e) => patchDep(i, { label: e.target.value })} />
              </Field>
            </div>
            {/* Comme une date de départ de l'éditeur de voyage : places vendables, départ garanti, ventes fermées. */}
            <div className="oa-dep-sales">
              <Field label="Places" hint="Pèlerins vendables · vide = illimité">
                <input
                  className="oa-input oa-num"
                  type="number"
                  min={0}
                  value={d.capacity ?? ""}
                  placeholder="illimité"
                  onChange={(e) => patchDep(i, { capacity: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value) || 0) || undefined })}
                />
              </Field>
              <label className="oa-switch-cell">
                <input type="checkbox" className="oa-switch" checked={!!d.guaranteed} onChange={(e) => patchDep(i, { guaranteed: e.target.checked || undefined })} />
                <span>Départ garanti</span>
              </label>
              <label className="oa-switch-cell">
                <input type="checkbox" className="oa-switch" checked={!!d.closed} onChange={(e) => patchDep(i, { closed: e.target.checked || undefined })} />
                <span>Ventes fermées</span>
              </label>
            </div>

            <div className="oa-sub-head">
              <b>Séjours, dans l'ordre</b>
              <span className="oa-hint">
                {n.trip ? `${n.trip} nuits de voyage · ` : ""}{n.stays} nuits de séjour
              </span>
              <span className="ops-spacer" />
              <button type="button" className="res-btn ghost small" disabled={!d.from || !d.stays.some((s) => s.nights)} onClick={() => setDeps(deps.map((x, j) => (j === i ? chainStays(x) : x)))} title="Calcule les dates de chaque séjour à partir de la date de départ et des nuits">
                Enchaîner les dates
              </button>
            </div>
            <div className="ops-scroll">
              <table className="oa-table">
                <thead>
                  <tr><th>#</th><th>Ville</th><th>Du</th><th>Au</th><th className="num">Nuits</th><th /></tr>
                </thead>
                <tbody>
                  {d.stays.map((s, k) => (
                    <tr key={k}>
                      <td className="oa-muted">{k + 1}</td>
                      <td>
                        <select className="oa-input" value={s.city} onChange={(e) => patchStay(i, k, { city: e.target.value })}>
                          {Object.entries(OMRA_CITIES).map(([key, c]) => <option key={key} value={key}>{c.fr} · {c.ar}</option>)}
                        </select>
                      </td>
                      <td><input className="oa-input" type="date" value={s.from} onChange={(e) => patchStay(i, k, { from: e.target.value })} /></td>
                      <td><input className="oa-input" type="date" value={s.to} min={s.from || undefined} onChange={(e) => patchStay(i, k, { to: e.target.value })} /></td>
                      <td className="num">
                        <input className="oa-input oa-num" type="number" min={0} value={s.nights || ""} readOnly={!!(s.from && s.to)} title={s.from && s.to ? "Calculé à partir des dates" : undefined} onChange={(e) => patchStay(i, k, { nights: Number(e.target.value) || 0 })} />
                      </td>
                      <td className="oa-row-actions">
                        <IconBtn label="Monter" onClick={() => patchDep(i, { stays: move(d.stays, k, -1) })} disabled={k === 0}><ArrowUp size={14} /></IconBtn>
                        <IconBtn label="Descendre" onClick={() => patchDep(i, { stays: move(d.stays, k, 1) })} disabled={k === d.stays.length - 1}><ArrowDown size={14} /></IconBtn>
                        <IconBtn label="Retirer le séjour" danger onClick={() => patchDep(i, { stays: d.stays.filter((_, j) => j !== k) })}><Trash2 size={14} /></IconBtn>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" className="res-btn ghost small oa-add" onClick={() => patchDep(i, { stays: [...d.stays, { city: d.stays.at(-1)?.city === "makkah" ? "madinah" : "makkah", from: "", to: "", nights: 0 }] })}>
              <Plus size={14} /> Ajouter un séjour
            </button>
          </section>
        );
      })}
      <button type="button" className="res-btn ghost oa-add" onClick={() => setDeps([...deps, emptyDeparture()])}><Plus size={14} /> Ajouter un départ</button>
    </>
  );
}

function FlightsTab({ form, set }) {
  const flights = form.flights;
  const setFlights = (next) => set({ flights: next });
  const patch = (i, p) => setFlights(flights.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const cols = [
    ["route", "Trajet", "CASA / JEDDAH"],
    ["date", "Date", "25/11"],
    ["number", "N° de vol", "AT 252"],
    ["dep", "Départ", "10:30"],
    ["arr", "Arrivée", "16:45"],
  ];
  return (
    <>
      <p className="oa-hint oa-intro">Affichés tels quels sur la page Omra. Une ligne sans trajet ni numéro est ignorée.</p>
      {flights.length === 0 ? <p className="oa-empty">Aucun vol renseigné.</p> : (
        <div className="ops-scroll">
          <table className="oa-table">
            <thead><tr>{cols.map(([k, l]) => <th key={k}>{l}</th>)}<th /></tr></thead>
            <tbody>
              {flights.map((f, i) => (
                <tr key={i}>
                  {cols.map(([k, l, ph]) => (
                    <td key={k}><input className="oa-input" value={f[k]} placeholder={ph} aria-label={l} onChange={(e) => patch(i, { [k]: e.target.value })} /></td>
                  ))}
                  <td className="oa-row-actions">
                    <IconBtn label="Monter" onClick={() => setFlights(move(flights, i, -1))} disabled={i === 0}><ArrowUp size={14} /></IconBtn>
                    <IconBtn label="Descendre" onClick={() => setFlights(move(flights, i, 1))} disabled={i === flights.length - 1}><ArrowDown size={14} /></IconBtn>
                    <IconBtn label="Retirer le vol" danger onClick={() => setFlights(flights.filter((_, j) => j !== i))}><Trash2 size={14} /></IconBtn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" className="res-btn ghost small oa-add" onClick={() => setFlights([...flights, emptyFlight()])}><Plus size={14} /> Ajouter un vol</button>
    </>
  );
}

function HotelFields({ city, hotel, onChange }) {
  const c = OMRA_CITIES[city];
  return (
    <fieldset className="oa-hotel">
      <legend>Hôtel {c.fr} <span dir="rtl" lang="ar">{c.ar}</span></legend>
      <div className="oa-grid">
        <Field label="Nom (arabe)">
          <input className="oa-input" dir="rtl" lang="ar" value={hotel.name} onChange={(e) => onChange({ name: e.target.value })} />
        </Field>
        <Field label="Nom (lettres latines)">
          <input className="oa-input" value={hotel.nameLatin} onChange={(e) => onChange({ nameLatin: e.target.value })} placeholder="Dar Al Eiman" />
        </Field>
        <Field label="Étoiles">
          <select className="oa-input" value={hotel.stars || ""} onChange={(e) => onChange({ stars: Number(e.target.value) || null })}>
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} ★</option>)}
          </select>
        </Field>
        <Field label="Repas">
          <select className="oa-input" value={hotel.meals || ""} onChange={(e) => onChange({ meals: e.target.value })}>
            <option value="">Non précisé</option>
            {Object.entries(OMRA_MEALS).map(([k, m]) => <option key={k} value={k}>{m.fr} · {m.ar}</option>)}
          </select>
        </Field>
        <Field label="Distance">
          <input className="oa-input" value={hotel.distance} onChange={(e) => onChange({ distance: e.target.value })} placeholder="300 m du Haram" />
        </Field>
        <label className="ops-check bare oa-check">
          <input type="checkbox" checked={!!hotel.orEquivalent} onChange={(e) => onChange({ orEquivalent: e.target.checked })} />
          Ou équivalent <span dir="rtl" lang="ar" className="oa-muted">أو ما يعادله</span>
        </label>
      </div>
    </fieldset>
  );
}

function FormulasTab({ form, set, update, errors, warnings, open, setOpen }) {
  const { tiers, formulas } = form;
  const setFormulas = (next) => set({ formulas: next });
  const patchF = (i, p) => setFormulas(formulas.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const patchHotel = (i, city, p) => patchF(i, { [city]: { ...formulas[i][city], ...p } });
  const patchTier = (i, p) => set({ tiers: tiers.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  const toggle = (id) => setOpen((s) => ({ ...s, [id]: !s[id] }));

  return (
    <>
      <Messages errors={errors} warnings={warnings} />
      <section className="oa-block">
        <div className="oa-block-head">
          <h3>Gammes <span className="oa-hint">facultatives (ex. برنامج اقتصادي / متوسط / سياحي)</span></h3>
          <button type="button" className="res-btn ghost small" onClick={() => set({ tiers: [...tiers, { id: omraId("t"), ar: "", fr: "", en: "" }] })}>
            <Plus size={14} /> Ajouter une gamme
          </button>
        </div>
        {tiers.length === 0 ? <p className="oa-hint">Sans gamme, les formules sont affichées dans un seul tableau.</p> : (
          <div className="ops-scroll">
            <table className="oa-table">
              <thead><tr><th>Arabe</th><th>Français</th><th>Anglais</th><th /></tr></thead>
              <tbody>
                {tiers.map((t, i) => (
                  <tr key={t.id}>
                    <td><input className="oa-input" dir="rtl" lang="ar" value={t.ar} onChange={(e) => patchTier(i, { ar: e.target.value })} aria-label="Gamme en arabe" /></td>
                    <td><input className="oa-input" value={t.fr} onChange={(e) => patchTier(i, { fr: e.target.value })} aria-label="Gamme en français" /></td>
                    <td><input className="oa-input" value={t.en} onChange={(e) => patchTier(i, { en: e.target.value })} aria-label="Gamme en anglais" /></td>
                    <td className="oa-row-actions">
                      <IconBtn label="Monter" onClick={() => set({ tiers: move(tiers, i, -1) })} disabled={i === 0}><ArrowUp size={14} /></IconBtn>
                      <IconBtn label="Descendre" onClick={() => set({ tiers: move(tiers, i, 1) })} disabled={i === tiers.length - 1}><ArrowDown size={14} /></IconBtn>
                      <IconBtn label="Retirer la gamme" danger onClick={() => update((f) => removeTier(f, t.id))}><Trash2 size={14} /></IconBtn>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="oa-block">
        <div className="oa-block-head">
          <h3>Formules <span className="oa-hint">prix par personne en DH · case vide = chambre non proposée</span></h3>
        </div>
        <div className="ops-scroll">
          <table className="oa-table oa-formulas">
            <thead>
              <tr>
                <th />
                {tiers.length > 0 && <th>Gamme</th>}
                <th>Hôtel Makkah</th>
                <th>Hôtel Madinah</th>
                {OMRA_ROOMS.map((r) => <th key={r.key} className="num">{r.fr}<small dir="rtl" lang="ar">{r.ar}</small></th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {formulas.map((f, i) => (
                <FormulaRow
                  key={f.id}
                  f={f}
                  i={i}
                  count={formulas.length}
                  tiers={tiers}
                  open={!!open[f.id]}
                  onToggle={() => toggle(f.id)}
                  patch={(p) => patchF(i, p)}
                  patchHotel={(city, p) => patchHotel(i, city, p)}
                  onMove={(delta) => setFormulas(move(formulas, i, delta))}
                  onDuplicate={() => {
                    const copy = { ...f, id: omraId("f"), makkah: { ...f.makkah }, madinah: { ...f.madinah }, prices: { ...f.prices } };
                    setFormulas([...formulas.slice(0, i + 1), copy, ...formulas.slice(i + 1)]);
                  }}
                  onRemove={() => setFormulas(formulas.filter((_, j) => j !== i))}
                />
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="res-btn ghost small oa-add" onClick={() => setFormulas([...formulas, emptyFormula(tiers.at(-1)?.id || "")])}>
          <Plus size={14} /> Ajouter une formule
        </button>
      </section>
    </>
  );
}

function FormulaRow({ f, i, count, tiers, open, onToggle, patch, patchHotel, onMove, onDuplicate, onRemove }) {
  const cols = 6 + OMRA_ROOMS.length + (tiers.length ? 1 : 0);
  const sub = (h) => [h.stars && `${h.stars}★`, h.meals && OMRA_MEALS[h.meals]?.fr, h.orEquivalent && "ou équiv."].filter(Boolean).join(" · ");
  return (
    <>
      <tr className={open ? "oa-open" : ""}>
        <td>
          <button type="button" className="ops-icon-btn" onClick={onToggle} aria-expanded={open} title="Détails des hôtels" aria-label={`Détails de la formule ${i + 1}`}>
            {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
        </td>
        {tiers.length > 0 && (
          <td>
            <select className="oa-input oa-tier" value={f.tierId} onChange={(e) => patch({ tierId: e.target.value })} aria-label="Gamme">
              <option value="">Sans gamme</option>
              {tiers.map((t, k) => <option key={t.id} value={t.id}>{t.fr || t.ar || `Gamme ${k + 1}`}</option>)}
            </select>
          </td>
        )}
        {["makkah", "madinah"].map((city) => (
          <td key={city} className="oa-hotel-cell">
            <input className="oa-input" dir="rtl" lang="ar" value={f[city].name} onChange={(e) => patchHotel(city, { name: e.target.value })} aria-label={`Hôtel ${OMRA_CITIES[city].fr} (arabe)`} placeholder="اسم الفندق" />
            <small className="oa-muted">{[f[city].nameLatin, sub(f[city])].filter(Boolean).join(" · ") || " "}</small>
          </td>
        ))}
        {OMRA_ROOMS.map((r) => (
          <td key={r.key} className="num">
            <input
              className="oa-input oa-price"
              type="number"
              min={0}
              step={50}
              value={f.prices[r.key] || ""}
              onChange={(e) => patch({ prices: { ...f.prices, [r.key]: e.target.value } })}
              aria-label={`Prix ${r.fr}, formule ${i + 1}`}
            />
          </td>
        ))}
        <td className="oa-row-actions">
          <IconBtn label="Monter" onClick={() => onMove(-1)} disabled={i === 0}><ArrowUp size={14} /></IconBtn>
          <IconBtn label="Descendre" onClick={() => onMove(1)} disabled={i === count - 1}><ArrowDown size={14} /></IconBtn>
          <IconBtn label="Dupliquer la formule" onClick={onDuplicate}><Copy size={14} /></IconBtn>
          <IconBtn label="Retirer la formule" danger onClick={onRemove}><Trash2 size={14} /></IconBtn>
        </td>
      </tr>
      {open && (
        <tr className="oa-details">
          <td colSpan={cols}>
            <div className="oa-hotels">
              <HotelFields city="makkah" hotel={f.makkah} onChange={(p) => patchHotel("makkah", p)} />
              <HotelFields city="madinah" hotel={f.madinah} onChange={(p) => patchHotel("madinah", p)} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function TextsTab({ form, setText, lang, setLang, rev }) {
  const t = form.text[lang];
  const filled = Object.fromEntries(OMRA_LANGS.map((l) => [l, form.text[l].includes.length > 0 || form.text[l].notes.length > 0]));
  return (
    <section className="oa-block">
      <div className="oa-block-head">
        <h3>Inclus et remarques <span className="oa-hint">une ligne par élément</span></h3>
        <LangSwitch value={lang} onChange={setLang} filled={filled} />
      </div>
      <div className="oa-grid oa-grid-2">
        <Field label={`Le prix comprend (${LANG_NAME[lang]})`}>
          <LinesField key={`inc-${lang}-${rev}`} lang={lang} value={t.includes} onChange={(v) => setText(lang, { includes: v })} placeholder={lang === "ar" ? "تذكرة الطيران ذهاباً وإياباً" : "Billet d'avion aller-retour"} />
        </Field>
        <Field label={`Remarques (${LANG_NAME[lang]})`}>
          <LinesField key={`notes-${lang}-${rev}`} lang={lang} value={t.notes} onChange={(v) => setText(lang, { notes: v })} placeholder={lang === "ar" ? "الأسعار قابلة للتغيير" : "Prix susceptibles de changer"} />
        </Field>
      </div>
    </section>
  );
}

/* ─── Éditeur ───────────────────────────────────────────────────────────── */
/**
 * Fenêtre d'édition d'un programme Omra (panneau latéral à onglets). Rien
 * n'est enregistré avant « Enregistrer » : un import IA reste un brouillon local.
 * `source` : "new" | "edit" | "duplicate" | "import".
 */
export default function OmraEditor({ initial, source, importModel, brochure: brochureInitial = null, importFile = null, onSave, onClose }) {
  const [form, setForm] = useState(initial);
  // Brochure : le flyer importé (s'il passe sur WhatsApp), ou celle déjà rangée avec le programme.
  const [brochure, setBrochure] = useState(() => brochureDraft(brochureInitial, importFile && !brochureFileError(importFile) ? importFile : null));
  const [tab, setTab] = useState("general");
  const [lang, setLang] = useState("ar");
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(null); // "save" | "translate"
  const [note, setNote] = useState(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [rev, setRev] = useState(0);
  const [open, setOpen] = useState({});
  const [initialJson] = useState(() => JSON.stringify(initial));

  const errors = useMemo(() => validateOmra(form), [form]);
  const warnings = useMemo(() => omraWarnings(form), [form]);
  const brochureChanged = !!brochure.file || brochure.removed || (!!brochure.existing && brochure.existing.shareable !== !!brochure.shareable);
  const dirty = source === "import" || source === "duplicate" || brochureChanged || JSON.stringify(form) !== initialJson;

  const update = (fn) => setForm(fn);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setText = (l, patch) => setForm((f) => ({ ...f, text: { ...f.text, [l]: { ...f.text[l], ...patch } } }));

  const requestClose = () => (dirty && !busy ? setConfirmClose(true) : !busy && onClose());
  const closeRef = useRef(requestClose);
  useEffect(() => { closeRef.current = requestClose; });
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const save = async () => {
    setShowErrors(true);
    const first = TABS.find((t) => errors[t.key]?.length);
    if (first) {
      setTab(first.key);
      setNote({ tone: "danger", validation: true, text: "Corrigez les erreurs signalées avant d'enregistrer." });
      return;
    }
    setBusy("save");
    setNote(null);
    try {
      await onSave(form, brochure);
      onClose();
    } catch (e) {
      setNote({ tone: "danger", text: e?.message || "Enregistrement impossible." });
      setBusy(null);
    }
  };

  const translate = async () => {
    setBusy("translate");
    setNote(null);
    try {
      const out = await translateOmra(form);
      // Trace enregistrée avec le programme : date, langues remplies, empreinte des textes source.
      const translation = omraTranslationStamp(form);
      setForm((f) => ({ ...f, ...out, translation }));
      setRev((n) => n + 1);
      setNote({ tone: "ok", text: "Textes français et anglais, gammes et noms d'hôtels en lettres latines remplis par l'IA. Relisez-les avant d'enregistrer." });
    } catch (e) {
      setNote({ tone: "danger", text: e?.message || "Traduction impossible." });
    } finally {
      setBusy(null);
    }
  };

  const title = form.text.fr.title || form.text.ar.title || "Programme Omra";
  const heading = { new: "Nouveau programme Omra", duplicate: "Copie du programme", import: "Programme importé" }[source] || title;
  const tabErrors = (key) => showErrors && errors[key]?.length;
  const tabProps = { form, set, update, setText, lang, setLang, rev, open, setOpen };

  return (
    <div className="oa-backdrop" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div className="oa-sheet" role="dialog" aria-modal="true" aria-labelledby="oa-sheet-title">
        <header className="oa-sheet-head">
          <div className="oa-sheet-title">
            <h2 id="oa-sheet-title">{heading}</h2>
            {heading !== title && <span className="oa-muted oa-ellipsis">{title}</span>}
            <Badge cls={form.status === "draft" ? "muted" : "ok"}>{form.status === "draft" ? "Brouillon" : "Publié"}</Badge>
          </div>
          <button type="button" className="ops-icon-btn" onClick={requestClose} aria-label="Fermer" disabled={!!busy}><X size={16} /></button>
        </header>

        {source === "import" && (
          <div className="ops-alert info oa-banner">
            <Sparkles size={15} />
            <span>
              Importé par l'IA{importModel ? <> (modèle <b>{importModel}</b>)</> : null} — vérifiez les prix et les dates avant de publier. Rien n'est enregistré tant que vous n'avez pas cliqué sur « Enregistrer ».
            </span>
          </div>
        )}

        <div className="res-tabs oa-tabs" role="tablist" aria-label="Sections du programme">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`oa-tab-${t.key}`}
              aria-selected={tab === t.key}
              aria-controls="oa-panel"
              className={`res-tab ${tab === t.key ? "active" : ""}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
              {t.key === "departures" && <span className="oa-count">{form.departures.length}</span>}
              {t.key === "flights" && form.flights.length > 0 && <span className="oa-count">{form.flights.length}</span>}
              {t.key === "formulas" && <span className="oa-count">{form.formulas.length}</span>}
              {tabErrors(t.key) ? <span className="oa-dot-err" aria-label="erreur" /> : null}
            </button>
          ))}
        </div>

        <fieldset id="oa-panel" role="tabpanel" aria-labelledby={`oa-tab-${tab}`} className="oa-sheet-body" disabled={busy === "translate"}>
          {tab === "general" && <GeneralTab {...tabProps} />}
          {tab === "general" && (
            <div style={{ marginTop: 16 }}>
              <BrochureField draft={brochure} onChange={setBrochure} disabled={!!busy} />
            </div>
          )}
          {tab === "departures" && <DeparturesTab {...tabProps} errors={showErrors ? errors.departures : null} warnings={warnings.departures} />}
          {tab === "flights" && <FlightsTab {...tabProps} />}
          {tab === "formulas" && <FormulasTab {...tabProps} errors={showErrors ? errors.formulas : null} warnings={warnings.formulas} />}
          {tab === "texts" && <TextsTab {...tabProps} />}
        </fieldset>

        {note && !(note.validation && !Object.keys(errors).length) && <div className={`ops-alert ${note.tone} oa-note`} role="status">{note.text}</div>}

        <footer className="oa-sheet-foot">
          <button type="button" className="res-btn ghost" onClick={translate} disabled={!!busy} title="Traduit le titre, le sous-titre, les inclus, les remarques et les gammes depuis l'arabe, et translittère les noms d'hôtels">
            {busy === "translate" ? <span className="res-spinner" /> : <Languages size={14} />}
            {busy === "translate" ? "Traduction…" : "Traduire avec l'IA"}
          </button>
          <TranslationTag info={omraTranslation(form)} />
          <span className="ops-spacer" />
          <button type="button" className="res-btn ghost" onClick={requestClose} disabled={!!busy}>Annuler</button>
          <button type="button" className="res-btn primary" onClick={save} disabled={!!busy}>
            {busy === "save" ? "Enregistrement…" : "Enregistrer"}
          </button>
        </footer>

        {confirmClose && (
          <div className="oa-confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setConfirmClose(false)}>
            <div className="oa-confirm" role="alertdialog" aria-modal="true" aria-labelledby="oa-close-title">
              <h3 id="oa-close-title">Fermer sans enregistrer ?</h3>
              <p>{source === "import" ? "Le programme importé du flyer sera perdu." : "Les modifications en cours seront perdues."}</p>
              <div className="oa-confirm-actions">
                <button type="button" className="res-btn ghost" onClick={() => setConfirmClose(false)} autoFocus>Continuer l'édition</button>
                <button type="button" className="res-btn danger" onClick={onClose}>Fermer sans enregistrer</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
