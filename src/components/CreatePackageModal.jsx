import { useEffect, useRef, useState } from "react";
import { Modal } from "../components/UI";
import { usePackages } from "../context/PackagesContext";
import { useTravelData } from "../context/TravelDataContext";
import { toast } from "react-toastify";
import BrochureField from "./BrochureField";
import { brochureDraft, brochureFileError, resolveBrochure } from "../services/brochure";
// Icônes (ex-police Tabler, retirée du back-office) : lucide, comme le reste du dashboard.
import { MapPin as TiMapPin, Route as TiRoute, Mountain as TiMountain, Package as TiPackage, AlertTriangle as TiAlertTriangle, Check as TiCheck, CheckCircle2 as TiCheckCircle2, ChevronDown as TiChevronDown, Circle as TiCircle, FileText as TiFileText, Info as TiInfo, ListChecks as TiListChecks, Save as TiSave, X as TiX } from "lucide-react";
import {
  pdfIngestConfigured,
  extractPdfContent,
  analyzePdf,
  buildPackageData,
  diffTaxonomy,
  taxonomyCreatePayload,
} from "../services/pdfIngest";

// ── Constants ─────────────────────────────────────────────────────────
const STATUS_OPTIONS = [
  { value: "draft", label: "Brouillon", bg: "#fffbeb", text: "#92400e", dot: "#d97706" },
  { value: "published", label: "Publié", bg: "#f0fdf4", text: "#15803d", dot: "#16a34a" },
  { value: "active", label: "Actif", bg: "#eff6ff", text: "#1d4ed8", dot: "#2563eb" },
  { value: "archived", label: "Archivé", bg: "#f1f5f9", text: "#64748b", dot: "#94a3b8" },
];


const COUNTRY_OPTIONS = [
  "Maroc", "France", "Espagne", "Italie", "Turquie",
  "Égypte", "Thaïlande", "Émirats Arabes Unis", "Portugal", "Grèce",
  "Maldives", "Japon", "Indonésie", "Mexique", "États-Unis",
];

const CONTINENTS = ["Europe", "Asie", "Afrique", "Amériques", "Océanie"];


// Modèle neutre d'un nouveau package : la structure que lit l'éditeur, sans
// contenu (sections, jours, hôtels, dates vides). Une fabrique — chaque
// création part d'un objet neuf, aucun objet partagé n'est muté.
const newPackageData = ({ title, basePrice }) => ({
  ...buildPackageData({}, { title }),
  destination: title,
  destinationAccent: "",
  basePrice,
});

const EMPTY_FORM = {
  title: "",
  status: "draft",
  category: "destinations",
  country: "",
  continent : "",
  destinations: "",
  tours: "",
  adventures: "",
  basePrice: "",
};

// ── PDF import (Track 1b) ─────────────────────────────────────────────
const IMPORT_STAGES = [
  { key: "extract", label: "Extraction du texte…" },
  { key: "analyze", label: "Analyse par IA…" },
  { key: "apply", label: "Préparation du package…" },
];

function PdfImportSection({ importer }) {
  const inputRef = useRef(null);
  const { state, startImport, approveItem, applyImport, reset } = importer;
  // null while the API status loads; false when the API has no OpenRouter key
  const [available, setAvailable] = useState(null);
  useEffect(() => {
    let alive = true;
    pdfIngestConfigured().then((ok) => alive && setAvailable(ok));
    return () => { alive = false; };
  }, []);

  // The analysis runs in the API: without its OPENROUTER_API_KEY, show a
  // disabled, self-explanatory button instead of silently hiding the feature.
  if (available === false) {
    return (
      <div style={SI.wrap}>
        <button style={{ ...SI.importBtn, opacity: 0.55, cursor: "not-allowed" }} disabled>
          <TiFileText size={16} style={{ flexShrink: 0 }} aria-hidden="true" />
          Importer depuis un PDF
          <span style={SI.importHint}>
            Indisponible — ajoutez OPENROUTER_API_KEY à la configuration de l'API (Secret api-env), puis redémarrez-la
          </span>
        </button>
      </div>
    );
  }

  const stageIdx = IMPORT_STAGES.findIndex(s => s.key === state.stage);
  const pendingCount = state.missing.filter(m => !m.approved).length;

  return (
    <div style={SI.wrap}>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: "none" }}
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) startImport(file);
          e.target.value = "";
        }}
      />

      {state.stage === "idle" && (
        <button style={SI.importBtn} onClick={() => inputRef.current?.click()}>
          <TiFileText size={16} style={{ flexShrink: 0 }} aria-hidden="true" />
          Importer depuis un PDF
          <span style={SI.importHint}>Le formulaire sera pré-rempli automatiquement</span>
        </button>
      )}

      {(state.stage === "extract" || state.stage === "analyze" || state.stage === "apply") && (
        <div style={SI.progressBox}>
          <div style={SI.fileName}>
            <TiFileText size={14} style={{ flexShrink: 0, color: C.orangeText }} aria-hidden="true" />
            {state.fileName}
          </div>
          {IMPORT_STAGES.map((s, i) => (
            <div key={s.key} style={{ ...SI.stageRow, opacity: i > stageIdx ? 0.4 : 1 }}>
              {i < stageIdx ? (
                <TiCheckCircle2 size={14} style={{ flexShrink: 0, color: "#16a34a" }} aria-hidden="true" />
              ) : i === stageIdx ? (
                <span style={SI.spinner} />
              ) : (
                <TiCircle size={14} style={{ flexShrink: 0, color: "var(--color-text-tertiary)" }} aria-hidden="true" />
              )}
              <span style={{ fontSize: 12 }}>{s.label}</span>
              {i === stageIdx && s.key === "analyze" && (
                <span style={SI.stageNote}>
                  {state.scanned ? "brochure scannée — lecture des pages…" : "une seule requête IA"}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {state.stage === "checklist" && (
        <div style={SI.progressBox}>
          <div style={SI.checklistTitle}>
            <TiListChecks size={14} style={{ flexShrink: 0, color: C.orangeText }} aria-hidden="true" />
            Nouveaux éléments à créer
          </div>
          <div style={SI.checklistHint}>
            Ces valeurs du PDF n'existent pas encore. Approuvez-les pour les créer,
            ou ignorez-les.
          </div>
          {state.missing.map((m, i) => (
            <div key={`${m.type}-${m.name}`} style={SI.checkRow}>
              <span style={{ fontSize: 12, flex: 1 }}>
                <strong>{m.typeLabel}</strong> : {m.name}
              </span>
              {m.approved ? (
                <span style={SI.approvedTag}>
                  <TiCheck size={12} style={{ flexShrink: 0 }} aria-hidden="true" /> {m.created ? "Créé" : "Approuvé"}
                </span>
              ) : m.creating ? (
                <span style={{ ...SI.approvedTag, color: "var(--color-text-tertiary)" }}>Création…</span>
              ) : (
                <button style={SI.approveBtn} onClick={() => approveItem(i)}>Approuver</button>
              )}
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button style={SI.cancelSmall} onClick={reset}>Annuler l'import</button>
            <button style={SI.applyBtn} onClick={applyImport}>
              {pendingCount > 0 ? `Continuer sans les ${pendingCount} restant(s)` : "Continuer"}
            </button>
          </div>
        </div>
      )}

      {state.stage === "done" && (
        <div style={{ ...SI.progressBox, borderColor: "rgba(22,163,74,.4)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#16a34a", fontWeight: 600 }}>
            <TiCheckCircle2 size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
            PDF importé — vérifiez les champs puis cliquez sur Enregistrer.
          </div>
          <div style={SI.doneStats}>{state.summary}</div>
          {state.warnings?.length > 0 && (
            <div role="status" style={SI.warnBox}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                <TiAlertTriangle size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
                À vérifier avant de publier ({state.warnings.length})
              </div>
              <ul style={{ margin: "4px 0 0", paddingInlineStart: 18 }}>
                {state.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}
          <button style={SI.cancelSmall} onClick={reset}>Annuler l'import</button>
        </div>
      )}

      {state.stage === "error" && (
        <div style={{ ...SI.progressBox, borderColor: "rgba(239,68,68,.4)" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12, color: "#dc2626" }}>
            <TiAlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <span>{state.error}</span>
          </div>
          <div style={{ fontSize: 11, color: "var(--color-text-tertiary)", marginTop: 6 }}>
            Vous pouvez réessayer ou continuer la création manuelle ci-dessous.
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button style={SI.approveBtn} onClick={() => inputRef.current?.click()}>Réessayer</button>
            <button style={SI.cancelSmall} onClick={reset}>Fermer</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────
export default function CreatePackageModal({ pkg, onClose, onCreated }) {
  const { createPackage, updatePackage } = usePackages();
  const [form, setForm] = useState(pkg || EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const travelData = useTravelData();
  const { tours, adventures, destinations } = travelData;

  // ── PDF import state ──
  const [importState, setImportState] = useState({ stage: "idle", missing: [] });
  const [importedData, setImportedData] = useState(null); // full editor blob from the PDF
  const [extraOptions, setExtraOptions] = useState({ country: [], continent: [] });
  // Brochure source : le PDF importé est gardé (bucket privé) ; envoyé aux clients seulement si coché.
  const [brochure, setBrochure] = useState(() => brochureDraft(pkg?.brochure));
  const importRef = useRef({});

  const set = (key, val) => {
    setForm(f => ({ ...f, [key]: val }));
    if (errors[key]) setErrors(e => ({ ...e, [key]: false }));
  };

  const patchImport = (patch) => setImportState(s => ({ ...s, ...patch }));

  const startImport = async (file) => {
    setImportedData(null);
    setImportState({ stage: "extract", missing: [], fileName: file.name, scanned: false });
    // Fichier trop lourd pour WhatsApp : l'import continue, la brochure n'est simplement pas proposée.
    if (!brochureFileError(file)) setBrochure(brochureDraft(null, file));
    try {
      const content = await extractPdfContent(file);
      patchImport({ stage: "analyze", scanned: content.images.length > 0 });
      const llm = await analyzePdf(content);
      patchImport({ stage: "apply" });
      // Points à vérifier (prix d'étape différents dans un circuit, nuits, colonnes non reconnues…).
      const warnings = [];
      const data = buildPackageData(llm, { title: llm.basic?.title, warnings });
      const { matches, missing } = diffTaxonomy(llm.basic || {}, {
        // Pays connus : la liste de base et les destinations du catalogue (destination = pays).
        countryOptions: [...new Set([...COUNTRY_OPTIONS, ...(destinations || []).map((d) => d.name).filter(Boolean)])],
        continents: CONTINENTS,
        destinations, tours, adventures,
      });
      importRef.current = { llm, data, matches, warnings };
      if (missing.length) {
        patchImport({ stage: "checklist", missing: missing.map(m => ({ ...m })) });
      } else {
        finishImport([]);
      }
    } catch (err) {
      console.error("[pdfImport]", err);
      patchImport({ stage: "error", error: err?.message || "Erreur lors de l'import du PDF." });
    }
  };

  // Approve one checklist item: create the taxonomy doc via the existing
  // context actions (country/continent have no collection — approval simply
  // accepts the new value into the select options).
  const approveItem = async (idx) => {
    const item = importState.missing[idx];
    if (!item || item.approved || item.creating) return;
    const mark = (patch) =>
      setImportState(s => ({
        ...s,
        missing: s.missing.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
      }));
    if (item.type === "country" || item.type === "continent") {
      setExtraOptions(o => ({ ...o, [item.type]: [...o[item.type], item.name] }));
      importRef.current.matches[item.type] = item.name;
      mark({ approved: true });
      return;
    }
    const actions = {
      destinations: travelData.destinationActions,
      tours: travelData.tourActions,
      adventures: travelData.adventureActions,
    }[item.type];
    try {
      mark({ creating: true });
      const doc = await actions.create(taxonomyCreatePayload(item.type, item.name));
      const idKey = { destinations: "destinationId", tours: "tourId", adventures: "adventureId" }[item.type];
      if (!importRef.current.matches[idKey]) importRef.current.matches[idKey] = doc.$id;
      mark({ approved: true, creating: false, created: true });
    } catch (err) {
      console.error("[pdfImport] création taxonomie", err);
      mark({ creating: false });
      toast.error(`Création impossible (${item.typeLabel} : ${item.name}) — ${err.message}`);
    }
  };

  // Prefill the form from the import result — creation then goes through the
  // exact same handleSave/createPackage path as a manual package.
  const finishImport = () => {
    const { llm, data, matches, warnings = [] } = importRef.current;
    const basic = llm.basic || {};
    setImportedData(data);
    setForm(f => ({
      ...f,
      title: basic.title || f.title,
      country: matches.country || f.country,
      continent: matches.continent || f.continent,
      destinations: matches.destinationId || f.destinations,
      tours: matches.tourId || f.tours,
      adventures: matches.adventureId || f.adventures,
      basePrice: basic.basePrice != null ? String(basic.basePrice) : f.basePrice,
    }));
    setErrors({});
    setImportState(s => ({
      ...s,
      stage: "done",
      warnings,
      summary:
        `${data.sections.length} section(s) · ${data.days.length} jour(s) · ` +
        `${data.hotelCategories.length} formule(s) hôtel · ` +
        `${data.departureDates.length} date(s) · ${data.suppliments.length} supplément(s)`,
    }));
    toast.success("PDF analysé — formulaire pré-rempli.");
  };

  const importer = {
    state: importState,
    startImport,
    approveItem,
    applyImport: finishImport,
    reset: () => {
      setImportState({ stage: "idle", missing: [] });
      setImportedData(null);
      setBrochure(brochureDraft(null));
    },
  };

  // ── Validation ──
  const validate = () => {
    const e = {};
    if (!form.title.trim()) e.title = true;
    if (!form.country) e.country = true;
    if (!form.continent) e.continent = true;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  // ── Submit ──
  async function handleSave() {
    if (!validate()) return;
    setSaving(true);
    try {
      // Brochure : envoyée au bucket privé avant l'enregistrement (undefined = inchangée, "" = retirée).
      const brochureValue = await resolveBrochure(brochure);
      // PDF import: same creation path, only the data blob is prefilled
      const dataBlob = importedData
        ? {
            ...importedData,
            destination: importedData.destination || form.title.trim().toUpperCase(),
            basePrice: parseFloat(form.basePrice) || importedData.basePrice || 0,
          }
        : newPackageData({ title: form.title.trim(), basePrice: parseFloat(form.basePrice) || 0 });
      const payload = {
        title: form.title.trim(),
        category: form.category,
        status: form.status,
        country: form.country,
        continent: form.continent,
        tags: [],
        destinations: form.destinations,
        tours: form.tours,
        adventures: form.adventures,
        basePrice: parseFloat(form.basePrice) || 0,
        publishAt: form.publishAt || "",
        unpublishAt: form.unpublishAt || "",
        featured: !!form.featured,
        data: JSON.stringify(dataBlob),
        ...(brochureValue ? { brochure: brochureValue } : {}),
      };
      if (pkg?.$id) {
        const result = await updatePackage(pkg.$id, {
          //...pkg,
          title: form.title.trim(),
          category: form.category,
          status: form.status,
          country: form.country,
          continent: form.continent,
          // tags : non envoyés (mise à jour partielle) — les ambiances déjà saisies sont conservées.
          destinations: form.destinations,
          tours: form.tours,
          adventures: form.adventures,
          basePrice: parseFloat(form.basePrice) || 0,
          publishAt: form.publishAt || "",
          unpublishAt: form.unpublishAt || "",
          featured: !!form.featured,
          ...(brochureValue !== undefined ? { brochure: brochureValue } : {}),
          data: undefined, // on ne met pas à jour la data lors de l'édition rapide, pour éviter d'écraser les changements faits dans l'éditeur complet
        });
        toast.success("Package mis à jour avec succès.");
        onCreated?.(result);
        onClose();
      } else {
        const result = await createPackage(payload);
        toast.success("Package créé avec succès.");
        onCreated?.(result);
        onClose();
      }

    } catch (err) {
      toast.error(err.message || "Une erreur est survenue lors de la création du package.");
      console.error("Erreur création:", err);
    } finally {
      setSaving(false);
    }
  }

  const currentStatus = STATUS_OPTIONS.find(s => s.value === form.status) || STATUS_OPTIONS[0];

  return (
    <Modal onClose={onClose} width="560px" bare>
      <div style={S.root}>

        {/* ── Header ── */}
        <div style={S.header}>
          <div style={S.headerLeft}>
            <div style={S.headerIcon}>
              {(() => {
                const Icon = CATEGORY_ICON[form.category] || TiPackage;
                return <Icon size={16} style={{ flexShrink: 0, color: C.orangeText }} aria-hidden="true" />;
              })()}
            </div>
            <div>
              <h2 style={S.headerTitle}>{pkg ? "Modifier" : "Créer"} package</h2>
            </div>
          </div>
          <button onClick={onClose} style={S.closeBtn}>
            <TiX size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
          </button>
        </div>

        {/* ── Body ── */}
        <div style={S.body}>

          {/* Import PDF (création uniquement) */}
          {!pkg && <PdfImportSection importer={importer} />}

          {/* Brochure source (envoyée sur WhatsApp si partageable) */}
          <div style={{ marginBottom: 14 }}>
            <BrochureField draft={brochure} onChange={setBrochure} disabled={saving} />
          </div>

          {/* Title */}
          <Field label="Titre *" error={errors.title} hint={errors.title ? "Ce champ est obligatoire" : null}>
            <input
              value={form.title}
              onChange={e => set("title", e.target.value)}
              placeholder="ex: Séjour luxe à Istanbul 8J/7N"
              style={{ ...S.input, ...(errors.title ? S.inputError : {}) }}
            />
          </Field>
 {/* ── Prix de base ── */}
          <div style={S.row2}>
            <Field label="Statut">
              <div style={{ position: "relative" }}>
                <select
                  value={form.status}
                  onChange={e => set("status", e.target.value)}
                  style={{ ...S.input, paddingLeft: 30, appearance: "none", cursor: "pointer" }}
                >
                  {STATUS_OPTIONS.map(s => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
                <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", width: 8, height: 8, borderRadius: "50%", background: currentStatus.dot, pointerEvents: "none" }} />
                <TiChevronDown size={12} style={{ flexShrink: 0, position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)",  color: "var(--color-text-tertiary)", pointerEvents: "none" }} aria-hidden="true" />
              </div>
            </Field>
            <Field label="En ligne à partir du" hint="Vide : dès que le statut est Actif / Publié">
              <input type="date" value={form.publishAt || ""} onChange={e => set("publishAt", e.target.value)} style={S.input} />
            </Field>
            <Field label="Retiré du site le" hint="Vide : pas de fin programmée">
              <input type="date" value={form.unpublishAt || ""} onChange={e => set("unpublishAt", e.target.value)} style={S.input} />
            </Field>
            <Field label="Page d'accueil" hint="Mis en avant en tête de l'accueil (carrousel et sélection)">
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, minHeight: 38, cursor: "pointer" }}>
                <input type="checkbox" checked={!!form.featured} onChange={e => set("featured", e.target.checked)} />
                À la une
              </label>
            </Field>
            <Field label="Prix de base (DH)">
              <div style={{ position: "relative" }}>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.basePrice}
                  onChange={e => set("basePrice", e.target.value)}
                  placeholder="ex: 7690"
                  style={{ ...S.input, paddingRight: 36 }}
                />
                <span style={{
                  position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)",
                  fontSize: 11, fontWeight: 600, color: "var(--color-text-tertiary)",
                  pointerEvents: "none",
                }}>DH</span>
              </div>
            </Field>
          </div>


          {/* Status + Country side by side */}
          <div style={S.row2}>


            <Field label="Continent *" error={errors.continent} hint={errors.continent ? "Obligatoire" : null}>
              <div style={{ position: "relative" }}>
                <select
                  value={form.continent}
                  onChange={e => set("continent", e.target.value)}
                  style={{ ...S.input, appearance: "none", paddingRight: 28, cursor: "pointer", ...(errors.continent ? S.inputError : {}) }}
                >
                  <option value="">Sélectionner…</option>
                  {[...new Set([...CONTINENTS, ...extraOptions.continent, form.continent].filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <TiChevronDown size={12} style={{ flexShrink: 0, position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)",  color: "var(--color-text-tertiary)", pointerEvents: "none" }} aria-hidden="true" />
              </div>
            </Field>

            <Field label="Pays *" error={errors.country} hint={errors.country ? "Obligatoire" : null}>
              <div style={{ position: "relative" }}>
                <select
                  value={form.country}
                  onChange={e => set("country", e.target.value)}
                  style={{ ...S.input, appearance: "none", paddingRight: 28, cursor: "pointer", ...(errors.country ? S.inputError : {}) }}
                >
                  <option value="">Sélectionner…</option>
                  {[...new Set([...COUNTRY_OPTIONS, ...extraOptions.country, form.country].filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <TiChevronDown size={12} style={{ flexShrink: 0, position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)",  color: "var(--color-text-tertiary)", pointerEvents: "none" }} aria-hidden="true" />
              </div>
            </Field>

          </div>

          {/* ── 3 Selects : Destinations / Tours / Adventures ── */}
          <div style={S.row3}>

            <Field label="Destinations">
              <div style={{ position: "relative" }}>
                <select
                  value={form.destinations}
                  onChange={e => set("destinations", e.target.value)}
                  style={{ ...S.input, appearance: "none", paddingRight: 28, cursor: "pointer" }}
                >
                  <option value="">Sélectionner…</option>
                  {destinations.map(o => (
                    <option key={o.$id} value={o.$id}>{o.name}</option>
                  ))}
                </select>
                <TiChevronDown size={12} style={{ flexShrink: 0, position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)",  color: "var(--color-text-tertiary)", pointerEvents: "none" }} aria-hidden="true" />
              </div>
            </Field>

            <Field label="Tours">
              <div style={{ position: "relative" }}>
                <select
                  value={form.tours}
                  onChange={e => set("tours", e.target.value)}
                  style={{ ...S.input, appearance: "none", paddingRight: 28, cursor: "pointer" }}
                >
                  <option key={'empty'} value={""}>Sélectionner un tour...</option>
                  {tours.map(o => (
                    <option key={o.$id} value={o.$id}>{o.name}</option>
                  ))}
                </select>
                <TiChevronDown size={12} style={{ flexShrink: 0, position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)",  color: "var(--color-text-tertiary)", pointerEvents: "none" }} aria-hidden="true" />
              </div>
            </Field>

            <Field label="Adventures">
              <div style={{ position: "relative" }}>
                <select
                  value={form.adventures}
                  onChange={e => set("adventures", e.target.value)}
                  style={{ ...S.input, appearance: "none", paddingRight: 28, cursor: "pointer" }}
                >
                  <option value="">Sélectionner…</option>
                  {adventures.map(o => (
                    <option key={o.$id} value={o.$id}>{o.name}</option>
                  ))}
                </select>
                <TiChevronDown size={12} style={{ flexShrink: 0, position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)",  color: "var(--color-text-tertiary)", pointerEvents: "none" }} aria-hidden="true" />
              </div>
            </Field>

          </div>

         
        </div>

        {/* ── Footer ── */}
        <div style={S.footer}>
          <span style={S.footerHint}>
            <TiInfo size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
            Les champs <span style={{ color: "#dc2626" }}>*</span> sont obligatoires
          </span>
          <button onClick={onClose} style={S.btnCancel}>Annuler</button>
          <button
            onClick={handleSave}
            disabled={saving}
            style={{ ...S.btnSave, opacity: saving ? 0.7 : 1 }}
          >
            <TiSave size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>

      </div>
    </Modal>
  );
}

// ── Field Wrapper ─────────────────────────────────────────────────────
function Field({ label, children, error, hint }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      <label style={{ fontSize: 12, fontWeight: 500, color: error ? "#dc2626" : "var(--color-text-secondary)" }}>
        {label}
      </label>
      {children}
      {hint && (
        <p style={{ fontSize: 11, color: error ? "#dc2626" : "var(--color-text-tertiary)", margin: 0 }}>
          {hint}
        </p>
      )}
    </div>
  );
}

// ── Design Tokens ─────────────────────────────────────────────────────
/** Icône de l'en-tête selon la catégorie (ex-icônes Tabler). */
const CATEGORY_ICON = { destinations: TiMapPin, tours: TiRoute, adventures: TiMountain };

const C = {
  orange: "rgb(255 117 14)",
  // Texte et icônes orange, et fonds des boutons à texte blanc : version lisible (5,18:1).
  orangeText: "var(--adm-brand-text)",
  dark: "#1a1a2e",
  border: "var(--color-border-tertiary)",
  bgSec: "var(--color-background-secondary)",
  radius: "var(--border-radius-md)",
};

// ── PDF import styles ─────────────────────────────────────────────────
const SI = {
  wrap: { display: "flex", flexDirection: "column", gap: 8 },
  importBtn: {
    display: "flex", alignItems: "center", gap: 8,
    width: "100%", padding: "10px 12px",
    borderRadius: C.radius,
    border: `1px dashed rgb(255 117 14 / 0.5)`,
    background: "rgb(255 117 14 / 0.05)",
    color: C.orangeText, fontSize: 13, fontWeight: 600,
    cursor: "pointer",
  },
  importHint: {
    marginLeft: "auto", fontSize: 11, fontWeight: 400,
    color: "var(--color-text-tertiary)",
  },
  progressBox: {
    display: "flex", flexDirection: "column", gap: 7,
    padding: "12px 14px",
    borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    background: C.bgSec,
  },
  fileName: {
    display: "flex", alignItems: "center", gap: 6,
    fontSize: 12, fontWeight: 600, color: "var(--color-text-primary)",
    marginBottom: 2,
  },
  stageRow: { display: "flex", alignItems: "center", gap: 8, color: "var(--color-text-secondary)" },
  stageNote: { fontSize: 11, color: "var(--color-text-tertiary)", fontStyle: "italic" },
  spinner: {
    width: 12, height: 12, borderRadius: "50%",
    border: `2px solid rgb(255 117 14 / 0.25)`,
    borderTopColor: C.orange,
    animation: "cpm-spin 0.8s linear infinite",
    display: "inline-block",
  },
  checklistTitle: {
    display: "flex", alignItems: "center", gap: 6,
    fontSize: 13, fontWeight: 600, color: "var(--color-text-primary)",
  },
  checklistHint: { fontSize: 11, color: "var(--color-text-tertiary)" },
  checkRow: {
    display: "flex", alignItems: "center", gap: 8,
    padding: "7px 10px",
    borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    background: "var(--color-background-primary)",
  },
  approveBtn: {
    padding: "4px 12px", borderRadius: C.radius,
    border: "none", background: "var(--adm-primary)", color: "var(--adm-on-primary)",
    fontSize: 11, fontWeight: 600, cursor: "pointer",
  },
  approvedTag: {
    display: "flex", alignItems: "center", gap: 3,
    fontSize: 11, fontWeight: 600, color: "#16a34a",
  },
  applyBtn: {
    flex: 1, padding: "7px 12px", borderRadius: C.radius,
    border: "none", background: "var(--adm-primary)", color: "var(--adm-on-primary)",
    fontSize: 12, fontWeight: 600, cursor: "pointer",
  },
  cancelSmall: {
    padding: "7px 12px", borderRadius: C.radius,
    border: `0.5px solid ${C.border}`, background: "transparent",
    fontSize: 12, color: "var(--color-text-secondary)", cursor: "pointer",
  },
  doneStats: { fontSize: 11, color: "var(--color-text-secondary)" },
  warnBox: { fontSize: 11.5, lineHeight: 1.45, color: "#834307", background: "#fff4e8", border: "1px solid rgba(249,135,29,.35)", borderRadius: 8, padding: "8px 10px" },
};

// spinner keyframes (injected once — inline styles can't declare @keyframes)
if (typeof document !== "undefined" && !document.getElementById("cpm-spin-style")) {
  const style = document.createElement("style");
  style.id = "cpm-spin-style";
  style.textContent = "@keyframes cpm-spin { to { transform: rotate(360deg); } }";
  document.head.appendChild(style);
}

// ── Styles ────────────────────────────────────────────────────────────
const S = {
  root: {
    background: "var(--color-background-primary)",
    borderRadius: "var(--border-radius-lg)",
    overflow: "hidden",
    fontFamily: "var(--adm-font)",
  },

  // Header
  header: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    padding: "16px 20px",
    borderBottom: `0.5px solid ${C.border}`,
    background: C.bgSec,
  },
  headerLeft: { display: "flex", alignItems: "center", gap: 12 },
  headerIcon: {
    width: 36, height: 36, borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    background: "var(--color-background-primary)",
    display: "flex", alignItems: "center", justifyContent: "center",
  },
  headerTitle: { margin: 0, fontSize: 15, fontWeight: 600, color: "var(--color-text-primary)" },
  headerSub: { margin: "2px 0 0", fontSize: 12, color: "var(--color-text-tertiary)" },
  closeBtn: {
    width: 30, height: 30, borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    background: "transparent", cursor: "pointer",
    display: "flex", alignItems: "center", justifyContent: "center",
    color: "var(--color-text-tertiary)",
  },

  // Body
  body: { padding: "20px 20px", display: "flex", flexDirection: "column", gap: 16 },

  // Row 2-col
  row2: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 },

  // Row 3-col
  row3: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 },

  // Input
  input: {
    width: "100%", boxSizing: "border-box",
    height: 36, borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    padding: "0 10px", fontSize: 13,
    background: C.bgSec,
    color: "var(--color-text-primary)",
    outline: "none",
  },
  inputError: { borderColor: "#fecaca", background: "#fef2f2" },

  // Category buttons
  catRow: { display: "flex", gap: 8 },
  catBtn: {
    flex: 1, height: 36, borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    background: C.bgSec,
    cursor: "pointer", fontSize: 12, fontWeight: 500,
    color: "var(--color-text-secondary)",
    display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
    transition: "all 0.15s",
  },
  catBtnActive: {
    background: "rgb(255 117 14 / 0.08)",
    border: `0.5px solid rgb(255 117 14 / 0.5)`,
    color: C.orangeText,
  },

  // Footer
  footer: {
    display: "flex", alignItems: "center", gap: 8,
    padding: "14px 20px",
    borderTop: `0.5px solid ${C.border}`,
    background: C.bgSec,
  },
  footerHint: {
    flex: 1, fontSize: 11,
    color: "var(--color-text-tertiary)",
    display: "flex", alignItems: "center", gap: 5,
  },
  btnCancel: {
    padding: "8px 16px", borderRadius: C.radius,
    border: `0.5px solid ${C.border}`,
    background: "transparent", fontSize: 13,
    cursor: "pointer", color: "var(--color-text-secondary)",
  },
  btnSave: {
    padding: "8px 16px", borderRadius: C.radius,
    border: "none",
    background: "var(--adm-primary)",
    color: "var(--adm-on-primary)", fontSize: 13, fontWeight: 500,
    cursor: "pointer",
    display: "flex", alignItems: "center", gap: 6,
    transition: "opacity 0.15s",
  },
};