import { useMemo, useState } from "react";
import { useTravelData } from "../context/TravelDataContext";
import {
  contactFromPackages,
  contactDocumentAttrs,
  DEFAULT_OFFICE_IMAGES,
} from "../services/siteContact";

/** Dashboard — Contact tab: the three office photos shown on /contact. */
export default function ContactImagesManager() {
  const { packages, packageActions } = useTravelData();
  const existing = useMemo(() => contactFromPackages(packages), [packages]);
  const [images, setImages] = useState(() => {
    const imgs = existing?.images || [];
    return [0, 1, 2].map((i) => imgs[i] || "");
  });
  // Dernière version enregistrée : base du compteur de modifications et de « Annuler ».
  const [initial, setInitial] = useState(images);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  const set = (i, v) => setImages((prev) => prev.map((x, j) => (j === i ? v : x)));
  const dirtyCount = images.filter((url, i) => url !== initial[i]).length;

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const attrs = contactDocumentAttrs({ images });
      if (existing?.$id) await packageActions.update(existing.$id, attrs);
      else await packageActions.create(attrs);
      setInitial(images);
    } catch (e) {
      setErr(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="cms-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          <h2 className="cms-section-title">Page contact</h2>
          <p className="cms-section-desc">
            Trois photos de l'agence affichées sur la page /contact (URL d'image ou chemin local). Champ vide : image par défaut.
          </p>
        </div>
        <div className="cms-section-actions">
          {dirtyCount > 0 && (
            <span className="cms-dirty">
              {dirtyCount} modification{dirtyCount > 1 ? "s" : ""} non enregistrée{dirtyCount > 1 ? "s" : ""}
            </span>
          )}
          <button className="em-btn-secondary" onClick={() => setImages(initial)} disabled={saving || dirtyCount === 0}>Annuler</button>
          <button className="em-primary-btn" onClick={save} disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </div>
      {err && <p className="cms-status-bar error" style={{ margin: 0 }}>{err}</p>}

      <section className="cms-card">
        <div className="cms-card-head">
          <h3 className="cms-card-title">Photos de l'agence</h3>
        </div>
        <div className="cms-card-body cms-grid">
          {images.map((url, i) => (
            <label key={i} className="cms-field">
              <div className="cms-photo">
                <img
                  src={url?.trim() || DEFAULT_OFFICE_IMAGES[i]}
                  alt={`Bureau ${i + 1}`}
                  onError={(e) => { e.currentTarget.style.opacity = 0.2; }}
                  onLoad={(e) => { e.currentTarget.style.opacity = 1; }}
                />
              </div>
              <span className="cms-field-label">Photo {i + 1}</span>
              <input
                className="cms-input"
                placeholder={DEFAULT_OFFICE_IMAGES[i]}
                value={url}
                onChange={(e) => set(i, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
