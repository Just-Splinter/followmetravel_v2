import { useState, useCallback, useEffect, useMemo, useRef, createContext, useContext } from "react";
import IconField from "../components/IconField";
import Icon from "../icons/Icon";
import { createPortal } from "react-dom";
import { AIAgentPanel } from "../components/AIAgent";
import { usePackages } from "../context/PackagesContext";
import MarketingPackagePreview from "../marketing/PackagePreview";
import { withTranslations, translationConfigured } from "../services/translate";
import { daysInMonth, parseDDMM, formatDDMM } from "../marketing/dates";
import HotelPicker from "../components/HotelPicker";
import RequiredDocsEditor from "../components/RequiredDocsEditor";
import { useClickOutside } from "../components/ClickOutSide";
import StorageService from "../services/storage";
import { normLabel, parsePriceCell, pricedCanonicalTypes, roomTypesFor } from "../services/roomTypes";
import { copyRates, customPricesCount, departureFromPrice, departureStatus, groupDeparturePrice, hotelRatesCount, keepCustomPrices, nextOccurrence, priceGroups, primaryRoomType, seriesDates } from "../services/departureRates";
import { FormuleDatesPrices } from "./editor/DeparturePrices";
import PricePeriods from "./editor/PricePeriods";
import { applyPeriods } from "../services/pricePeriods";
import HotelMediaPanel, { HotelMediaSummary } from "../components/hotelMedia/HotelMediaPanel";
import { useHotels } from "../context/HotelsContext";
import { packagePath } from "../marketing/seo";
import { toast } from "react-toastify";
import db, { Collections, Query } from "../services/database";
import { isConflict } from "../services/concurrency";
import TranslationTag from "../components/TranslationTag";
import { SourceButton, SourcePane } from "../components/SourceDocument";
import { openSource, sourceOf } from "../services/sourceDocument";
import { packageTranslation } from "../services/translationStatus";
import { FIELD_KIND, copyOps, fieldError, normalizeDDMM, normalizeField, opsCount, soldByDeparture } from "../services/opsFields";
import {
  Save, Check, X, Plus, Upload,
  Eye, Image as ImageIcon,
  Calendar, Hotel, List, Tag, Settings, FileText,
  ChevronLeft, ChevronUp, ChevronDown, ExternalLink, Maximize2, Trash2,
} from "lucide-react";

import '../styles/PackageeditorPage.css'
import { FORMULE_MODES, formuleMode, formuleNights, groupPrice, tripNightsOf } from "../services/formules";
import { sectionFeePrice } from "../marketing/packageOptions";

// Thème de la fiche : conservé tel quel à l'enregistrement (plus éditable ici).
const DEFAULT_CUSTOM_THEME = {
  gold: "#C8A45A", goldLight: "#E8C97A", dark: "#1a1209",
  cream: "#FDF8EE", textDark: "#2a1f0a", textMuted: "#7a6a50",
  navy: "#1a3a5c", borderGold: "rgba(200,164,90,0.27)",
  fontDisplay: "Georgia, serif",
  fontBody: "'Nunito Sans', 'Segoe UI', sans-serif",
  fontSizeBase: 14, fontSizeHero: 42, fontSizeTitle: 12,
};



// ─── Helpers ──────────────────────────────────────────────────────
// Part de l'heure courante : unique d'une session à l'autre (un compteur repartant de 2000 redonnait
// des ids déjà présents dans le voyage, et une modification touchait alors deux lignes).
let _uid = Date.now();
const uid = () => ++_uid;


// ─── Shared UI Components ─────────────────────────────────────────
function ImageUploadZone({ value, onChange, label, height = 100 }) {
  const inputRef = useRef();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploading(true);
      setProgress(10);
      setProgress(30);
      const uploaded = await StorageService.upload(file);
      setProgress(90);
      onChange(StorageService.getView(uploaded.$id));
      setProgress(100);
    } catch (err) {
      console.error(err);
      toast.error("Erreur lors de l'upload");
    } finally {
      setTimeout(() => {
        setUploading(false);
        setProgress(0);
      }, 300);
      e.target.value = "";
    }
  };

  return (
    <div className="ed-upload-zone">
      {label && <label className="ed-field-label">{label}</label>}
      <div
        onClick={() => !uploading && inputRef.current.click()}
        className={`ed-upload-box ${value ? "has-image" : ""} ${uploading ? "uploading" : ""}`}
        style={{
          height,
          backgroundImage: value ? `url(${value})` : "none",
        }}
      >
        {!value && !uploading && (
          <div className="ed-upload-placeholder">
            <ImageIcon size={20} strokeWidth={1.6} className="ed-upload-placeholder-icon" />
            <div className="ed-upload-placeholder-text">Choisir une image</div>
          </div>
        )}
        {value && !uploading && (
          <div className="ed-upload-overlay">Changer</div>
        )}
        {uploading && (
          <div className="ed-upload-progress">
            <div className="ed-upload-progress-label">Upload...</div>
            <div className="ed-upload-progress-bar">
              <div className="ed-upload-progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <div className="ed-upload-progress-percent">{progress}%</div>
          </div>
        )}
        <input ref={inputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleFile} />
      </div>
      {value && !uploading && (
        <button className="ed-upload-remove" onClick={() => onChange(null)}>
          <X size={13} /> Supprimer l'image
        </button>
      )}
    </div>
  );
}

function Field({ label, value, onChange, type = "text", placeholder }) {
  return (
    <div className="ed-field">
      {label && <label className="ed-field-label">{label}</label>}
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        className="ed-input"
      />
    </div>
  );
}

function AddBtn({ label, onClick, icon }) {
  return (
    <button type="button" onClick={onClick} className="ed-add-btn">
      {icon || <Plus size={14} />} {label}
    </button>
  );
}

function RemoveBtn({ onClick }) {
  return (
    <button type="button" onClick={onClick} className="ed-remove-btn" aria-label="Supprimer" title="Supprimer">
      <Trash2 size={14} strokeWidth={1.8} />
    </button>
  );
}

// Rubrique de l'éditeur : chaque éditeur garde son <Accordion title=…>, mais
// seule la rubrique choisie dans la colonne de gauche est affichée (les autres
// restent montées pour conserver leur état local : élément ouvert, upload…).
const RubriqueContext = createContext(null);
// « Modifier les prix » depuis Dates de départ : ouvre Hôtels & Formules sur ce départ.
// focus = { depId, at } (at change à chaque demande, même départ redemandé).
const PriceNavContext = createContext({ focus: null, goToPrices: () => {} });

function Accordion({ title, children }) {
  const active = useContext(RubriqueContext);
  if (active !== null && active !== title) return null;
  return (
    <section className="ed-rubrique" aria-label={title}>
      <h2 className="ed-rubrique-title">{title}</h2>
      {children}
    </section>
  );
}

// ─── Resize handle ────────────────────────────────────────────────
/**
 * Vertical drag handle that resizes an element's width.
 * `dir` flips which way the width grows: 1 for a handle on the right edge
 * (dragging right widens), -1 for a handle on the left edge (dragging left widens).
 */
function ResizeHandle({ width, setWidth, min, max, className, dir = 1, label }) {
  const dragRef = useRef(null);

  const onPointerDown = (e) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startWidth: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    const delta = (e.clientX - dragRef.current.startX) * dir;
    setWidth(Math.min(max, Math.max(min, dragRef.current.startWidth + delta)));
  };

  const onPointerUp = (e) => {
    dragRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <div
      className={className}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
    />
  );
}

// ─── Editor Sections ──────────────────────────────────────────────
function HeroEditor({ pkg, update }) {
  return (
    <Accordion title="En-tête & Hero" icon={<Tag size={14} />}>
      <ImageUploadZone label="Image de fond (Hero)" value={pkg.heroBg} onChange={v => update("heroBg", v)} height={120} />
      <div className="ed-field-row">
        <Field label="Agence 1" value={pkg.agency1} onChange={v => update("agency1", v)} />
        <Field label="Sous-titre" value={pkg.agency1Sub} onChange={v => update("agency1Sub", v)} />
      </div>
      <div className="ed-field-row">
        <Field label="Agence 2" value={pkg.agency2} onChange={v => update("agency2", v)} />
        <Field label="Sous-titre" value={pkg.agency2Sub} onChange={v => update("agency2Sub", v)} />
      </div>
      <Field label="Durée (badge)" value={pkg.durationLabel} onChange={v => update("durationLabel", v)} />
      <div className="ed-field-row">
        <Field label="Destination" value={pkg.destination} onChange={v => update("destination", v)} />
        <Field label="Accent" value={pkg.destinationAccent} onChange={v => update("destinationAccent", v)} />
      </div>
      <Field label="Sous-titre italique" value={pkg.subtitleItalic} onChange={v => update("subtitleItalic", v)} />
      <Field label="Tagline" value={pkg.tagline} onChange={v => update("tagline", v)} />
      <Field label="Période" value={pkg.periodLabel} onChange={v => update("periodLabel", v)} />
      <Field label="Label 'à partir de'" value={pkg.priceFromLabel} onChange={v => update("priceFromLabel", v)} />
      <div className="ed-field-row">
        <Field label="Prix" value={pkg.basePrice} onChange={v => update("basePrice", v)} />
        <Field label="Devise" value={pkg.currency} onChange={v => update("currency", v)} />
      </div>
    </Accordion>
  );
}

function GalleryEditor({ pkg, update }) {
  const inputRef = useRef();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(0);

  const handleFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    setUploading(true);
    setProgress(0);
    setCurrent(0);
    setTotal(files.length);

    try {
      const uploadedItems = [];
      for (let i = 0; i < files.length; i++) {
        setCurrent(i + 1);
        const file = files[i];
        const uploaded = await StorageService.upload(file);
        uploadedItems.push({
          id: uid(),
          fileId: uploaded.$id,
          url: StorageService.getView(uploaded.$id),
          caption: file.name.replace(/\.[^.]+$/, ""),
        });
        setProgress(Math.round(((i + 1) / files.length) * 100));
      }
      update("gallery", [...(pkg.gallery || []), ...uploadedItems]);
    } catch (err) {
      console.error(err);
      toast.error("Erreur lors de l'upload");
    } finally {
      setUploading(false);
      setProgress(0);
      setCurrent(0);
      setTotal(0);
      e.target.value = "";
    }
  };

  const updateCaption = (id, value) => {
    update("gallery", (pkg.gallery || []).map(g => g.id === id ? { ...g, caption: value } : g));
  };

  const removeImage = (id) => {
    update("gallery", (pkg.gallery || []).filter(g => g.id !== id));
  };

  return (
    <Accordion title="Galerie d'images" icon={<ImageIcon size={14} />}>
      <div className="ed-gallery-hint">
        Ajoutez des photos qui seront affichées dans la galerie.
      </div>

      {uploading && (
        <div className="ed-gallery-upload-status">
          <div className="ed-gallery-upload-header">
            <span>Upload en cours...</span>
            <span>{current}/{total}</span>
          </div>
          <div className="ed-gallery-progress-bar">
            <div className="ed-gallery-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="ed-gallery-progress-percent">{progress}%</div>
        </div>
      )}

      <div className="ed-gallery-grid">
        {(pkg.gallery || []).map(img => (
          <div key={img.id} className="ed-gallery-item">
            <img src={img.url} alt={img.caption} className="ed-gallery-item-img" />
            <button className="ed-gallery-item-remove" onClick={() => removeImage(img.id)}>
              <X size={12} />
            </button>
            <input
              value={img.caption}
              placeholder="Légende..."
              onChange={e => updateCaption(img.id, e.target.value)}
              className="ed-gallery-item-caption"
            />
          </div>
        ))}
      </div>

      <button
        disabled={uploading}
        onClick={() => inputRef.current.click()}
        className="ed-gallery-add-btn"
      >
        <Upload size={14} />
        {uploading ? `Upload ${current}/${total}...` : "Ajouter des images"}
      </button>
      <input ref={inputRef} type="file" multiple accept="image/*" style={{ display: "none" }} onChange={handleFiles} />
    </Accordion>
  );
}

function SectionsEditor({ pkg, update }) {
  const [openSection, setOpenSection] = useState(null);
  const sections = pkg.sections || [];

  const updateSection = (sId, field, val) =>
    update("sections", sections.map(s => s.id === sId ? { ...s, [field]: val } : s));
  // Icône : nom, dessin et couleur enregistrés ensemble (un seul update, sinon le 2e écrase le 1er).
  const patchSection = (sId, patch) =>
    update("sections", sections.map(s => s.id === sId ? { ...s, ...patch } : s));

  const addSection = () => {
    const newSection = { id: uid(), title: "Nouvelle section", icon: "tabler:pin", badge: "", items: [] };
    update("sections", [...sections, newSection]);
    setOpenSection(newSection.id);
  };

  const removeSection = (sId) => {
    update("sections", sections.filter(s => s.id !== sId));
    if (openSection === sId) setOpenSection(null);
  };

  const updateItem = (sId, iId, field, val) =>
    update("sections", sections.map(s =>
      s.id === sId ? { ...s, items: s.items.map(i => i.id === iId ? { ...i, [field]: val } : i) } : s
    ));
  const patchItem = (sId, iId, patch) =>
    update("sections", sections.map(s =>
      s.id === sId ? { ...s, items: s.items.map(i => i.id === iId ? { ...i, ...patch } : i) } : s
    ));

  const addItem = (sId) =>
    update("sections", sections.map(s =>
      s.id === sId ? { ...s, items: [...s.items, { id: uid(), icon: "tabler:circle-check", text: "Nouvel élément" }] } : s
    ));

  const removeItem = (sId, iId) =>
    update("sections", sections.map(s =>
      s.id === sId ? { ...s, items: s.items.filter(i => i.id !== iId) } : s
    ));

  const moveSection = (sId, dir) => {
    const idx = sections.findIndex(s => s.id === sId);
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= sections.length) return;
    const arr = [...sections];
    [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
    update("sections", arr);
  };

  return (
    <Accordion title="Sections" icon={<List size={14} />}>
      <div className="ed-gallery-hint">
        Créez autant de sections que vous voulez (Inclus, Options, Transport, etc.).
      </div>
      {sections.map((section, idx) => (
        <div key={section.id} className={`ed-section-item ${openSection === section.id ? "open" : ""}`}>
          <div className="ed-section-header" onClick={() => setOpenSection(openSection === section.id ? null : section.id)}>
            <span className="ed-section-icon"><Icon value={section.icon || "tabler:pin"} data={section.iconData} color={section.iconColor} size={16} emoji /></span>
            <span className="ed-section-title">{section.title}</span>
            <span className="ed-section-count">{sectionFeePrice(section) > 0 ? `${sectionFeePrice(section).toLocaleString("fr-FR")} DH/pax${section.mandatory ? " · obligatoire" : ""} · ` : ""}{section.items.length} élém.</span>
            <button
              className="ed-section-move-btn"
              onClick={e => { e.stopPropagation(); moveSection(section.id, -1); }}
              disabled={idx === 0}
             aria-label="Monter">
              <ChevronUp size={14} />
            </button>
            <button
              className="ed-section-move-btn"
              onClick={e => { e.stopPropagation(); moveSection(section.id, 1); }}
              disabled={idx === sections.length - 1}
             aria-label="Descendre">
              <ChevronDown size={14} />
            </button>
            <RemoveBtn onClick={e => { e.stopPropagation(); removeSection(section.id); }} />
          </div>
          {openSection === section.id && (
            <div className="ed-section-body">
              <div className="ed-field-row" style={{ marginTop: 12 }}>
                <IconField label="Icône" value={section.icon} data={section.iconData} color={section.iconColor} onChange={(v) => patchSection(section.id, v)} />
                <Field label="Titre" value={section.title} onChange={v => updateSection(section.id, "title", v)} />
              </div>
              {/* Frais (visa, taxes…) : prix par voyageur compté à la réservation, devis, factures et PDF ;
                  « Obligatoire » = ajouté pour chaque voyageur, bébés compris. Badge alors calculé. */}
              <Field label="Prix par voyageur (DH, optionnel)" value={section.price ?? ""} placeholder="ex. 600 pour des frais de visa" onChange={v => updateSection(section.id, "price", String(v).replace(/[^0-9]/g, ""))} />
              {sectionFeePrice(section) > 0 && (
                <label className="ed-field" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="checkbox" checked={section.mandatory === true} onChange={e => updateSection(section.id, "mandatory", e.target.checked)} />
                  <span>Obligatoire (s'applique à tous les voyageurs)</span>
                </label>
              )}
              {sectionFeePrice(section) > 0 ? (
                <div className="ed-gallery-hint">
                  Badge affiché : <strong>{sectionFeePrice(section).toLocaleString("fr-FR")} DH / pers.{section.mandatory ? " · Obligatoire" : ""}</strong>.{" "}
                  {section.mandatory
                    ? "Ajouté au total pour chaque voyageur (bébés compris), sur le site, les devis, les factures et les PDF ; annoncé sous le prix « dès »."
                    : "Proposé en option à la réservation, comme une activité."}
                </div>
              ) : (<>
                <Field label="Badge (optionnel)" value={section.badge || ""} placeholder="ex: Pack 800 DH" onChange={v => updateSection(section.id, "badge", v)} />
                {/* Badge saisi comme un prix (« 600 DH ») : il n'est compté nulle part — proposer d'en faire un frais. */}
                {/^\s*\d[\d\s]*(dh|mad|dirhams?)\s*$/i.test(section.badge || "") && (
                  <div className="ed-gallery-hint">
                    Ce badge est un prix affiché seulement, il n'est compté nulle part.{" "}
                    <button type="button" className="ed-btn" onClick={() => patchSection(section.id, { price: String(section.badge).replace(/[^0-9]/g, ""), mandatory: true, badge: "" })}>
                      En faire un frais obligatoire de {String(section.badge).replace(/[^0-9]/g, "")} DH / voyageur
                    </button>
                  </div>
                )}
              </>)}
              <div className="ed-section-items-label">Éléments</div>
              {section.items.map(item => (
                <div key={item.id} className="ed-section-item-row">
                  <IconField compact value={item.icon} data={item.iconData} color={item.iconColor} onChange={(v) => patchItem(section.id, item.id, v)} />
                  <input
                    value={item.text}
                    onChange={e => updateItem(section.id, item.id, "text", e.target.value)}
                    className="ed-section-item-text-input"
                  />
                  <RemoveBtn onClick={() => removeItem(section.id, item.id)} />
                </div>
              ))}
              <AddBtn label="Ajouter un élément" onClick={() => addItem(section.id)} />
            </div>
          )}
        </div>
      ))}
      <AddBtn label="Ajouter une section" onClick={addSection} />
    </Accordion>
  );
}

function SupplimentsCard({ pkg, update }) {
  const [openId, setOpenId] = useState(null);
  const suppliments = pkg.suppliments || [];

  const updateSup = (id, field, value) =>
    update("suppliments", suppliments.map(s => s.id === id ? { ...s, [field]: value } : s));
  const patchSup = (id, patch) =>
    update("suppliments", suppliments.map(s => s.id === id ? { ...s, ...patch } : s));

  const addSup = () => {
    // Clé unique : les prix des dossiers sont retrouvés par clé (deux « new » = même prix facturé).
    const taken = new Set(suppliments.map((x) => x.key));
    let key;
    do key = `sup-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`; while (taken.has(key));
    const newSup = { id: uid(), key, label: "Nouvelle activité", icon: "tabler:star", pricePerPax: 0 };
    update("suppliments", [...suppliments, newSup]);
    setOpenId(newSup.id);
  };

  const removeSup = (id) => {
    update("suppliments", suppliments.filter(s => s.id !== id));
    if (openId === id) setOpenId(null);
  };

  const moveSup = (id, dir) => {
    const idx = suppliments.findIndex(s => s.id === id);
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= suppliments.length) return;
    const arr = [...suppliments];
    [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
    update("suppliments", arr);
  };

  return (
    <Accordion title="Activités & Sorties" icon={<Plus size={14} />}>
      <div className="ed-gallery-hint">
        Excursions, packs et sorties proposés en option, au prix par personne : chacune est présentée avec son détail sur la fiche du voyage et s'ajoute à la réservation.
      </div>

      {suppliments.map((s) => (
        <div key={s.id} className={`ed-section-item ${openId === s.id ? "open" : ""}`}>
          <div className="ed-section-header" onClick={() => setOpenId(openId === s.id ? null : s.id)}>
            <span className="ed-section-icon"><Icon value={s.icon} data={s.iconData} color={s.iconColor} size={16} emoji /></span>
            <span className="ed-section-title">{s.label}</span>
            <span className="ed-section-count">{s.pricePerPax} DH/pax</span>
            <button className="ed-section-move-btn" onClick={e => { e.stopPropagation(); moveSup(s.id, -1); }} aria-label="Monter"><ChevronUp size={14} /></button>
            <button className="ed-section-move-btn" onClick={e => { e.stopPropagation(); moveSup(s.id, 1); }} aria-label="Descendre"><ChevronDown size={14} /></button>
            <RemoveBtn onClick={e => { e.stopPropagation(); removeSup(s.id); }} />
          </div>
          {openId === s.id && (
            <div className="ed-section-body">
              <div className="ed-field-row" style={{ marginTop: 12 }}>
                <IconField label="Icône" value={s.icon} data={s.iconData} color={s.iconColor} onChange={(v) => patchSup(s.id, v)} />
                {/* Clé fixe : la modifier détacherait l'activité des dossiers déjà réservés. */}
                <div className="ed-field">
                  <span className="ed-field-label">Clé (fixe)</span>
                  <span className="ed-key" title="Identifiant de l'activité dans les dossiers">{s.key}{suppliments.filter((x) => x.key === s.key).length > 1 ? " — en double : supprimez et recréez cette activité" : ""}</span>
                </div>
              </div>
              <Field label="Label" value={s.label} onChange={v => updateSup(s.id, "label", v)} />
              <Field label="Prix par pax (DH)" type="number" value={s.pricePerPax} onChange={v => updateSup(s.id, "pricePerPax", Number(v))} />
              <label className="ed-field" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={!!s.mandatory} onChange={(e) => updateSup(s.id, "mandatory", e.target.checked)} />
                <span>Obligatoire (s'applique à tous les voyageurs)</span>
              </label>
              {/* Détail montré au client sous « Voir le détail » (page de réservation). */}
              <div className="ed-field">
                <label className="ed-field-label" htmlFor={`sup-desc-${s.id}`}>Description (montrée au client)</label>
                <textarea id={`sup-desc-${s.id}`} className="ed-input" rows={3} value={s.description || ""} placeholder="Ex. Soirée croisière sur le Bosphore avec dîner et spectacle." onChange={(e) => updateSup(s.id, "description", e.target.value)} />
              </div>
              <div className="ed-field">
                <label className="ed-field-label" htmlFor={`sup-inc-${s.id}`}>Ce qui est inclus (une ligne par élément)</label>
                <textarea id={`sup-inc-${s.id}`} className="ed-input" rows={4} value={(s.includes || []).join("\n")} placeholder={"Croisière dîner\nSpectacles traditionnels\nTransfert hôtel"} onChange={(e) => updateSup(s.id, "includes", e.target.value.split("\n"))} />
              </div>
              {Array.isArray(pkg.days) && pkg.days.length > 0 && (
                <fieldset className="ed-field ed-sup-days">
                  <legend className="ed-field-label">Jours du programme concernés</legend>
                  <small className="ed-sup-days-hint">Affichés au client ; si « Ce qui est inclus » est vide, les activités de ces jours sont reprises.</small>
                  {pkg.days.map((d) => {
                    const ids = (s.dayIds || []).map(String);
                    const on = ids.includes(String(d.id));
                    return (
                      <label key={d.id} className="ed-sup-day">
                        <input type="checkbox" checked={on} onChange={(e) => updateSup(s.id, "dayIds", e.target.checked ? [...(s.dayIds || []), d.id] : (s.dayIds || []).filter((x) => String(x) !== String(d.id)))} />
                        <span>Jour {d.num} · {d.title}</span>
                      </label>
                    );
                  })}
                </fieldset>
              )}
            </div>
          )}
        </div>
      ))}
      <AddBtn label="Ajouter une activité / sortie" onClick={addSup} />
    </Accordion>
  );
}

function DaysEditor({ pkg, update }) {
  // Voyage sans programme jour par jour (créé depuis l'app ou en recette) : liste vide, pas de plantage.
  const days = Array.isArray(pkg.days) ? pkg.days : [];
  const [openDay, setOpenDay] = useState(null);

  const updateDay = (dayId, field, val) =>
    update("days", days.map(d => d.id === dayId ? { ...d, [field]: val } : d));

  const addDay = () => {
    const n = days.length + 1;
    update("days", [...days, { id: uid(), num: String(n).padStart(2, "0"), title: `Jour ${n}`, badge: "", theme: "Thème", image: null, activities: [] }]);
  };

  const removeDay = (id) => update("days", days.filter(d => d.id !== id));

  const updateActivity = (dayId, actId, field, val) =>
    update("days", days.map(d => d.id === dayId
      ? { ...d, activities: d.activities.map(a => a.id === actId ? { ...a, [field]: val } : a) } : d));

  const addActivity = (dayId) =>
    update("days", days.map(d => d.id === dayId
      ? { ...d, activities: [...d.activities, { id: uid(), label: "Activité", optional: false }] } : d));

  const removeActivity = (dayId, actId) =>
    update("days", days.map(d => d.id === dayId
      ? { ...d, activities: d.activities.filter(a => a.id !== actId) } : d));

  return (
    <Accordion title="Itinéraire" icon={<Calendar size={14} />}>
      <Field label="Titre section" value={pkg.itineraryTitle} onChange={v => update("itineraryTitle", v)} />
      {days.map(day => (
        <DayItem
          key={day.id}
          day={day}
          isOpen={openDay === day.id}
          onToggle={() => setOpenDay(openDay === day.id ? null : day.id)}
          onUpdate={(field, val) => updateDay(day.id, field, val)}
          onRemove={() => removeDay(day.id)}
          onUpdateActivity={(actId, field, val) => updateActivity(day.id, actId, field, val)}
          onAddActivity={() => addActivity(day.id)}
          onRemoveActivity={(actId) => removeActivity(day.id, actId)}
        />
      ))}
      <AddBtn label="Ajouter un jour" onClick={addDay} />
    </Accordion>
  );
}

function DayItem({ day, isOpen, onToggle, onUpdate, onRemove, onUpdateActivity, onAddActivity, onRemoveActivity }) {
  const inputRef = useRef();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState(null);

  const currentImage = preview || day.image;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploading(true);
      setProgress(10);
      const localPreview = URL.createObjectURL(file);
      setPreview(localPreview);
      setProgress(30);
      const uploaded = await StorageService.upload(file);
      setProgress(90);
      const url = StorageService.getView(uploaded.$id);
      onUpdate("image", url);
      setProgress(100);
      URL.revokeObjectURL(localPreview);
      setPreview(null);
    } catch (err) {
      console.error(err);
      setPreview(null);
      toast.error("Erreur upload");
    } finally {
      setTimeout(() => {
        setUploading(false);
        setProgress(0);
      }, 300);
      e.target.value = "";
    }
  };

  return (
    <div className={`ed-day-item ${isOpen ? "open" : ""}`}>
      <div className="ed-day-header" onClick={onToggle}>
        {currentImage ? (
          <img src={currentImage} alt="" className="ed-day-thumb" />
        ) : (
          <span className="ed-day-num">{day.num}</span>
        )}
        <span className="ed-day-title">{day.title}</span>
        <RemoveBtn onClick={onRemove} />
      </div>
      {isOpen && (
        <div className="ed-day-body">
          <div className="ed-day-image-upload">
            <div className="ed-day-image-label">Image du jour</div>
            <div className="ed-day-image-row">
              <div
                onClick={() => !uploading && inputRef.current.click()}
                className={`ed-day-image-box ${uploading ? "uploading" : ""}`}
                style={{ backgroundImage: currentImage ? `url(${currentImage})` : "none" }}
              >
                {!currentImage && !uploading && <ImageIcon size={20} strokeWidth={1.6} />}
                {uploading && (
                  <div className="ed-day-image-progress">
                    <div>{progress}%</div>
                    <div className="ed-day-image-progress-bar">
                      <div className="ed-day-image-progress-fill" style={{ width: `${progress}%` }} />
                    </div>
                  </div>
                )}
              </div>
              <div className="ed-day-image-actions">
                <button disabled={uploading} onClick={() => inputRef.current.click()} className="ed-day-image-btn">
                  {uploading ? "Upload..." : currentImage ? "Changer" : "Uploader"}
                </button>
                {currentImage && !uploading && (
                  <button onClick={() => onUpdate("image", null)} className="ed-day-image-remove">
                    Supprimer
                  </button>
                )}
              </div>
            </div>
            <input ref={inputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleFile} />
          </div>

          <div className="ed-field-row" style={{ marginTop: 12 }}>
            <Field label="Numéro" value={day.num} onChange={v => onUpdate("num", v)} />
            <Field label="Badge" value={day.badge} onChange={v => onUpdate("badge", v)} placeholder="ex: Optionnelle" />
          </div>
          <Field label="Titre" value={day.title} onChange={v => onUpdate("title", v)} />
          <Field label="Thème" value={day.theme} onChange={v => onUpdate("theme", v)} />

          <div className="ed-section-items-label">Activités</div>
          {day.activities.map(act => (
            <div key={act.id} className="ed-day-activity-row">
              <input
                value={act.label}
                onChange={e => onUpdateActivity(act.id, "label", e.target.value)}
                className="ed-day-activity-input"
              />
              <label className="ed-day-activity-checkbox">
                <input type="checkbox" checked={act.optional} onChange={e => onUpdateActivity(act.id, "optional", e.target.checked)} />
                opt.
              </label>
              <RemoveBtn onClick={() => onRemoveActivity(act.id)} />
            </div>
          ))}
          <AddBtn label="Activité" onClick={onAddActivity} />
        </div>
      )}
    </div>
  );
}

// Séjour (une ville, hôtels au choix) : nuits du séjour ; circuit : somme des étapes.
const hotelCategoryNights = formuleNights;

// Fixed columns before the price columns start: "Hôtel", "Ville", "Nuits", "★".
const priceColStart = 4;

/**
 * Per-package room allotment for one hotel row — the same physical hotel
 * can be pooled differently across packages, so this lives on the hotel row
 * itself (package data), not on the shared hotel catalog. `allotment` is a
 * plain array parallel to `hotel.cols`, only shown for room types this row
 * actually prices (cols[colIdx] > 0). The columns themselves come from
 * roomTypesFor(category) — the same helper BookingFlow uses — so the labels
 * shown here are exactly the `rooms[].type` strings a reservation will carry,
 * including custom columns ("Baby 1-2"), and dispo tracking matches 1:1.
 */
function HotelAllotmentRow({ hotel, roomTypes, packageId, getBooked, onUpdateFields }) {
  const allotment = hotel.allotment || [];
  const types = roomTypes.filter((rt) => Number(hotel.cols?.[rt.colIdx]) > 0);
  if (!types.length) return null;

  const updateAllotment = (colIdx, total) => {
    const next = [...allotment];
    next[colIdx] = total;
    onUpdateFields({ allotment: next });
  };

  return (
    <div className="ed-hotel-avail-row">
      {types.map((rt) => {
        const label = rt.label;
        const total = Number(allotment[rt.colIdx]) || 0;
        const booked = hotel.hotelId && packageId ? getBooked(hotel.hotelId, packageId, label) : 0;
        const over = total > 0 && booked > total;
        return (
          <div key={rt.key} className="ed-hotel-avail-item">
            <span className="ed-hotel-avail-label">{label}</span>
            <input
              type="number"
              min={0}
              value={allotment[rt.colIdx] ?? ""}
              onChange={(e) => updateAllotment(rt.colIdx, Number(e.target.value))}
              className="ed-hotel-avail-input"
              placeholder="Quota"
              title={`Chambres ${rt.label} allouées à ce package`}
            />
            {total > 0 && (
              <span className={`ed-hotel-avail-count ${over ? "over" : ""}`}>{booked}/{total}</span>
            )}
          </div>
        );
      })}
      <label className="ed-hotel-avail-block">
        <input
          type="checkbox"
          checked={!!hotel.blockWhenFull}
          onChange={(e) => onUpdateFields({ blockWhenFull: e.target.checked })}
        />
        Bloquer si complet
      </label>
    </div>
  );
}

function HotelCategoryItem({ category, packageId, isOpen, onToggle, onUpdate, onUpdateFields, onRemove, isOnly, departures = [], onDeparturesChange, periods = [], onPeriodsChange, tripNights = 0 }) {
  const headers = category.tableHeaders || [];
  const hotels = category.hotels || [];
  const catRoomTypes = roomTypesFor(category);
  const totalNights = hotelCategoryNights(category, tripNights);
  const { getBooked, hotels: catalog } = useHotels();
  // Ligne dont le panneau « Photos de l'hôtel et des chambres » est ouvert.
  const [mediaFor, setMediaFor] = useState(null);
  const mediaRow = mediaFor ? hotels.find((h) => h.id === mediaFor) : null;
  const catalogDoc = (hotel) => (hotel.hotelId ? catalog.find((d) => d.$id === String(hotel.hotelId)) : null);

  const updateHeader = (idx, val) => {
    const h = [...headers];
    h[idx] = val;
    onUpdate("tableHeaders", h);
  };

  const updateHotel = (id, field, val) =>
    onUpdate("hotels", hotels.map(h => h.id === id ? { ...h, [field]: val } : h));

  // Picker selection touches name/city/stars together — three sequential
  // updateHotel() calls would each read the same stale `hotels` closure and
  // clobber each other, so this merges them in one pass instead. Undefined
  // keys are dropped (not applied as `undefined`): free-text typing only
  // sends {name, id: null}, and city/stars must survive that untouched.
  const updateHotelFields = (id, fields) => {
    const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    onUpdate("hotels", hotels.map(h => h.id === id ? { ...h, ...defined } : h));
  };

  // Circuit : vendu au prix de la formule, saisi une fois (1re ligne) et recopié sur chaque
  // étape — les étapes ne s'additionnent pas (même règle que l'API : groupPrice).
  const isCircuit = formuleMode(category, tripNights) === "circuit";
  const circuitRows = isCircuit && hotels.length > 1;
  const circuitCell = (ci) => {
    const same = hotels.every((h) => parsePriceCell(h.cols?.[ci]) === parsePriceCell(hotels[0].cols?.[ci]));
    return same ? hotels[0].cols?.[ci] ?? "0" : String(groupPrice(hotels, ci));
  };

  const updateHotelCol = (id, colIdx, val) => {
    const row = circuitRows ? hotels[0] : hotels.find((h) => h.id === id);
    const oldBase = circuitRows ? groupPrice(hotels, colIdx) : parsePriceCell(row?.cols?.[colIdx]);
    const setCol = (h) => ({ ...h, cols: h.cols.map((c, i) => i === colIdx ? val : c) });
    onUpdate("hotels", hotels.map(h => circuitRows || h.id === id ? setCol(h) : h));
    // Les départs aux prix personnalisés gardent leur prix ; les autres suivent le nouveau prix par défaut.
    const rt = catRoomTypes.find((t) => t.colIdx === colIdx);
    if (row && rt && onDeparturesChange) {
      const next = keepCustomPrices(departures, category.label, row, rt.label, oldBase, parsePriceCell(val));
      if (next !== departures) onDeparturesChange(next);
    }
    // Même règle pour les prix des périodes tarifaires (enregistrés eux aussi en écart au défaut).
    if (row && rt && onPeriodsChange && periods.length) {
      const next = keepCustomPrices(periods, category.label, row, rt.label, oldBase, parsePriceCell(val));
      if (next !== periods) onPeriodsChange(next);
    }
  };
  const { focus } = useContext(PriceNavContext);
  const [priceView, setPriceView] = useState(focus ? "dates" : "default"); // default | dates
  const [focusSeen, setFocusSeen] = useState(focus?.at ?? null);
  if ((focus?.at ?? null) !== focusSeen) {
    setFocusSeen(focus?.at ?? null);
    if (focus) setPriceView("dates");
  }
  const customDeps = (departures || []).filter((d) => customPricesCount(d, category.label) > 0).length;

  const addHotel = () =>
    onUpdate("hotels", [...hotels, {
      // Nom vide : le sélecteur propose alors tout le catalogue d'hôtels.
      id: uid(), name: "", city: "", stars: 4, nights: 1,
      // Circuit : la nouvelle étape reprend le prix de la formule.
      cols: isCircuit && hotels[0]?.cols ? [...hotels[0].cols] : headers.slice(priceColStart).map(() => "0"),
      allotment: [], blockWhenFull: false,
    }]);

  const removeHotel = (id) =>
    onUpdate("hotels", hotels.filter(h => h.id !== id));

  const moveHotel = (id, dir) => {
    const idx = hotels.findIndex(h => h.id === id);
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= hotels.length) return;
    const arr = [...hotels];
    [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
    onUpdate("hotels", arr);
  };

  // These two touch tableHeaders and every hotel's cols together — use the
  // combined updater, not two sequential onUpdate() calls (which would each
  // read the same stale `headers`/`hotels` closure and clobber each other).
  const addColHeader = () => {
    onUpdateFields({
      tableHeaders: [...headers, "Nouveau"],
      hotels: hotels.map(h => ({ ...h, cols: [...h.cols, "0"] })),
    });
  };

  const removeLastCol = () => {
    if (headers.length <= priceColStart + 1) return;
    onUpdateFields({
      tableHeaders: headers.slice(0, -1),
      hotels: hotels.map(h => ({ ...h, cols: h.cols.slice(0, -1) })),
    });
  };

  // Choix d'un hôtel du catalogue : la ligne est reliée (suivi de stock) et
  // reçoit les tarifs par défaut de l'hôtel, colonne par colonne (types de
  // chambre comparés par libellé). Rien n'est jamais effacé chez les autres
  // hôtels de la formule : un type de chambre absent de la formule devient
  // une colonne de plus, à 0 pour les autres lignes. Une seule mise à jour
  // (tableHeaders + hotels), cf. la note sur les mises à jour successives.
  const applyHotelPick = (hotelRowId, { id, name, city, stars, roomTypes }) => {
    // Saisie libre : le lien au catalogue tombe, le reste de la ligne est gardé.
    if (!id) {
      updateHotelFields(hotelRowId, { hotelId: null, name });
      return;
    }
    // Circuit : l'hôtel est relié (stock, photos) mais garde le prix de la formule — les
    // tarifs propres de l'hôtel ne s'appliquent pas à un circuit vendu au forfait.
    if (isCircuit) {
      updateHotelFields(hotelRowId, { hotelId: id, name, city, stars });
      return;
    }
    const row = hotels.find((h) => h.id === hotelRowId) || {};
    const priceHeaders = headers.slice(priceColStart);
    const catalog = new Map((roomTypes || []).map((rt) => [normLabel(rt.type), String(rt.price ?? 0)]));
    const missing = (roomTypes || []).map((rt) => rt.type).filter((t) => !priceHeaders.some((h) => normLabel(h) === normLabel(t)));
    const newHeaders = [...priceHeaders, ...missing];
    const fill = (labels, previous = []) => labels.map((l, i) => catalog.get(normLabel(l)) ?? previous[i] ?? "0");

    onUpdateFields({
      ...(missing.length ? { tableHeaders: [...headers.slice(0, priceColStart), ...newHeaders] } : {}),
      hotels: hotels.map((h) =>
        h.id === hotelRowId
          ? { ...h, hotelId: id, name, city, stars, cols: fill(newHeaders, row.cols) }
          : missing.length ? { ...h, cols: [...(h.cols || []), ...missing.map(() => "0")] } : h
      ),
    });
    if (roomTypes?.length) {
      toast.info(
        `Tarifs de « ${name} » repris du catalogue.` +
          (missing.length ? ` Colonne(s) ajoutée(s) : ${missing.join(", ")} — tarifs des autres hôtels conservés.` : "")
      );
    }
  };

  return (
    <div className={`ed-section-item ${isOpen ? "open" : ""}`}>
      <div className="ed-section-header" onClick={onToggle}>
        <span className="ed-section-icon"><Hotel size={13} /></span>
        <span className="ed-section-title">{category.label || "Formule"}</span>
        <span className="ed-section-count">{hotels.length} hôtel(s) · {totalNights}N/{totalNights + 1}J</span>
        {!isOnly && <RemoveBtn onClick={e => { e.stopPropagation(); onRemove(); }} />}
      </div>
      {isOpen && (
        <div className="ed-section-body">
          <div className="ed-field-row" style={{ marginTop: 12 }}>
            <Field label="Nom de la formule" value={category.label} placeholder="ex: 4 Étoiles" onChange={v => onUpdate("label", v)} />
            <Field label="Prix de base" value={category.basePrice} onChange={v => onUpdate("basePrice", v)} />
          </div>

          <div className="ed-field-row">
            <div className="ed-field">
              <label className="ed-field-label">Type de formule</label>
              <select className="ed-input" value={category.mode || ""} onChange={e => onUpdate("mode", e.target.value)}>
                {FORMULE_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <Field label="Restauration" value={category.board || ""} placeholder="ex: Demi-pension" onChange={v => onUpdate("board", v)} />
          </div>

          <div className="ed-gallery-hint">
            {isCircuit
              ? <>Circuit : le groupe passe par chaque hôtel (une étape par ligne). Durée calculée : <strong>{totalNights} Nuits / {totalNights + 1} Jours</strong>. Le circuit se vend au <strong>prix de la formule</strong>, saisi sur la première ligne : les étapes ne s'additionnent pas.</>
              : <>Séjour dans une ville : les hôtels sont au choix du client, chacun avec ses tarifs. Durée : <strong>{totalNights} Nuits / {totalNights + 1} Jours</strong></>}
          </div>

          <div className="ed-hotels-header-label" style={{ marginTop: 10 }}>Colonnes de prix</div>
          <div className="ed-hotels-headers">
            {headers.slice(priceColStart).map((h, i) => (
              <input
                key={i + priceColStart}
                value={h}
                onChange={e => updateHeader(i + priceColStart, e.target.value)}
                className="ed-hotels-header-input"
              />
            ))}
            <button onClick={addColHeader} className="ed-hotels-add-col-btn">+</button>
            {headers.length > priceColStart + 1 && (
              <button onClick={removeLastCol} className="ed-hotels-remove-col-btn">-</button>
            )}
          </div>

          <div className="ed-seg ed-price-view" role="tablist" aria-label="Prix">
            <button type="button" role="tab" aria-selected={priceView === "default"} className={priceView === "default" ? "is-on" : ""} onClick={() => setPriceView("default")}>Prix par défaut</button>
            <button type="button" role="tab" aria-selected={priceView === "dates"} className={priceView === "dates" ? "is-on" : ""} onClick={() => setPriceView("dates")}>
              Par date de départ{customDeps ? ` (${customDeps} personnalisé${customDeps > 1 ? "s" : ""})` : ""}
            </button>
          </div>

          {priceView === "dates" ? (
            <FormuleDatesPrices key={focus?.at ?? "none"} category={category} departures={departures} onChange={onDeparturesChange} focusDepId={focus?.depId} tripNights={tripNights} />
          ) : (<>
          <div className="ed-section-items-label">Hôtels (ville / nuits)</div>
          <div className="ed-hotel-table">
          {hotels.length > 0 && (
            <div className="ed-hotel-row is-head" style={{ "--ed-cols": headers.slice(priceColStart).length }} aria-hidden="true">
              <span>Hôtel</span><span>Ville</span><span>Nuits</span><span>★</span>
              {headers.slice(priceColStart).map((h, i) => <span key={i} className="is-num">{h}</span>)}
              <span /><span /><span />
            </div>
          )}
          {hotels.map((hotel, idx) => (
            <div key={hotel.id}>
              <div className="ed-hotel-row" style={{ "--ed-cols": hotel.cols.length }}>
                <HotelPicker
                  value={hotel.name}
                  linked={!!hotel.hotelId}
                  onSelect={(picked) => applyHotelPick(hotel.id, picked)}
                  inputClassName="ed-hotel-name-input"
                  style={{ flex: 2, minWidth: 100 }}
                />
                <input
                  value={hotel.city || ""}
                  onChange={e => updateHotel(hotel.id, "city", e.target.value)}
                  className="ed-hotel-name-input"
                  placeholder="Ville"
                  style={{ maxWidth: 110 }}
                />
                <input
                  value={hotel.nights ?? 1}
                  onChange={e => updateHotel(hotel.id, "nights", Number(e.target.value))}
                  type="number"
                  min={0}
                  className="ed-hotel-stars-input"
                  title="Nombre de nuits"
                  placeholder="Nuits"
                />
                <input
                  value={hotel.stars}
                  onChange={e => updateHotel(hotel.id, "stars", Number(e.target.value))}
                  type="number"
                  min={1}
                  max={5}
                  className="ed-hotel-stars-input"
                  title="Étoiles"
                />
                {hotel.cols.map((col, ci) => (
                  circuitRows && idx > 0 ? (
                    <span key={ci} className="ed-hotel-col-inherit" title="Compris dans le prix du circuit (1re ligne)">compris</span>
                  ) : (
                    <input
                      key={ci}
                      value={circuitRows ? circuitCell(ci) : col}
                      onChange={e => updateHotelCol(hotel.id, ci, e.target.value)}
                      className="ed-hotel-col-input"
                      aria-label={circuitRows ? `Prix du circuit — ${headers[ci + priceColStart] || ""}` : undefined}
                    />
                  )
                ))}
                <button className="ed-section-move-btn" onClick={() => moveHotel(hotel.id, -1)} disabled={idx === 0} aria-label="Monter"><ChevronUp size={14} /></button>
                <button className="ed-section-move-btn" onClick={() => moveHotel(hotel.id, 1)} disabled={idx === hotels.length - 1} aria-label="Descendre"><ChevronDown size={14} /></button>
                <RemoveBtn onClick={() => removeHotel(hotel.id)} />
              </div>

              {hotel.hotelId ? (
                <HotelAllotmentRow
                  hotel={hotel}
                  roomTypes={catRoomTypes}
                  packageId={packageId}
                  getBooked={getBooked}
                  onUpdateFields={(fields) => updateHotelFields(hotel.id, fields)}
                />
              ) : (
                <div className="ed-hotel-avail-hint">
                  Choisissez un hôtel dans le catalogue (pas du texte libre) pour activer le suivi de disponibilité.
                </div>
              )}
              {/* Photos : rangées dans la fiche hôtel du catalogue, partagées par tous les voyages. */}
              <div className="hm-row-media">
                <HotelMediaSummary doc={catalogDoc(hotel)} linked={!!hotel.hotelId} />
                <button type="button" className="ed-btn" onClick={() => setMediaFor(hotel.id)}>
                  <ImageIcon size={14} aria-hidden="true" /> Photos de l'hôtel et des chambres
                </button>
              </div>
            </div>
          ))}
          </div>
          {mediaRow && (
            <HotelMediaPanel
              hotelId={mediaRow.hotelId ? String(mediaRow.hotelId) : null}
              row={mediaRow}
              pricedTypes={pricedCanonicalTypes(category, mediaRow)}
              onLink={(doc) =>
                updateHotelFields(mediaRow.id, {
                  hotelId: doc.$id,
                  city: mediaRow.city ? undefined : doc.city,
                  stars: Number(mediaRow.stars) ? undefined : doc.stars,
                })
              }
              onClose={() => setMediaFor(null)}
            />
          )}
          <AddBtn label="Ajouter un hôtel" onClick={addHotel} />
          </>)}

          <Field label="Note bas de tableau" value={category.note || ""} onChange={v => onUpdate("note", v)} />
        </div>
      )}
    </div>
  );
}

function HotelsEditor({ pkg, packageId, update }) {
  const categories = pkg.hotelCategories || [];
  const [openId, setOpenId] = useState(categories[0]?.id ?? null);
  const { focus } = useContext(PriceNavContext);
  // Arrivée depuis « Modifier les prix » d'un départ : une formule ouverte (la courante, sinon la 1re avec des hôtels).
  const [focusSeen, setFocusSeen] = useState(focus?.at ?? null);
  if ((focus?.at ?? null) !== focusSeen) {
    setFocusSeen(focus?.at ?? null);
    if (focus && !categories.some((c) => c.id === openId)) setOpenId((categories.find((c) => (c.hotels || []).length) || categories[0])?.id ?? null);
  }
  const { refreshAvailability } = useHotels();
  useEffect(() => { refreshAvailability(); }, [refreshAvailability]);

  const updateCategory = (catId, field, val) =>
    update("hotelCategories", categories.map(c => c.id === catId ? { ...c, [field]: val } : c));

  // Overriding price columns from a picked hotel's room types touches both
  // tableHeaders and every hotel's cols in one go — two sequential
  // updateCategory() calls would each read the same stale `categories`
  // closure and clobber each other.
  const updateCategoryFields = (catId, fields) =>
    update("hotelCategories", categories.map(c => c.id === catId ? { ...c, ...fields } : c));

  const addCategory = () => {
    const newCat = {
      id: uid(),
      label: "Nouvelle formule",
      basePrice: "0",
      tableHeaders: ["Hôtel", "Ville", "Nuits", "★", "Triple", "Double", "Single"],
      hotels: [],
      note: "Tarifs par personne en dirhams – sous réserve de disponibilités",
    };
    update("hotelCategories", [...categories, newCat]);
    setOpenId(newCat.id);
  };

  const removeCategory = (catId) => {
    update("hotelCategories", categories.filter(c => c.id !== catId));
    if (openId === catId) setOpenId(null);
  };

  const moveCategory = (catId, dir) => {
    const idx = categories.findIndex(c => c.id === catId);
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= categories.length) return;
    const arr = [...categories];
    [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
    update("hotelCategories", arr);
  };

  return (
    <Accordion title="Hôtels & Formules" icon={<Hotel size={14} />}>
      <div className="ed-gallery-hint">
        Créez une formule par catégorie d'hôtel (4★, 5★...). Chaque formule a son propre prix, ses hôtels (avec ville et nombre de nuits) et ses colonnes de tarifs.
        Onglet « Par date de départ » : les prix par défaut sont repris pour chaque départ, vous ne changez que ce qui diffère.
      </div>
      {categories.map((cat, idx) => (
        <div key={cat.id} className="ed-formule">
          {categories.length > 1 && (
            <div className="ed-formule-tools">
              <span>Formule {idx + 1} sur {categories.length}</span>
              <button type="button" className="ed-section-move-btn" disabled={idx === 0} onClick={() => moveCategory(cat.id, -1)} aria-label="Monter la formule"><ChevronUp size={14} /></button>
              <button type="button" className="ed-section-move-btn" disabled={idx === categories.length - 1} onClick={() => moveCategory(cat.id, 1)} aria-label="Descendre la formule"><ChevronDown size={14} /></button>
            </div>
          )}
          <HotelCategoryItem
            category={cat}
            tripNights={tripNightsOf(pkg)}
            packageId={packageId}
            isOpen={openId === cat.id}
            onToggle={() => setOpenId(openId === cat.id ? null : cat.id)}
            onUpdate={(field, val) => updateCategory(cat.id, field, val)}
            onUpdateFields={(fields) => updateCategoryFields(cat.id, fields)}
            onRemove={() => removeCategory(cat.id)}
            isOnly={categories.length <= 1}
            departures={pkg.departureDates || []}
            onDeparturesChange={(next) => update("departureDates", next)}
            periods={pkg.pricePeriods || []}
            onPeriodsChange={(next) => update("pricePeriods", next)}
          />
        </div>
      ))}
      <AddBtn label="Ajouter une formule (ex: 5 Étoiles)" onClick={addCategory} />
    </Accordion>
  );
}

// ─── Dates de départ ────────────────────────────────────────────
// Stored as year-less "DD/MM" strings — see marketing/dates.js, which owns
// parsing/formatting so the editor and the public site can't drift apart.
// Calendar-only entry (see PeriodPicker below): day/month <select> pairs
// used to sit here too, but picking blind from two dropdowns with no
// visual sense of the resulting window was the actual complaint — the
// calendar is now the only way in, and it displays the resulting period
// directly on its own trigger instead of leaving two "Jour/Mois"
// placeholders showing until both are picked.
const MONTHS_FULL_FR = [
  "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
  "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
];
const WEEKDAYS_MON_FR = ["L", "M", "M", "J", "V", "S", "D"];

const sameEndpoint = (a, b) => !!a && !!b && a.day === b.day && a.month === b.month;

/**
 * Grid cells for one month view, Monday-first, with greyed leading/trailing
 * days from adjacent months for visual continuity. GRID_REF_YEAR only
 * decides which weekday day 1 falls on for layout — day *counts* per month
 * come from daysInMonth() (marketing/dates.js), which always treats Feb as
 * 28 days, so the grid never offers a 29/02 that parseDDMM would reject.
 */
const GRID_REF_YEAR = 2023;
function monthCells(month) {
  const prevMonth = month === 1 ? 12 : month - 1;
  const nextMonth = month === 12 ? 1 : month + 1;
  const total = daysInMonth(month);
  const prevTotal = daysInMonth(prevMonth);
  const lead = (new Date(GRID_REF_YEAR, month - 1, 1).getDay() + 6) % 7; // Mon-first offset

  const cells = [];
  for (let i = lead - 1; i >= 0; i--) cells.push({ day: prevTotal - i, month: prevMonth, out: true });
  for (let d = 1; d <= total; d++) cells.push({ day: d, month, out: false });
  for (let d = 1; cells.length < 42; d++) cells.push({ day: d, month: nextMonth, out: true });
  return cells;
}

/**
 * Calendar-only period picker — the trigger itself shows the resolved
 * "DD/MM → DD/MM" once both ends are picked (or a placeholder while empty),
 * so the row always reads as a period rather than two blank inputs. First
 * click sets "from", second sets "to" — no chronological guard between them
 * (unlike a real-date range picker), because a "to" earlier than "from" is
 * a legitimate year-wrap window here (e.g. 28/12 → 05/01), exactly what the
 * "reversed" info-warning in DatesEditor already expects rather than
 * rejects.
 */
function PeriodPicker({ from, to, onPick }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => ({ from: parseDDMM(from), to: parseDDMM(to) }));
  const [viewMonth, setViewMonth] = useState(() => parseDDMM(from)?.month || new Date().getMonth() + 1);
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));

  const parsedFrom = parseDDMM(from);
  const parsedTo = parseDDMM(to);
  const hasPeriod = !!(parsedFrom && parsedTo);

  const openPicker = () => {
    setDraft({ from: parsedFrom, to: parsedTo });
    setViewMonth(parsedFrom?.month || new Date().getMonth() + 1);
    setOpen(true);
  };

  const pick = (cell) => {
    const point = { day: cell.day, month: cell.month };
    setDraft((d) => (!d.from || (d.from && d.to) ? { from: point, to: null } : { ...d, to: point }));
  };

  const confirm = () => {
    if (!draft.from || !draft.to) return;
    onPick(formatDDMM(draft.from.day, draft.from.month), formatDDMM(draft.to.day, draft.to.month));
    setOpen(false);
  };

  const cellClass = (cell) => {
    const out = ["ed-cal-day"];
    if (cell.out) out.push("out");
    if (sameEndpoint(cell, draft.from) || sameEndpoint(cell, draft.to)) out.push("edge");
    else if (
      draft.from && draft.to && draft.from.month === draft.to.month && cell.month === draft.from.month &&
      cell.day > Math.min(draft.from.day, draft.to.day) && cell.day < Math.max(draft.from.day, draft.to.day)
    ) out.push("mid");
    return out.join(" ");
  };

  return (
    <div ref={ref} className="ed-cal-trigger-wrap">
      <button
        type="button"
        className={`ed-period-trigger ${hasPeriod ? "" : "empty"}`}
        onClick={() => (open ? setOpen(false) : openPicker())}
      >
        <Calendar size={13} />
        <span>
          {hasPeriod
            ? `${formatDDMM(parsedFrom.day, parsedFrom.month)} → ${formatDDMM(parsedTo.day, parsedTo.month)}`
            : "Sélectionner une période"}
        </span>
      </button>
      {open && (
        <div className="ed-cal-pop">
          <div className="ed-cal-head">
            <button type="button" onClick={() => setViewMonth((m) => (m === 1 ? 12 : m - 1))} aria-label="Mois précédent">‹</button>
            <b>{MONTHS_FULL_FR[viewMonth - 1]}</b>
            <button type="button" onClick={() => setViewMonth((m) => (m === 12 ? 1 : m + 1))} aria-label="Mois suivant">›</button>
          </div>
          <div className="ed-cal-grid">
            {WEEKDAYS_MON_FR.map((w, i) => <span key={i} className="ed-cal-dow">{w}</span>)}
            {monthCells(viewMonth).map((cell, i) => (
              <button key={i} type="button" className={cellClass(cell)} onClick={() => pick(cell)}>
                {cell.day}
              </button>
            ))}
          </div>
          <div className="ed-cal-foot">
            <span className="ed-cal-chip">
              {draft.from ? formatDDMM(draft.from.day, draft.from.month) : "—"}
              {" → "}
              {draft.to ? formatDDMM(draft.to.day, draft.to.month) : "—"}
            </span>
            <div className="ed-cal-actions">
              <button type="button" className="ed-cal-clear" onClick={() => setDraft({ from: null, to: null })}>Effacer</button>
              <button type="button" className="ed-cal-confirm" disabled={!draft.from || !draft.to} onClick={confirm}>Valider</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Opérations d'un départ (application de l'agence : voyage en cours, rentabilité) :
// vols, hôtels par étape, coûts fournisseurs. Volontairement simple : une ligne par élément.
const OPS_HINTS = {
  flights: "Vols du groupe : aller, retour et correspondances. Repris dans l'app de l'équipe (voyage en cours) et dans les documents du client.",
  stays: "Où dort le groupe, ville par ville (un circuit = plusieurs lignes). Choisissez l'hôtel dans le catalogue : l'app montre l'hôtel du jour, avec adresse et téléphone ; les documents du client aussi.",
  supplierCosts: "Ce que l'agence paie pour ce départ : billets, hôtel, guide, bus… « Par voyageur » coché = montant × voyageurs vendus (billet, visa) ; décoché = coût fixe du départ (guide, bus). Sert à la marge, au seuil de rentabilité et aux fournisseurs à payer.",
};

const OPS_LISTS = {
  flights: { label: "Vols", empty: { number: "", route: "", date: "", dep: "", arr: "" }, fields: [["number", "N° de vol", "TK 617"], ["route", "Trajet", "CMN → IST"], ["date", "Date (JJ/MM)", "05/12"], ["dep", "Départ", "10:30"], ["arr", "Arrivée", "16:45"]] },
  stays: { label: "Hôtels par étape", empty: { city: "", hotel: "", from: "", to: "" }, fields: [["city", "Ville", "Istanbul"], ["hotel", "Hôtel", "Hôtel Bosphore"], ["from", "Du (JJ/MM)", "05/12"], ["to", "Au (JJ/MM)", "12/12"]] },
  supplierCosts: { label: "Coûts fournisseurs", empty: { supplier: "", label: "", amount: "", perPax: false, dueDate: "", paidAt: "" }, fields: [["supplier", "Fournisseur", "Hôtel Bosphore"], ["label", "Libellé", "Chambres"], ["amount", "Montant (DH)", "0"], ["perPax", "Par voyageur"], ["dueDate", "Échéance", ""], ["paidAt", "Réglé le", ""]] },
};

function OpsInput({ listKey, field, label, placeholder, item, onValue, width }) {
  const kind = FIELD_KIND[listKey]?.[field];
  const [touched, setTouched] = useState(false);
  const error = kind && touched ? fieldError(kind, item[field]) : null;
  return (
    <input className={`ed-input${error ? " invalid" : ""}`} style={{ width }} aria-label={label} title={error || label}
      aria-invalid={!!error}
      type={field === "amount" ? "number" : field === "dueDate" || field === "paidAt" ? "date" : "text"}
      inputMode={kind === "hhmm" || kind === "ddmm" ? "numeric" : undefined}
      placeholder={placeholder || label} value={item[field] ?? ""}
      onChange={(e) => onValue(field === "amount" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)}
      onBlur={(e) => {
        setTouched(true);
        if (kind) {
          const fixed = normalizeField(kind, e.target.value);
          if (fixed !== e.target.value) onValue(fixed);
        }
      }} />
  );
}

/**
 * Vols, hôtels par étape et coûts fournisseurs d'un départ. Heures HH:MM et dates JJ/MM corrigées
 * à la saisie ; hôtel d'étape choisi dans le catalogue (adresse et téléphone repris dans l'app et
 * les documents du client) ; copie depuis un autre départ, dates décalées.
 */
function DepartureOpsEditor({ d, onChange, others = [], catalog = [], embedded = false }) {
  const count = opsCount(d);
  const Wrap = embedded ? "div" : "details";
  const set = (key, list) => onChange({ [key]: list });
  const sources = others.filter((o) => o.id !== d.id && opsCount(o) > 0);
  const listId = `ed-hotels-${d.id}`;
  const copyFrom = (id) => {
    const src = others.find((o) => String(o.id) === String(id));
    if (!src) return;
    if (count > 0 && !window.confirm(`Remplacer les vols, hôtels et coûts de ce départ par ceux du ${src.from} → ${src.to} (dates décalées) ?`)) return;
    onChange(copyOps(src, src.from, d.from));
    toast.success(`Repris du départ ${src.from} → ${src.to}, dates décalées.`);
  };
  const pickHotel = (list, i, value) => {
    const found = catalog.find((h) => String(h.name || "").trim().toLowerCase() === value.trim().toLowerCase());
    set("stays", list.map((x, n) => {
      if (n !== i) return x;
      if (!found) {
        const rest = { ...x, hotel: value };
        delete rest.hotelId;
        return rest;
      }
      return { ...x, hotel: found.name, hotelId: found.$id, city: x.city || found.city || "" };
    }));
  };
  return (
    <Wrap className={`ed-dates-ops${embedded ? " is-embedded" : ""}`} style={embedded ? undefined : { gridColumn: "1 / -1" }}>
      {!embedded && <summary>Organisation du départ : vols, hôtels et coûts fournisseurs{count ? ` (${count})` : ""}</summary>}
      {sources.length > 0 && (
        <div className="ed-ops-copy">
          <select className="ed-input" value="" aria-label="Copier depuis un autre départ" onChange={(e) => copyFrom(e.target.value)}>
            <option value="">Copier depuis un autre départ…</option>
            {sources.map((o) => <option key={o.id} value={o.id}>{o.from} → {o.to} ({opsCount(o)} élément{opsCount(o) > 1 ? "s" : ""})</option>)}
          </select>
        </div>
      )}
      <datalist id={listId}>
        {catalog.map((h) => <option key={h.$id} value={h.name}>{[h.city, h.stars ? `${h.stars}★` : ""].filter(Boolean).join(" · ")}</option>)}
      </datalist>
      {Object.entries(OPS_LISTS).map(([key, def]) => {
        const list = Array.isArray(d[key]) ? d[key] : [];
        return (
          <div key={key} style={{ margin: "8px 0" }}>
            <div className="ed-dates-label">{def.label}</div>
            <p className="ed-ops-hint">{OPS_HINTS[key]}</p>
            {list.map((item, i) => (
              <div key={i} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", margin: "4px 0" }}>
                {def.fields.map(([f, label, placeholder]) => {
                  if (f === "perPax") {
                    return (
                      <label key={f} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <input type="checkbox" checked={!!item.perPax} onChange={(e) => set(key, list.map((x, n) => (n === i ? { ...x, perPax: e.target.checked } : x)))} />
                        <span>{label}</span>
                      </label>
                    );
                  }
                  if (key === "stays" && f === "hotel") {
                    return (
                      <span key={f} className="ed-ops-hotel">
                        <input className="ed-input" style={{ width: 200 }} list={listId} aria-label="Hôtel (catalogue)" title="Choisissez l'hôtel dans le catalogue"
                          placeholder="Hôtel du catalogue" value={item.hotel ?? ""} onChange={(e) => pickHotel(list, i, e.target.value)} />
                        <span className={`ed-ops-chip ${item.hotelId ? "ok" : "free"}`}>{item.hotelId ? "Catalogue" : "Texte libre"}</span>
                      </span>
                    );
                  }
                  return (
                    <OpsInput key={f} listKey={key} field={f} label={label} placeholder={placeholder} item={item}
                      width={f === "amount" ? 110 : FIELD_KIND[key]?.[f] ? 96 : 140}
                      onValue={(v) => set(key, list.map((x, n) => (n === i ? { ...x, [f]: v } : x)))} />
                  );
                })}
                <RemoveBtn onClick={() => set(key, list.filter((_, n) => n !== i))} />
              </div>
            ))}
            <AddBtn label={`Ajouter (${def.label.toLowerCase()})`} onClick={() => set(key, [...list, { ...def.empty }])} />
          </div>
        );
      })}
    </Wrap>
  );
}

/**
 * Tarifs des hôtels pour un départ (docs/tarifs-par-depart.md) : libellé du
 * départ et supplément (ou réduction) par hôtel et par type de chambre, en DH
 * par personne. Prix affiché = grille (Hôtels & Formules) + supplément de
 * l'hôtel ; le supplément du départ (colonne de la ligne) s'ajoute à tous.
 */
/* ─── Dates de départ : tableau + panneau latéral à onglets ────────────────
   Une ligne par départ (dates, libellé, prix « dès », places, statut,
   organisation) ; le détail s'ouvre dans un panneau à côté du tableau :
   Général, Tarifs hôtels, Organisation, Réservations. Vue « Tarifs » :
   matrice départs × hôtels (lecture ; clic = ouvrir le départ). Actions
   groupées et « Ajouter une série ». Maquette : docs/rapports/dates-depart-editeur.html */
const DEP_TABS = [
  ["gen", "Général"],
  ["ops", "Organisation"],
  ["res", "Réservations"],
];
const RES_STATUS = { pending: "À étudier", confirmed: "Confirmée", paid: "Payée", cancelled: "Annulée", completed: "Terminée", expired: "Expirée", declined: "Refusée" };
const STATUS_CLASS = { incomplete: "warn", closed: "danger", full: "danger", guaranteed: "ok", open: "neutral" };
const MS_DAY = 86_400_000;

/** Prochaines dates (Date) d'un départ et nombre de nuits ; null si incomplet. */
function depPeriod(d) {
  const a = nextOccurrence(d.from);
  const to = parseDDMM(d.to);
  if (!a || !to) return null;
  let b = new Date(a.getFullYear(), to.month - 1, to.day);
  if (b < a) b = new Date(a.getFullYear() + 1, to.month - 1, to.day);
  return { a, b, nights: Math.round((b - a) / MS_DAY) };
}
const fmtDay = (date, opts) => date.toLocaleDateString("fr-FR", opts);
const fmtDh = (n) => `${Number(n).toLocaleString("fr-FR")} DH`;

function SeriesForm({ onCancel, onCreate }) {
  const [f, setF] = useState({ first: "", last: "", everyDays: 7, nights: 7 });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <div className="ed-dep-series" role="group" aria-label="Ajouter une série de départs">
      <div className="ed-dep-series-fields">
        <label>Premier départ<input className="ed-input" placeholder="JJ/MM" value={f.first} onChange={set("first")} /></label>
        <label>Dernier départ<input className="ed-input" placeholder="JJ/MM" value={f.last} onChange={set("last")} /></label>
        <label>Tous les (jours)<input className="ed-input" type="number" min="1" value={f.everyDays} onChange={set("everyDays")} /></label>
        <label>Durée (nuits)<input className="ed-input" type="number" min="1" value={f.nights} onChange={set("nights")} /></label>
      </div>
      <p className="ed-ops-hint">Exemple : du 05/12 au 30/01, tous les 7 jours, 7 nuits → un départ chaque semaine. Les dates déjà présentes sont ignorées.</p>
      <div className="ed-dep-series-actions">
        <button type="button" className="res-btn ghost small" onClick={onCancel}>Annuler</button>
        <button type="button" className="res-btn primary small" onClick={() => onCreate({ ...f, everyDays: Number(f.everyDays), nights: Number(f.nights) })}>Créer les départs</button>
      </div>
    </div>
  );
}

function DatesEditor({ pkg, packageId, update }) {
  const { goToPrices } = useContext(PriceNavContext);
  const dates = useMemo(() => pkg.departureDates || [], [pkg.departureDates]);
  const { hotels: catalog } = useHotels();
  // Dossiers du package : places vendues par départ (un départ vendu ne se supprime ni ne se déplace)
  // et onglet « Réservations ».
  const [resDocs, setResDocs] = useState([]);
  useEffect(() => {
    if (!packageId) return undefined;
    let alive = true;
    db.listAll(Collections.RESERVATIONS, [Query.equal("packageId", packageId)])
      .then((r) => { if (alive) setResDocs(r.documents ?? r ?? []); })
      .catch(() => { /* lecture impossible : pas de garde-fou affiché, l'API contrôle les places */ });
    return () => { alive = false; };
  }, [packageId]);
  const sold = useMemo(() => soldByDeparture(resDocs, packageId), [resDocs, packageId]);
  const soldOf = (d) => sold[normalizeDDMM(d.from)] || 0;

  const [openId, setOpenId] = useState(null);
  const [tab, setTab] = useState("gen");
  const [view, setView] = useState("list");
  const [picked, setPicked] = useState([]);
  const [seriesOpen, setSeriesOpen] = useState(false);

  // Ordre du tableau : prochaine occurrence (dates incomplètes à la fin).
  const sorted = useMemo(
    () => [...dates].sort((x, y) => (nextOccurrence(x.from)?.getTime() ?? Infinity) - (nextOccurrence(y.from)?.getTime() ?? Infinity)),
    [dates]
  );
  const open = dates.find((d) => d.id === openId) || null;
  const openAt = (id, t = "gen") => { setOpenId(id); setTab(t); };

  // Sets from/to together in one update — writing them via two sequential
  // single-field updates would each read the same stale `dates` closure and
  // the second call would silently drop the first's change (the exact bug
  // pattern already fixed elsewhere in this file).
  const updateDateFields = (id, fields) =>
    update("departureDates", dates.map((d) => (d.id === id ? { ...d, ...fields } : d)));
  const updateMany = (ids, fields) =>
    update("departureDates", dates.map((d) => (ids.includes(d.id) ? { ...d, ...fields } : d)));

  const addDate = () => {
    const id = uid();
    update("departureDates", [...dates, { id, from: "", to: "" }]);
    openAt(id, "gen");
  };
  const addSeries = (form) => {
    const list = seriesDates(form, dates.map((d) => normalizeDDMM(d.from)));
    if (!list.length) {
      toast.error("Aucun départ à créer : vérifiez les dates (JJ/MM), l'intervalle et la durée.");
      return;
    }
    update("departureDates", [...dates, ...list.map((x) => ({ id: uid(), ...x }))]);
    toast.success(`${list.length} départ${list.length > 1 ? "s" : ""} ajouté${list.length > 1 ? "s" : ""}.`);
    setSeriesOpen(false);
  };

  // « Appliquer aussi à… » (onglet Tarifs) et actions groupées.
  const removeIds = (ids) => {
    const blocked = dates.filter((d) => ids.includes(d.id) && soldOf(d) > 0);
    if (blocked.length) {
      toast.error(`${blocked.map((d) => `${d.from} → ${d.to}`).join(", ")} : des voyageurs y sont inscrits. Annulez ou déplacez leurs dossiers avant de supprimer.`);
      return;
    }
    if (ids.length > 1 && !window.confirm(`Supprimer ${ids.length} départs ?`)) return;
    update("departureDates", dates.filter((d) => !ids.includes(d.id)));
    setPicked((p) => p.filter((x) => !ids.includes(x)));
    if (ids.includes(openId)) setOpenId(null);
  };
  const rateSources = dates.filter((d) => hotelRatesCount(d) > 0 || String(d.label ?? "").trim());
  const applyRatesFrom = (srcId) => {
    const src = dates.find((d) => String(d.id) === String(srcId));
    if (!src) return;
    const ids = picked.filter((id) => id !== src.id);
    if (!ids.length) return;
    // Départ d'une période tarifaire : ces prix deviennent ses prix propres (la période ne les écrase plus).
    update("departureDates", dates.map((d) => (ids.includes(d.id) ? { ...d, ...copyRates(src), ...(d.periodId ? { periodOwn: true } : {}) } : d)));
    toast.success(`Libellé et tarifs du ${src.from} → ${src.to} appliqués à ${ids.length} départ${ids.length > 1 ? "s" : ""}.`);
  };

  // Panneau : Échap ferme, flèches ← → passent au départ précédent / suivant.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.target.closest?.("input, textarea, select")) return;
      if (e.key === "Escape") setOpenId(null);
      const i = sorted.findIndex((d) => d.id === openId);
      if (e.key === "ArrowRight" && sorted[i + 1]) setOpenId(sorted[i + 1].id);
      if (e.key === "ArrowLeft" && sorted[i - 1]) setOpenId(sorted[i - 1].id);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, openId, sorted]);

  const allPicked = sorted.length > 0 && picked.length === sorted.length;
  const togglePick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const totalSold = dates.reduce((a, d) => a + soldOf(d), 0);
  const matrixCats = (pkg.hotelCategories || [])
    // Circuit : une colonne pour tout le circuit (prix de la formule), pas une par étape.
    .map((cat) => ({ cat, type: primaryRoomType(cat), hotels: priceGroups({ ...cat, hotels: (cat.hotels || []).filter((h) => h?.name || h?.hotelId) }, tripNightsOf(pkg)) }))
    .filter((x) => x.type && x.hotels.length);

  return (
    <Accordion title="Dates de départ" icon={<Calendar size={14} />}>
      <div className="ed-dep">
        <div className="ed-dep-head">
          <p className="ed-dep-count">
            {dates.length} départ{dates.length > 1 ? "s" : ""}
            {totalSold ? ` · ${totalSold} voyageur${totalSold > 1 ? "s" : ""} vendu${totalSold > 1 ? "s" : ""}` : ""}
          </p>
          <div className="ed-dep-actions">
            <button type="button" className="res-btn ghost small" onClick={() => setSeriesOpen((o) => !o)}>Ajouter une série…</button>
            <button type="button" className="res-btn primary small" onClick={addDate}><Plus size={14} /> Ajouter un départ</button>
          </div>
        </div>
        {seriesOpen && <SeriesForm onCancel={() => setSeriesOpen(false)} onCreate={addSeries} />}

        <div className="ed-dep-toolbar">
          <div className="ed-seg" role="group" aria-label="Vue">
            <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>Départs</button>
            <button type="button" aria-pressed={view === "matrix"} onClick={() => setView("matrix")}>Tarifs</button>
          </div>
          {/* Libellé des départs (« Haute saison · Noël ») sur les cartes du site ; toujours sur le devis. */}
          <label className="ed-dep-switch">
            <input type="checkbox" className="ed-switch" checked={!!pkg.showDepartureLabels} onChange={(e) => update("showDepartureLabels", e.target.checked)} />
            <span>Afficher le libellé des départs sur le site</span>
          </label>
        </div>

        {picked.length > 0 && view === "list" && (
          <div className="ed-dep-bulk" role="group" aria-label="Actions sur la sélection">
            <span>{picked.length} départ{picked.length > 1 ? "s" : ""} sélectionné{picked.length > 1 ? "s" : ""}</span>
            <div className="ed-dep-bulk-actions">
              {rateSources.length > 0 && (
                <select className="ed-input" value="" aria-label="Appliquer le libellé et les tarifs d'un départ" onChange={(e) => applyRatesFrom(e.target.value)}>
                  <option value="">Appliquer les tarifs de…</option>
                  {rateSources.map((o) => <option key={o.id} value={o.id}>{o.from} → {o.to}{String(o.label ?? "").trim() ? ` · ${o.label}` : ""}</option>)}
                </select>
              )}
              <button type="button" onClick={() => updateMany(picked, { guaranteed: true })}>Marquer garantis</button>
              <button type="button" onClick={() => updateMany(picked, { closed: true })}>Fermer les ventes</button>
              <button type="button" onClick={() => updateMany(picked, { closed: false })}>Rouvrir</button>
              <button type="button" onClick={() => removeIds(picked)}>Supprimer</button>
              <button type="button" aria-label="Désélectionner" onClick={() => setPicked([])}><X size={14} /></button>
            </div>
          </div>
        )}

        {dates.length === 0 ? (
          <p className="ed-ops-hint">Aucun départ. Ajoutez un départ, ou une série (par exemple un départ chaque semaine).</p>
        ) : view === "list" ? (
          <div className="ed-dep-scroll">
            <table className="ed-dep-table">
              <thead>
                <tr>
                  <th className="ed-dep-check"><input type="checkbox" aria-label="Tout sélectionner" checked={allPicked} onChange={(e) => setPicked(e.target.checked ? sorted.map((d) => d.id) : [])} /></th>
                  <th>Départ</th>
                  <th>Libellé</th>
                  <th>Prix</th>
                  <th>Places</th>
                  <th>Statut</th>
                  <th>Organisation</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((d) => {
                  const per = depPeriod(d);
                  const n = soldOf(d);
                  const cap = d.capacity !== undefined && d.capacity !== null && d.capacity !== "" ? Number(d.capacity) : null;
                  const st = departureStatus(d, n);
                  const from = departureFromPrice(pkg, d);
                  const rates = hotelRatesCount(d);
                  const supp = Number(d.supplement) || 0;
                  const ops = [
                    d.flights?.length ? `${d.flights.length} vol${d.flights.length > 1 ? "s" : ""}` : "",
                    d.stays?.length ? `${d.stays.length} hôtel${d.stays.length > 1 ? "s" : ""}` : "",
                    d.supplierCosts?.length ? `${d.supplierCosts.length} coût${d.supplierCosts.length > 1 ? "s" : ""}` : "",
                  ].filter(Boolean);
                  return (
                    <tr key={d.id} className={d.id === openId ? "is-open" : ""} onClick={() => openAt(d.id)}>
                      <td className="ed-dep-check" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Sélectionner ${d.from || "départ"} → ${d.to || ""}`} checked={picked.includes(d.id)} onChange={() => togglePick(d.id)} />
                      </td>
                      <td>
                        <button type="button" className="ed-dep-open" onClick={(e) => { e.stopPropagation(); openAt(d.id); }}>
                          {per ? `${fmtDay(per.a, { day: "numeric", month: "short" })} → ${fmtDay(per.b, { day: "numeric", month: "short" })}` : `${d.from || "—"} → ${d.to || "—"}`}
                        </button>
                        <small>{per ? `${fmtDay(per.a, { weekday: "short" })} → ${fmtDay(per.b, { weekday: "short" })} · ${per.nights} nuit${per.nights > 1 ? "s" : ""}` : "Dates à compléter"}</small>
                      </td>
                      <td>{String(d.label ?? "").trim() ? <span className="ed-dep-chip season">{d.label}</span> : <span className="ed-dep-muted">—</span>}</td>
                      <td>
                        {from !== null ? <span className="ed-dep-price">dès <b>{fmtDh(from)}</b></span> : <span className="ed-dep-muted">—</span>}
                        <small>{[supp ? `${supp > 0 ? "+" : "−"}${Math.abs(supp).toLocaleString("fr-FR")} départ` : "", rates ? `${rates} hôtel${rates > 1 ? "s" : ""} à prix propre${rates > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ") || "prix par défaut"}</small>
                      </td>
                      <td className="ed-dep-seats">
                        <b>{cap !== null ? `${n} / ${cap}` : n}</b>
                        {cap !== null && cap > 0 ? <span className="ed-dep-bar"><i style={{ width: `${Math.min(100, (n / cap) * 100)}%` }} /></span> : <small>illimité</small>}
                      </td>
                      <td><span className={`ed-dep-chip ${STATUS_CLASS[st.key]}`}>{st.label}</span></td>
                      <td>{ops.length ? <small className="ed-dep-ops">{ops.join(" · ")}</small> : <small className="ed-dep-muted">À compléter</small>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <p className="ed-ops-hint">Prix par personne de chaque hôtel{matrixCats.length ? ` (chambre ${matrixCats[0].type.label})` : ""}, départ par départ ; en couleur, les prix propres au départ (sinon prix par défaut). Vue en lecture seule : cliquez sur une case pour modifier les prix de ce départ dans Hôtels & Formules.</p>
            <div className="ed-dep-scroll">
              <table className="ed-dep-matrix">
                <thead>
                  <tr>
                    <th>Départ</th>
                    <th>Suppl. départ</th>
                    {matrixCats.map(({ cat, hotels }) => hotels.map((g, hi) => (
                      <th key={`${cat.label}-${hi}`}><span>{g.name}</span><small>{cat.label}</small></th>
                    )))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((d) => {
                    const per = depPeriod(d);
                    const supp = Number(d.supplement) || 0;
                    return (
                      <tr key={d.id}>
                        <th scope="row">{per ? `${fmtDay(per.a, { day: "numeric", month: "short" })} → ${fmtDay(per.b, { day: "numeric", month: "short" })}` : `${d.from || "—"} → ${d.to || "—"}`}</th>
                        <td>{supp ? `${supp > 0 ? "+" : "−"}${Math.abs(supp).toLocaleString("fr-FR")}` : "—"}</td>
                        {matrixCats.map(({ cat, hotels, type }) => hotels.map((g, hi) => {
                          const { base, delta: v, price } = groupDeparturePrice(d, cat.label, g.stages, type.label, type.colIdx);
                          return (
                            <td key={`${cat.label}-${hi}`} className={v > 0 ? "up" : v < 0 ? "down" : ""}>
                              <button type="button" aria-label={`Tarifs ${g.name} — ${d.from} → ${d.to}`} title={v ? `${v > 0 ? "+" : "−"}${Math.abs(v).toLocaleString("fr-FR")} DH vs prix par défaut (${base.toLocaleString("fr-FR")})` : "Prix par défaut"} onClick={() => goToPrices(d.id)}>
                                {base > 0 ? price.toLocaleString("fr-FR") : "—"}
                              </button>
                            </td>
                          );
                        }))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {open && (() => {
        const per = depPeriod(open);
        const n = soldOf(open);
        const st = departureStatus(open, n);
        const i = sorted.findIndex((d) => d.id === open.id);
        const from = parseDDMM(open.from);
        const to = parseDDMM(open.to);
        const reversed = from && to && (to.month < from.month || (to.month === from.month && to.day < from.day));
        const dossiers = resDocs.filter((r) => r.packageId === packageId && normalizeDDMM(r.dateFrom) === normalizeDDMM(open.from));
        const counts = { ops: opsCount(open), res: dossiers.length };
        const ownPrices = hotelRatesCount(open);
        return (
          <aside className="ed-dep-drawer" aria-label={`Départ ${open.from} → ${open.to}`}>
            <header className="ed-dep-dw-head">
              <div>
                <h4>{per ? `${fmtDay(per.a, { day: "numeric", month: "short" })} → ${fmtDay(per.b, { day: "numeric", month: "short", year: "numeric" })}` : "Nouveau départ"}</h4>
                <p>
                  {per ? `${fmtDay(per.a, { weekday: "short" })} → ${fmtDay(per.b, { weekday: "short" })} · ${per.nights} nuit${per.nights > 1 ? "s" : ""}` : "Choisissez les dates"}
                  {String(open.label ?? "").trim() && <span className="ed-dep-chip season">{open.label}</span>}
                  <span className={`ed-dep-chip ${STATUS_CLASS[st.key]}`}>{st.label}</span>
                </p>
              </div>
              <div className="ed-dep-dw-nav">
                <button type="button" aria-label="Départ précédent" disabled={i <= 0} onClick={() => setOpenId(sorted[i - 1].id)}><ChevronLeft size={16} /></button>
                <button type="button" aria-label="Départ suivant" disabled={i < 0 || i >= sorted.length - 1} onClick={() => setOpenId(sorted[i + 1].id)}><ChevronLeft size={16} style={{ transform: "scaleX(-1)" }} /></button>
                <button type="button" aria-label="Fermer" onClick={() => setOpenId(null)}><X size={16} /></button>
              </div>
            </header>
            <div className="ed-dep-tabs" role="tablist">
              {DEP_TABS.map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                  {label}{counts[k] ? <span className="ed-dep-count-badge">{counts[k]}</span> : null}
                </button>
              ))}
            </div>
            <div className="ed-dep-dw-body" role="tabpanel">
              {tab === "gen" && (
                <div className="ed-dep-form">
                  <div className="ed-dep-field full">
                    <span className="ed-dep-label">Période (jour/mois, chaque année)</span>
                    <PeriodPicker
                      from={open.from}
                      to={open.to}
                      onPick={(f, t) => {
                        // Les dossiers sont rattachés à la date de départ : la déplacer les détacherait.
                        if (n > 0 && normalizeDDMM(f) !== normalizeDDMM(open.from)) {
                          toast.error(`Ce départ a ${n} voyageur(s) : la date de départ ne peut plus changer. Créez un nouveau départ et déplacez les dossiers.`);
                          return;
                        }
                        updateDateFields(open.id, { from: f, to: t });
                      }}
                    />
                    {(!from || !to) && <small className="ed-dep-warn">Date incomplète : ce départ n'apparaît pas sur le site tant qu'elle n'est pas complète.</small>}
                    {from && to && reversed && <small>La fin précède le début : la période chevauche le changement d'année.</small>}
                  </div>
                  <label className="ed-dep-field full">
                    <span className="ed-dep-label">Libellé du départ (facultatif)</span>
                    <input className="ed-input" maxLength={60} placeholder="Haute saison · Noël" value={String(open.label ?? "")} disabled={!!open.periodId} onChange={(e) => updateDateFields(open.id, { label: e.target.value })} />
                    <small>
                      {open.periodId
                        ? "Donné par la période tarifaire de ce départ (rubrique Périodes tarifaires), avec ses formules et ses prix."
                        : "Sur le devis et la facture ; sur le site si l'option « Afficher le libellé » est activée."}
                    </small>
                  </label>
                  <label className="ed-dep-field">
                    <span className="ed-dep-label">Supplément du départ (DH / pers.)</span>
                    <input className="ed-input" type="number" step="50" placeholder="0" value={open.supplement ?? ""} onChange={(e) => updateDateFields(open.id, { supplement: e.target.value === "" ? undefined : Number(e.target.value) })} />
                    <small>Pour tous les hôtels (vol, haute saison…). Négatif = réduction.</small>
                  </label>
                  <div className="ed-dep-field full ed-dep-prices">
                    <span className="ed-dep-label">Prix des hôtels</span>
                    <div className="ed-dep-prices-row">
                      <span>{ownPrices ? <><b>{ownPrices} hôtel{ownPrices > 1 ? "s" : ""} à prix propres</b> pour ce départ</> : "Prix par défaut des formules"}</span>
                      <button type="button" className="res-btn small" onClick={() => goToPrices(open.id)}>Modifier les prix</button>
                    </div>
                    <small>Les prix par hôtel se gèrent dans Hôtels & Formules › Par date de départ.</small>
                  </div>
                  <label className="ed-dep-field">
                    <span className="ed-dep-label">Places vendables</span>
                    <input className={`ed-input${open.capacity != null && open.capacity !== "" && Number(open.capacity) < n ? " invalid" : ""}`} type="number" min="0" placeholder="illimité" value={open.capacity ?? ""} onChange={(e) => updateDateFields(open.id, { capacity: e.target.value === "" ? undefined : Number(e.target.value) })} />
                    <small>
                      {n > 0 ? `${n} vendue${n > 1 ? "s" : ""}` : "Aucune vendue"}
                      {open.capacity != null && open.capacity !== "" ? ` · ${Math.max(0, Number(open.capacity) - n)} restante${Math.max(0, Number(open.capacity) - n) > 1 ? "s" : ""}` : " · vide = illimité"}
                      {open.capacity != null && open.capacity !== "" && Number(open.capacity) < n ? " — moins de places que de voyageurs vendus" : ""}
                    </small>
                  </label>
                  <div className="ed-dep-field full ed-dep-toggles">
                    <label className="ed-dep-switch">
                      <input type="checkbox" className="ed-switch" checked={!!open.guaranteed} onChange={(e) => updateDateFields(open.id, { guaranteed: e.target.checked })} />
                      <span>Départ garanti</span>
                    </label>
                    <label className="ed-dep-switch">
                      <input type="checkbox" className="ed-switch" checked={!!open.closed} onChange={(e) => updateDateFields(open.id, { closed: e.target.checked })} />
                      <span>Ventes fermées</span>
                    </label>
                  </div>
                  <div className="ed-dep-field full ed-dep-danger">
                    <button type="button" className="res-btn ghost small" onClick={() => removeIds([open.id])}><Trash2 size={14} /> Supprimer ce départ</button>
                  </div>
                </div>
              )}
              {tab === "ops" && (
                <DepartureOpsEditor embedded d={open} others={dates} catalog={catalog} onChange={(fields) => updateDateFields(open.id, fields)} />
              )}
              {tab === "res" && (
                dossiers.length === 0 ? (
                  <p className="ed-ops-hint">Aucun dossier sur ce départ.</p>
                ) : (
                  <>
                    <p className="ed-ops-hint">Dossiers rattachés à ce départ (lecture seule). Un départ vendu ne se supprime pas et sa date de début ne bouge plus.</p>
                    <table className="ed-rates-table">
                      <thead><tr><th>Dossier</th><th>Client</th><th>Voyageurs</th><th>Statut</th><th>Total</th></tr></thead>
                      <tbody>
                        {dossiers.map((r) => (
                          <tr key={r.$id}>
                            <th scope="row"><a href={`/dashboard/reservations?open=${encodeURIComponent(r.$id)}`}>{r.ref || r.$id}</a></th>
                            <td>{r.userName || r.contactName || "—"}</td>
                            <td>{Number(r.totalPax) || 0}</td>
                            <td>{RES_STATUS[r.status] || r.status || "—"}</td>
                            <td>{r.totalEstimate ? fmtDh(r.totalEstimate) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )
              )}
            </div>
            <footer className="ed-dep-dw-foot">Enregistré avec le package (bouton « Enregistrer ») · ← → départ précédent / suivant</footer>
          </aside>
        );
      })()}
    </Accordion>
  );
}

// ─── Périodes tarifaires (Noël, été…) ───────────────────────────
function PeriodsEditor({ pkg, update }) {
  return (
    <Accordion title="Périodes tarifaires" icon={<Calendar size={14} />}>
      <PricePeriods
        periods={pkg.pricePeriods || []}
        categories={pkg.hotelCategories || []}
        departures={pkg.departureDates || []}
        tripNights={tripNightsOf(pkg)}
        onChange={(next) => update("pricePeriods", next)}
      />
    </Accordion>
  );
}

function CancellationEditor({ pkg, update }) {
  const custom = Array.isArray(pkg.cancellationPolicy) && pkg.cancellationPolicy.length > 0;
  const tiers = custom ? pkg.cancellationPolicy : [];
  const setTier = (i, key, value) =>
    update("cancellationPolicy", tiers.map((t, n) => (n === i ? { ...t, [key]: Number(value) || 0 } : t)));

  return (
    <Accordion title="Conditions d'annulation" icon={<Calendar size={14} />}>
      <div className="ed-gallery-hint">
        Par défaut, ce package applique les conditions de la fiche agence (Paramètres → Agence).
        Personnalisez-les ici si ce voyage a ses propres règles (billets non remboursables, haute saison…).
      </div>
      {!custom ? (
        <AddBtn label="Définir des conditions propres à ce package" onClick={() => update("cancellationPolicy", [
          { daysBefore: 30, feePercent: 10 }, { daysBefore: 15, feePercent: 30 }, { daysBefore: 0, feePercent: 100 },
        ])} />
      ) : (
        <>
          {tiers.map((t, i) => (
            <div key={i} className="ed-date-options">
              <label>À partir de (jours avant)<input className="ed-input" type="number" min="0" value={t.daysBefore} onChange={(e) => setTier(i, "daysBefore", e.target.value)} /></label>
              <label>Frais (%)<input className="ed-input" type="number" min="0" max="100" value={t.feePercent} onChange={(e) => setTier(i, "feePercent", e.target.value)} /></label>
              <RemoveBtn onClick={() => update("cancellationPolicy", tiers.filter((_, n) => n !== i))} />
            </div>
          ))}
          <AddBtn label="Ajouter un palier" onClick={() => update("cancellationPolicy", [...tiers, { daysBefore: 0, feePercent: 100 }])} />
          <AddBtn label="Revenir aux conditions de l'agence" onClick={() => update("cancellationPolicy", [])} />
        </>
      )}
    </Accordion>
  );
}

/**
 * Réservation en ligne, propre au voyage (docs/parcours-reservation.md §5, §7) :
 * solde J-x (recopié dans le dossier à la réservation) et pièces exigées par
 * voyageur. Vide = réglages de l'agence.
 */
function BookingRulesEditor({ pkg, update }) {
  return (
    <Accordion title="Réservation en ligne" icon={<Calendar size={14} />}>
      <div className="ed-gallery-hint">
        Par défaut, ce voyage suit la fiche agence (Console → Réservation et paiement). Un champ vide
        reprend le réglage de l'agence.
      </div>
      <div className="ed-field">
        <label className="ed-field-label" htmlFor="ed-deposit">Acompte demandé (% du total)</label>
        <input
          id="ed-deposit"
          className="ed-input"
          type="number"
          min="1"
          max="100"
          placeholder="Réglage de l'agence"
          value={pkg.depositPercent ?? ""}
          onChange={(e) => update("depositPercent", e.target.value === "" ? undefined : Math.min(100, Math.max(1, Math.round(Number(e.target.value) || 1))))}
        />
        <span className="ed-dates-sold">Affiché au client dans son récapitulatif et appliqué à l'échéancier de ses dossiers. 100 % : paiement total à l'acceptation.</span>
      </div>
      <div className="ed-field">
        <label className="ed-field-label" htmlFor="ed-balance-days">Solde exigé avant le départ (jours)</label>
        <input
          id="ed-balance-days"
          className="ed-input"
          type="number"
          min="0"
          placeholder="Réglage de l'agence (15)"
          value={pkg.balanceDaysBeforeDeparture ?? ""}
          onChange={(e) => update("balanceDaysBeforeDeparture", e.target.value === "" ? undefined : Math.max(0, Number(e.target.value) || 0))}
        />
      </div>
      <div className="ed-gallery-hint">Pièces exigées des voyageurs : rubrique « Documents de voyage ».</div>
    </Accordion>
  );
}

/**
 * Chapitre « Documents de voyage » de la fiche, propre au voyage (retour du
 * gérant du 30/11) : pièces exigées par voyageur (contrôlées à la réservation)
 * et informations affichées sous la liste. Vide = fiche agence + textes par défaut.
 */
const DEFAULT_DOC_NOTES = [
  "Passeport valable au moins 6 mois après la date de retour.",
  "Nos conseillers vous indiquent les formalités de visa à jour pour les passeports marocains.",
  "Vous les transmettez en ligne, depuis votre dossier de réservation.",
].join("\n");

function DocumentsEditor({ pkg, update }) {
  const custom = Array.isArray(pkg.requiredDocuments);
  return (
    <Accordion title="Documents de voyage" icon={<FileText size={14} />}>
      <div className="ed-gallery-hint">
        Chapitre « Documents de voyage » de la fiche. Par défaut, ce voyage reprend les pièces de la fiche agence
        (Console → Réservation et paiement) et les informations générales (validité du passeport, visa, envoi en ligne).
      </div>
      <div className="ed-field">
        <span className="ed-field-label">Pièces exigées pour chaque voyageur</span>
        {custom ? (
          <>
            <RequiredDocsEditor idPrefix="ed-docs" inputClass="ed-input" value={pkg.requiredDocuments} onChange={(v) => update("requiredDocuments", v)} />
            <AddBtn label="Revenir aux pièces de l'agence" onClick={() => update("requiredDocuments", undefined)} />
          </>
        ) : (
          <AddBtn label="Définir les pièces de ce voyage" onClick={() => update("requiredDocuments", ["passport"])} />
        )}
        <span className="ed-dates-sold">Demandées à chaque voyageur dans son dossier de réservation.</span>
      </div>
      <div className="ed-field">
        <label className="ed-field-label" htmlFor="ed-docs-notes">Informations affichées (une par ligne)</label>
        <textarea
          id="ed-docs-notes"
          className="ed-input"
          rows={5}
          value={pkg.documentsNotes || ""}
          placeholder={DEFAULT_DOC_NOTES}
          onChange={(e) => update("documentsNotes", e.target.value.trim() ? e.target.value : undefined)}
        />
        <span className="ed-dates-sold">
          Vide : textes par défaut (en grisé). Renseigné : vos lignes les remplacent — visa, carnet de vaccination, autorisation parentale…
        </span>
        {!pkg.documentsNotes && (
          <AddBtn label="Partir des textes par défaut" onClick={() => update("documentsNotes", DEFAULT_DOC_NOTES)} />
        )}
      </div>
    </Accordion>
  );
}

function TabsEditor({ pkg, update }) {
  const updateTab = (id, field, val) =>
    update("tabs", pkg.tabs.map(t => t.id === id ? { ...t, [field]: val } : t));

  return (
    <Accordion title="Onglets & Footer" icon={<Settings size={14} />}>
      {pkg.tabs.map(t => (
        <div key={t.id} className="ed-tab-row">
          <span className="ed-tab-id">{t.id}</span>
          <input
            value={t.label}
            onChange={e => updateTab(t.id, "label", e.target.value)}
            className="ed-tab-input"
          />
        </div>
      ))}
      <div style={{ marginTop: 14 }}>
        <Field label="Bouton CTA" value={pkg.ctaLabel} onChange={v => update("ctaLabel", v)} />
        <Field label="Téléphone 1" value={pkg.phone1} onChange={v => update("phone1", v)} />
        <Field label="Téléphone 2" value={pkg.phone2} onChange={v => update("phone2", v)} />
        <Field label="Site web" value={pkg.website} onChange={v => update("website", v)} />
      </div>
    </Accordion>
  );
}

// ─── Rubriques (colonne de gauche) ─────────────────────────────────
// `id` = titre passé à <Accordion> par chaque éditeur ; `state` donne
// l'indicateur de la colonne : ok (renseigné), warn (à compléter pour que la
// fiche soit vendable), empty (facultatif et vide).
const RUBRIQUES = [
  { id: "En-tête & Hero", state: (d) => (d.heroBg && (d.destination || d.tagline) ? "ok" : "warn") },
  { id: "Galerie d'images", state: (d) => (d.gallery?.length ? "ok" : "empty") },
  { id: "Sections", state: (d) => (d.sections?.length ? "ok" : "empty") },
  { id: "Itinéraire", state: (d) => (d.days?.length ? "ok" : "warn") },
  { id: "Hôtels & Formules", state: (d) => ((d.hotelCategories || []).some((c) => c.hotels?.length) ? "ok" : "warn") },
  { id: "Activités & Sorties", state: (d) => (d.suppliments?.length ? "ok" : "empty") },
  {
    id: "Dates de départ",
    state: (d) => {
      const dates = d.departureDates || [];
      if (!dates.length) return "warn";
      return dates.every((x) => parseDDMM(x.from) && parseDDMM(x.to)) ? "ok" : "warn";
    },
  },
  { id: "Périodes tarifaires", state: (d) => (Array.isArray(d.pricePeriods) && d.pricePeriods.length ? "ok" : "empty") },
  { id: "Conditions d'annulation", state: (d) => (Array.isArray(d.cancellationPolicy) && d.cancellationPolicy.length ? "ok" : "empty") },
  { id: "Réservation en ligne", state: (d) => (d.balanceDaysBeforeDeparture !== undefined || d.depositPercent !== undefined ? "ok" : "empty") },
  { id: "Documents de voyage", state: (d) => (Array.isArray(d.requiredDocuments) || String(d.documentsNotes || "").trim() ? "ok" : "empty") },
  { id: "Onglets & Footer", state: (d) => (d.tabs?.length ? "ok" : "empty") },
];
const STATE_LABEL = { ok: "Renseigné", warn: "À compléter", empty: "Vide (facultatif)" };

function StateMark({ state }) {
  return (
    <span className={`ed-state is-${state}`} title={STATE_LABEL[state]} aria-label={STATE_LABEL[state]}>
      {state === "ok" ? <Check size={11} strokeWidth={2.4} /> : state === "warn" ? "!" : null}
    </span>
  );
}

const PKG_STATUS = {
  active: { label: "Actif", tone: "ok" },
  published: { label: "Publié", tone: "ok" },
  draft: { label: "Brouillon", tone: "muted" },
  archived: { label: "Archivé", tone: "danger" },
};

// « il y a 3 min », « il y a 2 h », « le 19 oct. »
function relativeTime(ts, now) {
  if (!Number.isFinite(ts)) return null;
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return "à l'instant";
  const m = Math.round(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  return `le ${new Date(ts).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`;
}

// ─── Aperçu dans une iframe ────────────────────────────────────────
// Le site public est mobile-first (media queries sur la largeur d'écran) :
// pour voir la vraie mise en page mobile ou bureau dans une colonne étroite,
// la fiche est rendue (portail React, mêmes contextes) dans une iframe de la
// largeur voulue, réduite à l'échelle de la colonne. Les feuilles de style de
// l'application y sont recopiées.
const FRAME_SRC = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="ed-frame-root"></div></body></html>';
const FRAME_BASE_CSS = "html,body{margin:0;background:#fff}.mk-rv{opacity:1!important;transform:none!important}";
const isSheet = (n) => n && (n.nodeName === "STYLE" || (n.nodeName === "LINK" && /stylesheet/i.test(n.rel || "")));

function FramePreview({ width, children }) {
  const boxRef = useRef(null);
  const [frameDoc, setFrameDoc] = useState(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setBox({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Recopie des styles (et suivi des styles injectés plus tard par Vite).
  useEffect(() => {
    if (!frameDoc) return;
    const head = frameDoc.head;
    const sync = () => {
      head.querySelectorAll("[data-ed-copy]").forEach((n) => n.remove());
      document.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => {
        const copy = n.cloneNode(true);
        copy.setAttribute("data-ed-copy", "");
        head.appendChild(copy);
      });
      const base = frameDoc.createElement("style");
      base.setAttribute("data-ed-copy", "");
      base.textContent = FRAME_BASE_CSS;
      head.appendChild(base);
    };
    sync();
    const mo = new MutationObserver((records) => {
      const relevant = records.some((r) =>
        isSheet(r.target) || isSheet(r.target.parentNode) ||
        [...r.addedNodes, ...r.removedNodes].some(isSheet)
      );
      if (relevant) sync();
    });
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [frameDoc]);

  const scale = box.w ? Math.min(1, box.w / width) : 1;
  const offset = Math.max(0, (box.w - width * scale) / 2);
  const mount = frameDoc?.getElementById("ed-frame-root");

  return (
    <div ref={boxRef} className="ed-frame-box">
      <iframe
        title="Aperçu de la fiche"
        className="ed-frame"
        srcDoc={FRAME_SRC}
        onLoad={(e) => setFrameDoc(e.currentTarget.contentDocument)}
        style={{
          width,
          height: box.h ? box.h / scale : "100%",
          transform: `translateX(${offset}px) scale(${scale})`,
        }}
      />
      {mount && createPortal(children, mount)}
    </div>
  );
}

const PREVIEW_PANEL_MIN = 340;
const PREVIEW_PANEL_MAX = 900;
const PREVIEW_PANEL_WIDTH_KEY = "ed-preview-panel-width";
const PREVIEW_PANEL_DEFAULT = 440;
const PREVIEW_WIDTHS = { mobile: 390, desktop: 1280 };

// ─── Main Component ───────────────────────────────────────────────
export default function PackageEditorPage({ pkg, onSave, onClose, onReload }) {

  const { updatePackage } = usePackages();
  const [previewWidth, setPreviewWidth] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(PREVIEW_PANEL_WIDTH_KEY));
      return stored >= PREVIEW_PANEL_MIN && stored <= PREVIEW_PANEL_MAX ? stored : PREVIEW_PANEL_DEFAULT;
    } catch {
      return PREVIEW_PANEL_DEFAULT;
    }
  });

  useEffect(() => {
    try { localStorage.setItem(PREVIEW_PANEL_WIDTH_KEY, String(previewWidth)); } catch { /* stockage indisponible */ }
  }, [previewWidth]);

  const [packages, setPackages] = useState(() => pkg ? [{
    ...pkg.data,
    // Voyage créé sans programme ni onglets (app mobile, recette) : listes vides, l'éditeur s'ouvre.
    days: Array.isArray(pkg.data?.days) ? pkg.data.days : [],
    tabs: Array.isArray(pkg.data?.tabs) ? pkg.data.tabs : [],
    // Lignes d'hôtel sans identifiant (voyages importés ou créés hors de l'éditeur) : l'éditeur
    // retrouve chaque ligne par son id (modifications, panneau des photos) — on leur en donne un.
    ...(Array.isArray(pkg.data?.hotelCategories)
      ? { hotelCategories: pkg.data.hotelCategories.map((c) => ({ ...c, hotels: (c.hotels || []).map((h) => (h.id === undefined || h.id === null || h.id === "" ? { ...h, id: uid() } : h)) })) }
      : {}),
    id: 1,
    paletteId: pkg.data?.paletteId || "orange",
    customTheme: { ...DEFAULT_CUSTOM_THEME, ...(pkg.data?.customTheme || {}) },
  }] : []);
  const [selectedId] = useState(1);
  const [previewMode, setPreviewMode] = useState(false);
  const [previewDevice, setPreviewDevice] = useState("mobile"); // mobile | desktop | source
  // Programme importé (PDF ou image) : affiché dans le panneau de droite pour comparer.
  const source = useMemo(() => sourceOf(pkg), [pkg]);
  const showSource = () => {
    // Écran étroit : pas de panneau à droite, la source s'ouvre dans un onglet.
    if (window.matchMedia?.("(max-width: 1100px)").matches) {
      openSource(source).catch((e) => toast.error(e?.message || "Ouverture de la source impossible."));
      return;
    }
    setPreviewDevice("source");
  };
  const [chatMode] = useState(false);
  const [saveState, setSaveState] = useState("idle");
  const [rubrique, setRubrique] = useState(RUBRIQUES[0].id);
  const [priceFocus, setPriceFocus] = useState(null);
  const priceNav = useMemo(() => ({
    focus: priceFocus,
    goToPrices: (depId) => {
      setPriceFocus({ depId, at: Date.now() });
      setRubrique("Hôtels & Formules");
    },
  }), [priceFocus]);
  // Suivi « modifié / sauvegardé » pour la barre du haut.
  const [version, setVersion] = useState(0);
  const [savedVersion, setSavedVersion] = useState(0);
  const [savedAt, setSavedAt] = useState(() => Date.parse(pkg?.$updatedAt || pkg?.updated_at || ""));
  // Version du voyage sur laquelle l'éditeur travaille ($updatedAt lu, puis celui de chaque
  // sauvegarde) : l'API refuse d'écraser une modification faite ailleurs entre-temps (départ
  // fermé depuis l'app, prix en masse, autre onglet — audit C3).
  const baseUpdatedAt = useRef(pkg?.$updatedAt || null);
  // Sauvegarde et traduction en arrière-plan passent l'une après l'autre (jamais en parallèle).
  const writeChain = useRef(Promise.resolve());
  const serialWrite = useCallback((fn) => {
    const run = writeChain.current.then(fn, fn);
    writeChain.current = run.catch(() => {});
    return run;
  }, []);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const selected = packages.find(p => p.id === selectedId);

  const update = useCallback((field, val) => {
    setPackages(prev => prev.map(p => {
      if (p.id !== selectedId) return p;
      const next = { ...p, [field]: val };
      // Périodes tarifaires : chaque départ d'une période en reprend le libellé, les formules
      // proposées et les prix (sauf prix propres au départ) — services/pricePeriods.js.
      if (field === "departureDates" || field === "pricePeriods") next.departureDates = applyPeriods(next.departureDates, next.pricePeriods);
      return next;
    }));
    setVersion((v) => v + 1);
  }, [selectedId]);

  if (pkg == undefined) return <></>;

  const dirty = version !== savedVersion;
  const status = PKG_STATUS[pkg.status] || PKG_STATUS.draft;
  const savedLabel = relativeTime(savedAt, now);

  const handleSave = async () => {
    setSaveState("saving");
    const savingVersion = version;
    try {
      // Le prix « dès » vit aussi dans la colonne basePrice (site, e-mails, app, catalogue) :
      // les deux copies sont écrites ensemble, comme le fait la mise à jour des prix en masse.
      const price = Number(String(selected.basePrice ?? "").replace(/[^\d.]/g, ""));
      const snapshot = selected;
      const result = await serialWrite(() =>
        updatePackage(pkg.$id, {
          data: JSON.stringify(snapshot),
          ...(Number.isFinite(price) && price > 0 ? { basePrice: price } : {}),
        }, baseUpdatedAt.current ? { expectUpdatedAt: baseUpdatedAt.current } : undefined)
      );
      const savedStamp = result?.$updatedAt || null;
      baseUpdatedAt.current = savedStamp;
      setConflict(false);
      setSaveState("success");
      setSavedVersion(savingVersion);
      setSavedAt(Date.now());
      setNow(Date.now());
      toast.success("Package sauvegardé avec succès !");
      onSave && onSave(result);
      // Traductions EN/AR en arrière-plan (un appel IA par l'API) : écrites seulement si le voyage
      // n'a pas bougé depuis cette sauvegarde — sinon la sauvegarde suivante relance les siennes.
      translationConfigured()
        .then((ok) => (ok ? withTranslations(snapshot) : snapshot))
        .then((next) => {
          if (next === snapshot || !savedStamp || baseUpdatedAt.current !== savedStamp) return;
          return serialWrite(() => {
            if (baseUpdatedAt.current !== savedStamp) return null;
            return updatePackage(pkg.$id, { data: JSON.stringify(next) }, { expectUpdatedAt: savedStamp });
          }).then((r) => {
            if (!r) return;
            if (baseUpdatedAt.current === savedStamp) baseUpdatedAt.current = r.$updatedAt || null;
            // Copie locale à jour des traductions, sans marquer l'éditeur comme modifié.
            setPackages((prev) => prev.map((p) => (p.id === selectedId ? { ...p, i18n: next.i18n } : p)));
            toast.success("Traductions EN/AR mises à jour");
          });
        })
        .catch((e) =>
          toast.warn(isConflict(e)
            ? "Traductions non enregistrées : le voyage a été modifié entre-temps. Elles seront refaites au prochain enregistrement."
            : "Traductions non générées : " + (e?.message || e))
        );
    } catch (error) {
      console.error(error);
      setSaveState("error");
      if (isConflict(error)) {
        setConflict(true);
        toast.error("Ce voyage a été modifié ailleurs depuis l'ouverture de l'éditeur : vos modifications ne sont pas enregistrées.");
      } else {
        toast.error("Une erreur est survenue lors de la sauvegarde.");
      }
    } finally {
      setTimeout(() => setSaveState("idle"), 2200);
    }
  };

  // Conflit : relit le voyage tel qu'il est enregistré et rouvre l'éditeur dessus.
  const reloadFromServer = async () => {
    if (dirty && !window.confirm("Recharger le voyage enregistré ? Vos modifications non sauvegardées seront perdues (notez-les avant).")) return;
    setReloading(true);
    try {
      const fresh = await db.get(Collections.PRODUCTS, pkg.$id);
      if (onReload) onReload(fresh);
      else {
        onSave && onSave(fresh);
        onClose && onClose();
      }
    } catch (e) {
      toast.error("Rechargement impossible : " + (e?.message || e));
      setReloading(false);
    }
  };

  const handleBack = () => {
    if (dirty && !window.confirm("Des modifications ne sont pas sauvegardées. Quitter l'éditeur quand même ?")) return;
    onClose && onClose();
  };

  const openSite = () => {
    window.open(`${window.location.origin}${packagePath(pkg.$id, pkg.title)}`, "_blank", "noopener");
  };

  const preview = selected && <MarketingPackagePreview data={selected} doc={pkg} />;

  return (
    <div className="ed-root">
      {/* ── Barre de l'éditeur ── */}
      <header className="ed-bar">
        <button type="button" className="ed-back" onClick={handleBack} aria-label="Retour aux packages" title="Retour aux packages">
          <ChevronLeft size={17} strokeWidth={1.8} />
        </button>
        <div className="ed-bar-title">
          <span>Packages</span>
          <b title={pkg.title}>{pkg.title || "Package"}</b>
        </div>
        <span className={`ed-pill is-${status.tone}`}>{status.label}</span>
        {selected && <span className="ed-hide-sm"><TranslationTag info={packageTranslation(selected)} /></span>}
        <span className="ed-bar-spacer" />
        <span className={`ed-save-state ${dirty ? "is-dirty" : ""}`} aria-live="polite">
          {dirty
            ? "Modifications non sauvegardées"
            : savedLabel && <><Check size={14} strokeWidth={2} /> Sauvegardé {savedLabel}</>}
        </span>
        <SourceButton brochure={source} className={`ed-btn${previewDevice === "source" ? " is-on" : ""}`} label="Programme source" onOpen={showSource} />
        <button type="button" className="ed-btn ed-only-sm" onClick={() => setPreviewMode(true)} title="Aperçu">
          <Eye size={15} strokeWidth={1.8} /> <span>Aperçu</span>
        </button>
        <button type="button" className="ed-btn ed-hide-sm" onClick={openSite} title="Ouvrir la fiche publiée dans un nouvel onglet">
          <ExternalLink size={15} strokeWidth={1.8} /> <span>Voir sur le site</span>
        </button>
        <button
          type="button"
          disabled={saveState === "saving"}
          onClick={handleSave}
          className={`ed-btn primary ed-save-btn ${saveState}`}
        >
          {saveState === "saving" && (<><span className="ed-save-spinner" /> Enregistrement…</>)}
          {saveState === "success" && (<><Check size={15} /> Sauvegardé</>)}
          {saveState === "error" && (<><X size={15} /> Échec</>)}
          {saveState === "idle" && (<><Save size={15} strokeWidth={1.8} className="ed-only-sm" /> <span className="ed-save-label">Sauvegarder</span></>)}
        </button>
      </header>

      {conflict && (
        <div className="ed-conflict" role="alert">
          <span>
            <b>Ce voyage a été modifié ailleurs</b> (application, mise à jour des prix, autre onglet) depuis l'ouverture de l'éditeur.
            Votre sauvegarde a été refusée pour ne pas écraser ces changements. Notez vos modifications, rechargez le voyage, puis refaites-les.
          </span>
          <button type="button" className="ed-btn primary" onClick={reloadFromServer} disabled={reloading}>
            {reloading ? "Rechargement…" : "Recharger le voyage"}
          </button>
        </div>
      )}

      <div className="ed-body">
        {/* ── Rubriques ── */}
        <nav className="ed-nav" aria-label="Rubriques de la fiche">
          {selected && RUBRIQUES.map((r) => {
            const state = r.state(selected);
            return (
              <button
                key={r.id}
                type="button"
                className={`ed-nav-item ${rubrique === r.id ? "is-active" : ""}`}
                aria-current={rubrique === r.id ? "true" : undefined}
                onClick={() => setRubrique(r.id)}
              >
                <StateMark state={state} />
                <span>{r.id}</span>
              </button>
            );
          })}
        </nav>

        {/* ── Formulaire de la rubrique ── */}
        <main className="ed-main">
          <div className="ed-main-inner">
            {selected && (
              <PriceNavContext.Provider value={priceNav}>
              <RubriqueContext.Provider value={rubrique}>
                <HeroEditor pkg={selected} update={update} />
                <GalleryEditor pkg={selected} update={update} />
                <SectionsEditor pkg={selected} update={update} />
                <DaysEditor pkg={selected} update={update} />
                <HotelsEditor pkg={selected} packageId={pkg.$id} update={update} />
                <SupplimentsCard pkg={selected} update={update} />
                <DatesEditor pkg={selected} packageId={pkg.$id} update={update} />
                <PeriodsEditor pkg={selected} update={update} />
                <CancellationEditor pkg={selected} update={update} />
                <BookingRulesEditor pkg={selected} update={update} />
                <DocumentsEditor pkg={selected} update={update} />
                <TabsEditor pkg={selected} update={update} />
              </RubriqueContext.Provider>
              </PriceNavContext.Provider>
            )}
          </div>
        </main>

        {/* ── Aperçu ── */}
        {!previewMode && (
          <aside className="ed-preview" style={{ "--ed-preview-width": `${previewWidth}px` }}>
            <ResizeHandle
              width={previewWidth}
              setWidth={setPreviewWidth}
              min={PREVIEW_PANEL_MIN}
              max={PREVIEW_PANEL_MAX}
              className="ed-preview-resize"
              dir={-1}
              label="Redimensionner l'aperçu"
            />
            <div className="ed-preview-head">
              <b>{previewDevice === "source" ? "Programme source" : "Aperçu"}</b>
              <div className="ed-seg" role="group" aria-label="Contenu du panneau">
                {[["mobile", "Mobile"], ["desktop", "Bureau"], ...(source ? [["source", "Source"]] : [])].map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={previewDevice === id} className={previewDevice === id ? "is-on" : ""} onClick={() => setPreviewDevice(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {previewDevice !== "source" && (
                <button type="button" className="ed-icon-btn" onClick={() => setPreviewMode(true)} aria-label="Aperçu plein écran" title="Aperçu plein écran">
                  <Maximize2 size={15} strokeWidth={1.8} />
                </button>
              )}
            </div>
            <div className={`ed-preview-stage is-${previewDevice}`}>
              {previewDevice === "source" && source
                ? <SourcePane brochure={source} />
                : <FramePreview width={PREVIEW_WIDTHS[previewDevice] || PREVIEW_WIDTHS.mobile}>{preview}</FramePreview>}
            </div>
          </aside>
        )}
      </div>

      {/* Aperçu plein écran : la fiche rendue à la taille réelle de l'écran. */}
      {previewMode && (
        <div className="ed-preview-panel fullscreen">
          <div className="ed-preview-fullscreen-bar">
            <span className="ed-preview-fullscreen-label">Aperçu plein écran</span>
            <button type="button" className="ed-btn" onClick={() => setPreviewMode(false)}>
              <ChevronLeft size={15} strokeWidth={1.8} /> Retour à l'éditeur
            </button>
          </div>
          <div className="ed-preview-container">{preview}</div>
        </div>
      )}

      {!previewMode && chatMode && selected && (
        <AIAgentPanel pkg={selected} onUpdate={update} />
      )}
    </div>
  );
}
