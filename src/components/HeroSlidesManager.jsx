import { useMemo, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useTravelData } from "../context/TravelDataContext";
import storage from "../services/storage";
import {
  DEFAULT_HERO_SLIDES,
  HERO_KIND,
  parseHeroSlide,
  heroSlideDocumentAttrs,
  slideBg,
  slideCard,
} from "../services/heroSlides";

// Downscale an image blob on a canvas and re-encode as webp before upload —
// the source photos are 4K+ originals, far larger than the hero needs.
async function downscaleToWebp(blob, maxW, quality) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxW / bmp.width);
  const w = Math.round(bmp.width * s);
  const h = Math.round(bmp.height * s);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
  const out = await new Promise((r) => canvas.toBlob(r, "image/webp", quality));
  if (!out) throw new Error("Encodage webp impossible");
  return out;
}

async function uploadImage(blob, filename, maxW, quality) {
  const webp = await downscaleToWebp(blob, maxW, quality);
  const file = new File([webp], filename.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
  const res = await storage.upload(file);
  return { fileId: res.$id, url: String(storage.getView(res.$id)) };
}

const isAuthError = (e) => e?.cause?.code === 401 || e?.cause?.code === 403;

const AUTH_HINT =
  "Écriture refusée par le serveur : connectez-vous au dashboard (compte admin) puis réessayez.";

// ─── Slide form modal ────────────────────────────────────────────────────────
function SlideModal({ slide, onSave, onClose }) {
  const [form, setForm] = useState(() => ({
    name: slide?.name ?? "",
    cardLabel: slide?.cardLabel ?? "",
    description: slide?.description ?? "",
    dots: slide?.dots ?? 4,
    order: slide?.order ?? 1,
    status: slide?.status ?? "published",
    bgFileId: slide?.bgFileId ?? null,
    bgUrl: slide?.bgUrl ?? slide?.bg ?? null,
    cardFileId: slide?.cardFileId ?? null,
    cardUrl: slide?.cardUrl ?? slide?.card ?? null,
  }));
  const [busy, setBusy] = useState(null); // "bg" | "card" | "save"
  const [error, setError] = useState(null);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const pickImage = (kind) => (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(kind);
    setError(null);
    const maxW = kind === "bg" ? 2560 : 1000;
    uploadImage(file, file.name, maxW, kind === "bg" ? 0.82 : 0.85)
      .then(({ fileId, url }) => {
        if (kind === "bg") setForm((p) => ({ ...p, bgFileId: fileId, bgUrl: url }));
        else setForm((p) => ({ ...p, cardFileId: fileId, cardUrl: url }));
      })
      .catch((err) => setError(isAuthError(err) ? AUTH_HINT : err.message))
      .finally(() => setBusy(null));
  };

  const save = async () => {
    if (!form.name.trim()) { setError("Le nom est requis."); return; }
    setBusy("save");
    setError(null);
    try {
      await onSave(form);
      onClose();
    } catch (err) {
      setError(isAuthError(err) ? AUTH_HINT : err.message);
    } finally {
      setBusy(null);
    }
  };

  const imgPicker = ({ kind, url, label }) => (
    <div className="em-field" style={{ flex: 1 }}>
      <label className="em-field-label">{label}</label>
      <label
        style={{
          display: "block", height: 110, borderRadius: 10, overflow: "hidden",
          border: "1px dashed var(--adm-line-strong)", cursor: "pointer", position: "relative",
          background: "var(--adm-surface-2)",
        }}
      >
        {url && <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
        <span
          style={{
            position: "absolute", inset: 0, display: "flex", alignItems: "center",
            justifyContent: "center", fontSize: 12, fontWeight: 600,
            color: url ? "#fff" : "var(--adm-muted)",
            background: url ? "rgba(24,24,27,0.35)" : "transparent",
          }}
        >
          {busy === kind ? "Envoi…" : url ? "Remplacer" : "Choisir une image"}
        </span>
        <input type="file" accept="image/*" hidden onChange={pickImage(kind)} />
      </label>
    </div>
  );

  return (
    <div className="em-modal-backdrop" style={{ alignItems: "center" }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="em-modal" style={{ maxWidth: 640 }}>
        <div className="em-modal-header">
          <span className="cms-modal-title" style={{ flex: 1 }}>
            {slide?.$id ? "Modifier" : "Ajouter"} un slide hero
          </span>
          <button className="em-modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="em-modal-body">
          <div style={{ display: "flex", gap: 12 }}>
            <div className="em-field" style={{ flex: 1 }}>
              <label className="em-field-label">Destination (titre)</label>
              <input className="em-input" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Thailand" />
            </div>
            <div className="em-field" style={{ flex: 1 }}>
              <label className="em-field-label">Libellé de la carte</label>
              <input className="em-input" value={form.cardLabel} onChange={(e) => set("cardLabel", e.target.value)} placeholder="Buddha temple, Thailand" />
            </div>
          </div>

          <div className="em-field">
            <label className="em-field-label">Description</label>
            <textarea className="em-textarea" rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </div>

          <div style={{ display: "flex", gap: 12 }}>
            {imgPicker({ kind: "bg", url: form.bgUrl, label: "Image de fond (paysage)" })}
            {imgPicker({ kind: "card", url: form.cardUrl, label: "Image de la carte (portrait)" })}
          </div>

          <div style={{ display: "flex", gap: 12 }}>
            <div className="em-field" style={{ flex: 1 }}>
              <label className="em-field-label">Ordre</label>
              <input className="em-input" type="number" min={1} value={form.order} onChange={(e) => set("order", Number(e.target.value))} />
            </div>
            <div className="em-field" style={{ flex: 1 }}>
              <label className="em-field-label">Points (1–5)</label>
              <input className="em-input" type="number" min={1} max={5} value={form.dots} onChange={(e) => set("dots", Math.max(1, Math.min(5, Number(e.target.value))))} />
            </div>
            <div className="em-field" style={{ flex: 1 }}>
              <label className="em-field-label">Statut</label>
              <select className="em-select" value={form.status} onChange={(e) => set("status", e.target.value)}>
                <option value="published">Publié</option>
                <option value="draft">Brouillon</option>
              </select>
            </div>
          </div>

          {error && <p className="cms-status-bar error" style={{ margin: "4px 0 0" }}>{error}</p>}
        </div>

        <div className="cms-modal-footer">
          <button className="em-btn-secondary" onClick={onClose}>Annuler</button>
          <button className="em-primary-btn" onClick={save} disabled={busy !== null}>
            {busy === "save" ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Manager ─────────────────────────────────────────────────────────────────
export default function HeroSlidesManager() {
  const { packages, packageActions } = useTravelData();
  const [editing, setEditing] = useState(null);   // slide object | "new"
  const [deleting, setDeleting] = useState(null); // $id
  const [importing, setImporting] = useState(null); // progress string
  const [importError, setImportError] = useState(null);

  const slides = useMemo(
    () =>
      (packages || [])
        .map(parseHeroSlide)
        .filter(Boolean)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [packages]
  );

  const saveSlide = async (form) => {
    if (editing && editing !== "new" && editing.$id) {
      await packageActions.update(editing.$id, {
        data: JSON.stringify({ kind: HERO_KIND, ...form }),
      });
    } else {
      await packageActions.create(heroSlideDocumentAttrs(form));
    }
  };

  const removeSlide = async () => {
    try {
      await packageActions.remove(deleting);
    } finally {
      setDeleting(null);
    }
  };

  const importDefaults = async () => {
    setImportError(null);
    const existing = new Set(slides.map((s) => s.name.toLowerCase()));
    const todo = DEFAULT_HERO_SLIDES.filter((s) => !existing.has(s.name.toLowerCase()));
    if (todo.length === 0) { setImportError("Les 5 slides par défaut existent déjà."); return; }
    try {
      for (let i = 0; i < todo.length; i++) {
        const s = todo[i];
        setImporting(`${s.name} (${i + 1}/${todo.length}) — images…`);
        const bgBlob = await fetch(s.bgLocal).then((r) => { if (!r.ok) throw new Error(`Image locale introuvable : ${s.bgLocal}`); return r.blob(); });
        const cardBlob = await fetch(s.cardLocal).then((r) => { if (!r.ok) throw new Error(`Image locale introuvable : ${s.cardLocal}`); return r.blob(); });
        const bg = await uploadImage(bgBlob, `hero-${s.name}-bg`, 2560, 0.82);
        const card = await uploadImage(cardBlob, `hero-${s.name}-card`, 1000, 0.85);
        setImporting(`${s.name} (${i + 1}/${todo.length}) — document…`);
        const rest = { ...s };
        delete rest.bgLocal;
        delete rest.cardLocal;
        await packageActions.create(
          heroSlideDocumentAttrs({ ...rest, bgFileId: bg.fileId, bgUrl: bg.url, cardFileId: card.fileId, cardUrl: card.url })
        );
      }
    } catch (err) {
      setImportError(isAuthError(err) ? AUTH_HINT : `Import interrompu : ${err.message}`);
    } finally {
      setImporting(null);
    }
  };

  return (
    <div className="cms-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          <h2 className="cms-section-title">Slides du hero</h2>
          <p className="cms-section-desc">
            Grand diaporama de la page d'accueil. Stockés dans la collection <code>products</code> (kind: hero-slide), images dans le stockage de fichiers.
          </p>
        </div>
        <div className="cms-section-actions">
          <button className="em-btn-secondary" onClick={importDefaults} disabled={!!importing}>
            {importing || "Importer les slides par défaut"}
          </button>
          <button className="em-primary-btn" onClick={() => setEditing("new")}>Ajouter un slide</button>
        </div>
      </div>

      {importError && <p className="cms-status-bar error" style={{ margin: 0 }}>{importError}</p>}

      <section className="cms-card">
        <div className="cms-card-head">
          <h3 className="cms-card-title">Slides</h3>
          <span className="cms-card-meta">{slides.length} slide{slides.length > 1 ? "s" : ""}, dans l'ordre d'affichage</span>
        </div>
        {slides.length === 0 ? (
          <div className="cms-card-empty">Aucun slide — importez les slides par défaut ou ajoutez-en un.</div>
        ) : (
          <div className="cms-list">
            {slides.map((s) => (
              <div key={s.$id} className="cms-list-row">
                <span className="cms-list-order">{String(s.order).padStart(2, "0")}</span>
                <img src={slideBg(s)} alt="" className="cms-list-img" />
                <img src={slideCard(s)} alt="" className="cms-list-img portrait" />
                <div className="cms-list-main">
                  <div className="cms-list-title">{s.name}</div>
                  <div className="cms-list-sub">{s.cardLabel} — {s.description}</div>
                </div>
                <span className={`cms-pill ${s.status === "draft" ? "muted" : "ok"}`}>
                  {s.status === "draft" ? "Brouillon" : "Publié"}
                </span>
                <div className="cms-actions">
                  <button className="cms-icon-btn" onClick={() => setEditing(s)} title="Modifier" aria-label="Modifier"><Pencil size={14} strokeWidth={1.8} /></button>
                  <button className="cms-icon-btn danger" onClick={() => setDeleting(s.$id)} title="Supprimer" aria-label="Supprimer"><Trash2 size={14} strokeWidth={1.8} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editing !== null && (
        <SlideModal
          slide={editing === "new" ? null : editing}
          onSave={saveSlide}
          onClose={() => setEditing(null)}
        />
      )}

      {deleting && (
        <div className="em-modal-backdrop" style={{ alignItems: "center" }} onClick={(e) => e.target === e.currentTarget && setDeleting(null)}>
          <div className="em-confirm">
            <div className="em-confirm-icon"><Trash2 size={22} strokeWidth={1.8} /></div>
            <div className="em-confirm-title">Supprimer ce slide ?</div>
            <p className="em-confirm-text">Le slide sera retiré du hero. Les images restent dans le Storage.</p>
            <div className="em-confirm-actions">
              <button className="em-btn-secondary" onClick={() => setDeleting(null)}>Annuler</button>
              <button className="em-btn-danger" onClick={removeSlide}>Supprimer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
