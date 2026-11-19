import { useState, useEffect, useRef } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { Image as ImageIcon, Pencil, Trash2, Search, Plus, X, ImageOff } from "lucide-react";
import { toast } from "react-toastify";
import { useTravelData } from "../context/TravelDataContext";
import HeroSlidesManager from "../components/HeroSlidesManager";
import ContactImagesManager from "../components/ContactImagesManager";
import EmailNotificationsManager from "../components/EmailNotificationsManager";
import AgencySettingsManager from "../components/AgencySettingsManager";
import IntegrationsManager from "../components/IntegrationsManager";
import PushSettingsManager from "../components/PushSettingsManager";
import { useAuth } from "../context/AuthContext";
import { isAdmin } from "../services/roles";
import { parseHeroSlide } from "../services/heroSlides";
import { emailSettingsFromPackages, EMAIL_TRIGGERS, triggerConfig } from "../services/emailSettings";
import StorageService from "../services/storage";
import { Skeleton } from "../components/skeleton/Skeleton";
import { AdminFormSkeleton, AdminTableSkeleton } from "../components/skeleton/AdminSkeletons";
import "../styles/Analyticsdashboard.css";
import "../styles/TravelCMS.css";

// ─── Rubriques ───────────────────────────────────────────────────────────────
// `custom` : rubrique gérée par son propre composant (réglages stockés dans
// la collection products). Les autres sont des collections simples éditées
// par le tableau générique ci-dessous. `countOf` absent : pas de compteur.
// `adminOnly` : rubrique masquée aux autres rôles (l'API refuse de toute façon).
const SCHEMAS = {
  agency: {
    nav: "Fiche agence", custom: true, dataKey: "packages",
  },
  contact: {
    nav: "Page contact", custom: true, dataKey: "packages",
  },
  hero: {
    nav: "Slides du hero", custom: true, dataKey: "packages",
    countOf: (docs) => (docs || []).filter((d) => parseHeroSlide(d)).length,
  },
  notifications: {
    nav: "Notifications", custom: true, dataKey: "packages",
    countOf: (docs) => {
      const settings = emailSettingsFromPackages(docs);
      return EMAIL_TRIGGERS.filter((t) => triggerConfig(settings, t.key).enabled).length;
    },
  },
  // Clés des services externes : table dédiée de l'API, jamais la collection products.
  integrations: {
    nav: "Intégrations", custom: true, adminOnly: true,
  },
  // Notifications push : tables dédiées de l'API (/v1/push), réglages admin.
  push: {
    nav: "Notifications push", custom: true, adminOnly: true,
  },
  destinations: {
    nav: "Destinations", title: "Destinations", label: "Destination", one: "une destination",
    desc: "Destinations proposées sur le site : recherche, page d'accueil et pied de page.",
    actionsKey: "destinationActions", dataKey: "destinations",
    fields: [
      { key: "emoji", label: "Image", type: "image" },
      { key: "name", label: "Nom", type: "text" },
      { key: "listing", label: "Nombre d'offres (texte affiché)", type: "text" },
      { key: "rating", label: "Note", type: "text" },
      { key: "gradient", label: "Dégradé CSS", type: "text" },
      { key: "status", label: "Statut", type: "select", opts: ["published", "draft"] },
    ],
    cols: [["name", "Destination"], ["listing", "Offres"], ["rating", "Note"], ["status", "Statut"]], nameKey: "name",
  },
  tours: {
    nav: "Circuits", title: "Circuits", label: "Circuit", one: "un circuit",
    desc: "Fiches circuits de la collection « tours ».",
    actionsKey: "tourActions", dataKey: "tours",
    fields: [
      { key: "emoji", label: "Image", type: "image" },
      { key: "name", label: "Nom", type: "text" },
      { key: "loc", label: "Lieu", type: "text" },
      { key: "nights", label: "Durée", type: "text" },
      { key: "price", label: "Prix", type: "text" },
      { key: "offer", label: "Offre", type: "text" },
      { key: "status", label: "Statut", type: "select", opts: ["published", "draft"] },
    ],
    cols: [["name", "Circuit"], ["loc", "Lieu"], ["nights", "Durée"], ["price", "Prix"], ["status", "Statut"]], nameKey: "name",
  },
  adventures: {
    nav: "Aventures", title: "Aventures", label: "Aventure", one: "une aventure",
    desc: "Envies de voyage proposées comme filtres dans la recherche.",
    actionsKey: "adventureActions", dataKey: "adventures",
    fields: [
      { key: "emoji", label: "Image", type: "image" },
      { key: "name", label: "Titre", type: "text" },
      { key: "category", label: "Catégorie", type: "text" },
      { key: "gradient", label: "Dégradé CSS", type: "text" },
      { key: "status", label: "Statut", type: "select", opts: ["published", "draft"] },
    ],
    cols: [["name", "Aventure"], ["category", "Catégorie"], ["status", "Statut"]], nameKey: "name",
  },
  team: {
    nav: "Membres de l'équipe", title: "Membres de l'équipe", label: "Membre", one: "un membre",
    desc: "Membres de l'équipe présentés sur le site (collection « team »).",
    actionsKey: "teamActions", dataKey: "team",
    fields: [
      { key: "emoji", label: "Photo", type: "image" },
      { key: "name", label: "Nom complet", type: "text" },
      { key: "role", label: "Fonction", type: "text" },
      { key: "email", label: "Email", type: "text" },
      { key: "status", label: "Statut", type: "select", opts: ["active", "inactive"] },
    ],
    cols: [["name", "Membre"], ["role", "Fonction"], ["email", "Email"], ["status", "Statut"]], nameKey: "name",
  },
  testimonials: {
    nav: "Témoignages", title: "Témoignages", label: "Témoignage", one: "un témoignage",
    desc: "Avis clients affichés sur la page d'accueil.",
    actionsKey: "testimonialActions", dataKey: "testimonials",
    fields: [
      { key: "emoji", label: "Avatar", type: "image" },
      { key: "name", label: "Nom", type: "text" },
      { key: "role", label: "Rôle / ville", type: "text" },
      { key: "text", label: "Avis", type: "textarea" },
      { key: "rating", label: "Note (1 à 5)", type: "text" },
      { key: "status", label: "Statut", type: "select", opts: ["published", "draft"] },
    ],
    cols: [["name", "Auteur"], ["role", "Rôle"], ["rating", "Note"], ["status", "Statut"]], nameKey: "name",
  },
};

// Navigation des rubriques, groupée comme sur la maquette.
const NAV_GROUPS = [
  { label: "Agence", keys: ["agency", "contact", "team"] },
  { label: "Accueil", keys: ["hero", "destinations", "tours", "adventures", "testimonials"] },
  { label: "Système", keys: ["notifications", "push", "integrations"] },
];

// Libellés et tons des statuts (les valeurs stockées restent en anglais).
const STATUS = {
  published: { label: "Publié", tone: "ok" },
  active: { label: "Actif", tone: "ok" },
  draft: { label: "Brouillon", tone: "muted" },
  inactive: { label: "Inactif", tone: "danger" },
};

const STATUS_OPTION_LABEL = { published: "Publié", draft: "Brouillon", active: "Actif", inactive: "Inactif" };

const PAGE_SIZE = 8;

function StatusPill({ value }) {
  const s = STATUS[value];
  return <span className={`cms-pill ${s?.tone || "muted"}`}>{s?.label || value || "—"}</span>;
}

// ─── Champ image : envoi réel du fichier + aperçu ────────────────────────────
function ImageUploadField({ id, value, onChange }) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploading(true);
      const uploaded = await StorageService.upload(file);
      onChange(StorageService.getView(uploaded.$id));
    } catch (err) {
      console.error(err);
      toast.error("Erreur lors de l'upload de l'image.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div className="cms-image-upload">
      <div
        className={`cms-image-upload-box ${value ? "has-image" : ""} ${uploading ? "uploading" : ""}`}
        style={{ backgroundImage: value ? `url(${value})` : "none" }}
        onClick={() => !uploading && inputRef.current?.click()}
      >
        {uploading ? (
          <span className="cms-image-upload-hint">Envoi en cours…</span>
        ) : value ? (
          <span className="cms-image-upload-overlay">Changer l'image</span>
        ) : (
          <span className="cms-image-upload-hint">
            <ImageIcon size={16} strokeWidth={1.8} /> Choisir une image
          </span>
        )}
        <input id={id} ref={inputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleFile} />
      </div>
      {value && !uploading && (
        <button type="button" className="cms-image-upload-remove" onClick={() => onChange("")}>
          Retirer l'image
        </button>
      )}
    </div>
  );
}

// ─── Modale d'ajout / modification ───────────────────────────────────────────
function FormModal({ schema, record, onSave, onClose }) {
  const [form, setForm] = useState(() => {
    const init = {};
    // Liste : la première option est celle affichée par défaut, c'est donc
    // elle qui doit être enregistrée (et pas une valeur vide).
    schema.fields.forEach((f) => { init[f.key] = record?.[f.key] ?? (f.type === "select" ? f.opts[0] : ""); });
    return init;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const set = (key, val) => setForm((p) => ({ ...p, [key]: val }));

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(form);
    } catch (e) {
      setError(e?.message || "Enregistrement impossible. Réessayez.");
      setSaving(false);
    }
  };

  return (
    <div className="em-modal-backdrop" style={{ alignItems: "center" }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="em-modal cms-form-modal" style={{ maxWidth: 520 }}>
        <div className="em-modal-header">
          <span className="cms-modal-title" style={{ flex: 1 }}>
            {record ? "Modifier" : "Ajouter"} {schema.one}
          </span>
          <button className="em-modal-close" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </div>

        <div className="em-modal-body cms-form">
          {schema.fields.map((f) => (
            <div key={f.key} className="cms-field">
              <label className="cms-field-label" htmlFor={`f_${f.key}`}>{f.label}</label>
              {f.type === "select" ? (
                <select
                  id={`f_${f.key}`}
                  className="cms-input"
                  value={form[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                >
                  {f.opts.map((o) => <option key={o} value={o}>{STATUS_OPTION_LABEL[o] || o}</option>)}
                </select>
              ) : f.type === "textarea" ? (
                <textarea
                  id={`f_${f.key}`}
                  className="cms-input cms-textarea"
                  value={form[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : f.type === "image" ? (
                <ImageUploadField id={`f_${f.key}`} value={form[f.key]} onChange={(val) => set(f.key, val)} />
              ) : (
                <input
                  id={`f_${f.key}`}
                  type={f.type}
                  className="cms-input"
                  value={form[f.key]}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
            </div>
          ))}
        </div>

        {error && <p className="cms-status-bar error" role="alert" style={{ margin: "0 24px 12px" }}>{error}</p>}
        <div className="cms-modal-footer">
          <button className="em-btn-secondary" onClick={onClose} disabled={saving}>Annuler</button>
          <button className="em-primary-btn" onClick={submit} disabled={saving}>{saving ? "Enregistrement…" : "Enregistrer"}</button>
        </div>
      </div>
    </div>
  );
}

// ─── Confirmation de suppression ─────────────────────────────────────────────
function DeleteModal({ onConfirm, onClose, note }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(e?.message || "Suppression impossible. Réessayez.");
      setBusy(false);
    }
  };
  return (
    <div className="em-modal-backdrop" style={{ alignItems: "center" }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="em-confirm">
        <div className="em-confirm-icon"><Trash2 size={22} strokeWidth={1.8} /></div>
        <div className="em-confirm-title">Supprimer cet élément ?</div>
        <p className="em-confirm-text">
          Cette action est irréversible : l'élément sera retiré définitivement de la base.
        </p>
        {note && <p className="em-confirm-text">{note}</p>}
        {error && <p className="cms-status-bar error" role="alert">{error}</p>}
        <div className="em-confirm-actions">
          <button className="em-btn-secondary" onClick={onClose} disabled={busy}>Annuler</button>
          <button className="em-btn-danger" onClick={confirm} disabled={busy}>{busy ? "Suppression…" : "Supprimer"}</button>
        </div>
      </div>
    </div>
  );
}

// ─── Page Paramètres / contenu du site ───────────────────────────────────────
/**
 * `only` : rubriques de cette place — Admin › Marketing › Contenu du site (accueil, page contact,
 * équipe affichée) ou un panneau de la Console (fiche agence, envois d'e-mails, push, clés d'IA).
 * `agencyTabs` : onglets de la fiche agence montrés dans ce panneau.
 */
export default function TravelCMS({ only = null, title = "Contenu du site", subtitle = "Tout ce qui s'affiche sur le site public, rangé par rubrique.", agencyTabs = null }) {
  const ctx = useTravelData();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const canSee = (key) => !!SCHEMAS[key] && (!SCHEMAS[key].adminOnly || admin) && (!only || only.includes(key));
  const firstKey = NAV_GROUPS.flatMap((g) => g.keys).find(canSee) || "agency";
  const [searchParams, setSearchParams] = useSearchParams();
  // Rubrique dans l'URL (?rubrique=notifications) : lien direct depuis Mail Manager.
  const fromUrl = searchParams.get("rubrique");
  const [colState, setColState] = useState(canSee(fromUrl) ? fromUrl : firstKey);
  const col = canSee(colState) ? colState : firstKey;
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [formRecord, setForm] = useState(null);
  const [delId, setDelId] = useState(null);
  const [creating, setCreating] = useState(false);

  // Les rubriques « réglages » initialisent leur formulaire au montage à partir
  // des documents products : on attend la fin du premier chargement pour ne
  // jamais afficher (ni enregistrer) les valeurs par défaut à la place des vraies.
  const sawLoading = useRef(false);
  const [settingsReady, setSettingsReady] = useState(false);
  useEffect(() => {
    if (ctx.loading) sawLoading.current = true;
    else if (sawLoading.current || ctx.packages.length > 0) setSettingsReady(true);
  }, [ctx.loading, ctx.packages.length]);

  const setCol = (key) => {
    setColState(key);
    setSearch("");
    setPage(1);
    const next = new URLSearchParams(searchParams);
    next.set("rubrique", key);
    setSearchParams(next, { replace: true });
  };

  const schema = SCHEMAS[col];
  const data = ctx[schema.dataKey] ?? [];
  const actions = ctx[schema.actionsKey];

  const filtered = schema.custom ? [] : data.filter((r) =>
    (r[schema.nameKey] ?? "").toLowerCase().includes(search.toLowerCase())
  );
  const pages = Math.ceil(filtered.length / PAGE_SIZE) || 1;
  const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  // Premier chargement des collections : squelette du tableau, pas « Aucun élément ».
  const listLoading = ctx.loading || !ctx.ready;

  const handleSave = async (form) => {
    if (creating) await actions.create(form);
    else await actions.update(formRecord.$id, form);
    setForm(null);
  };

  const handleDelete = async () => {
    await actions.remove(delId);
    setDelId(null);
  };

  const openCreate = () => { setCreating(true); setForm({}); };
  const openEdit = (r) => { setCreating(false); setForm(r); };

  const countFor = (s) => (s.countOf ? s.countOf(ctx[s.dataKey]) : s.custom ? null : (ctx[s.dataKey] ?? []).length);

  const renderCustom = () => {
    // Ne dépend pas des documents products : pas d'attente du chargement.
    if (col === "integrations") return <IntegrationsManager />;
    if (col === "push") return <PushSettingsManager />;
    if (!settingsReady) return <AdminFormSkeleton label="Chargement des réglages…" sections={2} />;
    if (col === "agency") return <AgencySettingsManager tabs={agencyTabs} />;
    if (col === "contact") return <ContactImagesManager />;
    if (col === "notifications") return <EmailNotificationsManager />;
    return <HeroSlidesManager />;
  };

  const single = NAV_GROUPS.flatMap((g) => g.keys).filter(canSee).length <= 1;

  // Ancienne rubrique (Paramètres › Omra) : la gestion est dans Catalogue → Omra.
  if (fromUrl === "omra") return <Navigate to="/dashboard/omra" replace />;

  return (
    <div className="cms-root">
      <header className="cms-page-head">
        <div>
          <h1 className="cms-title">{title}</h1>
          {subtitle && <p className="cms-subtitle">{subtitle}</p>}
        </div>
      </header>

      <div className={`cms-shell${single ? " cms-shell-single" : ""}`}>
        {!single && (
        <nav className="cms-sidenav" aria-label="Rubriques">
          {NAV_GROUPS.filter((group) => group.keys.some(canSee)).map((group) => (
            <div key={group.label} className="cms-sidenav-group">
              <div className="cms-sidenav-group-label">{group.label}</div>
              {group.keys.filter(canSee).map((key) => {
                const s = SCHEMAS[key];
                const count = countFor(s);
                return (
                  <button
                    key={key}
                    className={`cms-sidenav-item ${col === key ? "active" : ""}`}
                    aria-current={col === key ? "page" : undefined}
                    onClick={() => setCol(key)}
                  >
                    <span className="cms-sidenav-label">{s.nav}</span>
                    {count !== null && <span className="cms-sidenav-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        )}

        <div className="cms-content">
          {ctx.error && <p className="cms-status-bar error">{ctx.error.message}</p>}

          {schema.custom ? renderCustom() : (
            <section className="cms-section">
              <div className="cms-section-head">
                <div className="cms-section-text">
                  <h2 className="cms-section-title">{schema.title}</h2>
                  <p className="cms-section-desc">{schema.desc}</p>
                </div>
                <div className="cms-section-actions">
                  <button className="em-btn-secondary cms-btn-sm" onClick={openCreate}>
                    <Plus size={15} strokeWidth={1.8} /> Ajouter {schema.one}
                  </button>
                </div>
              </div>

              <div className="cms-card">
                <div className="cms-card-head">
                  <div className="cms-search">
                    <Search size={15} strokeWidth={1.8} />
                    <input
                      placeholder="Rechercher…"
                      value={search}
                      onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                      aria-label={`Rechercher dans ${schema.title.toLowerCase()}`}
                    />
                  </div>
                  <span className="cms-card-meta">
                    {listLoading ? <Skeleton width={64} height={11} /> : `${filtered.length} élément${filtered.length > 1 ? "s" : ""}`}
                  </span>
                </div>

                {slice.length === 0 && listLoading ? (
                  <AdminTableSkeleton rows={6} cols={schema.cols.length + 1} />
                ) : slice.length === 0 ? (
                  <div className="cms-card-empty">
                    {search ? "Aucun résultat pour cette recherche." : "Aucun élément pour l'instant."}
                  </div>
                ) : (
                  <div className="cms-table-wrap">
                    <table className="cms-table">
                      <thead>
                        <tr>
                          <th className="cms-th" style={{ width: 56 }}><span className="sr-only">Image</span></th>
                          {schema.cols.map(([key, label]) => (
                            <th key={key} className="cms-th">{label}</th>
                          ))}
                          <th className="cms-th" style={{ width: 90 }}><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {slice.map((r) => (
                          <tr key={r.$id} className="cms-row">
                            <td className="cms-td" style={{ paddingRight: 4 }}>
                              {r.emoji
                                ? <img src={r.emoji} className="cms-thumb" alt="" onError={(e) => { e.target.style.display = "none"; }} />
                                : <div className="cms-thumb-empty"><ImageOff size={14} strokeWidth={1.8} /></div>}
                            </td>
                            {schema.cols.map(([key], i) => (
                              <td key={key} className={i === 0 ? "cms-td cms-name" : key === "status" ? "cms-td" : "cms-td cms-td-muted"}>
                                {key === "status" ? <StatusPill value={r[key]} /> : r[key] || "—"}
                              </td>
                            ))}
                            <td className="cms-td">
                              <div className="cms-actions">
                                <button className="cms-icon-btn" onClick={() => openEdit(r)} title="Modifier" aria-label="Modifier">
                                  <Pencil size={14} strokeWidth={1.8} />
                                </button>
                                <button className="cms-icon-btn danger" onClick={() => setDelId(r.$id)} title="Supprimer" aria-label="Supprimer">
                                  <Trash2 size={14} strokeWidth={1.8} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {pages > 1 && (
                  <div className="cms-pagination">
                    <span className="cms-pagination-info">
                      {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)} sur {filtered.length}
                    </span>
                    <div style={{ display: "flex", gap: 4 }}>
                      {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
                        <button
                          key={p}
                          className={`cms-page-btn ${p === page ? "active" : ""}`}
                          onClick={() => setPage(p)}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      {formRecord !== null && (
        <FormModal
          schema={schema}
          record={creating ? null : formRecord}
          onSave={handleSave}
          onClose={() => setForm(null)}
        />
      )}
      {delId && (
        <DeleteModal
          note={col === "destinations"
            ? "Partent avec elle : les réglages SEO de sa page, les propositions de l'agent SEO en attente et les posts des réseaux pas encore publiés qui y mènent. Les posts déjà publiés restent en ligne ; leurs liens mènent désormais à la liste des voyages."
            : null}
          onConfirm={handleDelete}
          onClose={() => setDelId(null)}
        />
      )}
    </div>
  );
}
