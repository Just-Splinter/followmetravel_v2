// Panneau « Photos de l'hôtel et des chambres » du dashboard : ouvert depuis
// une ligne d'hôtel d'une formule (éditeur de voyage) ou depuis le catalogue
// d'hôtels. Les photos sont rangées dans la fiche hôtel du catalogue et
// partagées par tous les voyages qui utilisent cet hôtel (src/services/hotelMedia.js).
// Une ligne de formule non reliée au catalogue est d'abord reliée à une fiche
// existante, ou une fiche est créée à partir de la ligne.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "react-toastify";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Hotel, ImagePlus, Link2, Plus, Search, Star, Trash2, X } from "lucide-react";
import { useHotels } from "../../context/HotelsContext";
import { useAuth } from "../../context/AuthContext";
import { canEditCatalog } from "../../services/roles";
import StorageService from "../../services/storage";
import MediaImg from "../../marketing/MediaImg";
import { CANONICAL_ROOM_TYPES } from "../../services/roomTypes";
import {
  MAX_ALT, MAX_DESCRIPTION, MAX_GALLERY, MAX_ROOM_PHOTOS, UPLOAD_TYPES,
  catalogEntryFromRow, hotelCover, hotelGallery, hotelRoomMedia, linkCandidates, makeCover, mediaPatch, moveItem, photoCount, uploadProblem,
} from "../../services/hotelMedia";
import "./HotelMediaPanel.css";

const ROOM_HINTS = {
  single: "1 personne",
  double: "2 personnes, grand lit",
  twin: "2 personnes, lits séparés",
  triple: "3 personnes",
  quad: "4 personnes",
};

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

/** Échap, focus initial sur la boîte et focus gardé à l'intérieur ; focus rendu à l'ouvreur à la fermeture. */
function useDialog(ref, onEscape) {
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  });
  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.querySelector("[data-autofocus]")?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        escape.current();
      } else if (e.key === "Tab" && ref.current) {
        const items = [...ref.current.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
        if (!items.length) return;
        const [first, last] = [items[0], items[items.length - 1]];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      if (opener && typeof opener.focus === "function") opener.focus();
    };
  }, [ref]);
}

/**
 * @param {object}   props
 * @param {string?}  props.hotelId      fiche du catalogue (null : ligne non reliée)
 * @param {object?}  props.row          ligne de formule { name, city, stars } (création / lien)
 * @param {string[]} props.pricedTypes  types canoniques tarifés par la formule (mis en avant)
 * @param {string}   props.pricedLabel  titre de ces types (catalogue : types de chambre de la fiche)
 * @param {object[]} props.usedIn       voyages qui utilisent l'hôtel ([{ title }]), si connus
 * @param {Function} props.onLink       (doc) => void : la ligne est reliée à cette fiche
 * @param {Function} props.onClose
 */
export default function HotelMediaPanel({ hotelId, row, pricedTypes = [], pricedLabel = "Tarifées dans cette formule", pricedBadge = "Proposée dans cette formule", usedIn, onLink, onClose }) {
  const { hotels, loading } = useHotels();
  const { user } = useAuth() || {};
  const editable = canEditCatalog(user);
  const box = useRef(null);
  const dirtyRef = useRef(false);
  const [linkedId, setLinkedId] = useState(hotelId || null);
  const doc = linkedId ? hotels.find((h) => h.$id === linkedId) : null;

  const requestClose = () => {
    if (dirtyRef.current && !window.confirm("Des photos ou des textes ne sont pas enregistrés. Fermer quand même ?")) return;
    onClose();
  };
  useDialog(box, requestClose);

  const title = doc?.name || row?.name || "Hôtel";
  // Portail : le panneau ne dépend pas de la mise en page (colonnes redimensionnables) de l'écran qui l'ouvre.
  return createPortal(
    <>
      <div className="hm-backdrop" onClick={requestClose} />
      <section ref={box} className="hm-panel" role="dialog" aria-modal="true" aria-labelledby="hm-panel-title">
        <header className="hm-head">
          <div className="hm-head-text">
            <h2 id="hm-panel-title">Photos de l'hôtel et des chambres</h2>
            <span className="hm-head-sub">
              <Hotel size={13} aria-hidden="true" /> {title}
              {(doc?.city || row?.city) && <> · {doc?.city || row?.city}</>}
            </span>
          </div>
          <button type="button" className="hm-icon-btn" onClick={requestClose} aria-label="Fermer" data-autofocus>
            <X size={18} />
          </button>
        </header>

        <p className="hm-shared" role="note">
          <Link2 size={14} aria-hidden="true" />
          <span>
            <b>Partagées avec tous les voyages qui utilisent cet hôtel.</b>{" "}
            Les photos sont rangées dans la fiche hôtel du catalogue, pas dans un voyage.
            {usedIn?.length > 0 && <> Utilisé aujourd'hui dans {usedIn.length} voyage{usedIn.length > 1 ? "s" : ""} : {usedIn.map((u) => u.title).join(", ")}.</>}
          </span>
        </p>

        {!editable ? (
          <div className="hm-body"><p className="hm-empty">Seuls l'administrateur et les conseillers peuvent modifier les photos du catalogue.</p></div>
        ) : !linkedId ? (
          <LinkStep
            row={row}
            hotels={hotels}
            onLinked={(linked) => {
              setLinkedId(linked.$id);
              onLink?.(linked);
            }}
          />
        ) : !doc ? (
          <div className="hm-body">
            <p className="hm-empty" role="status">{loading ? "Chargement de la fiche hôtel…" : "Cette fiche n'existe plus dans le catalogue."}</p>
            {!loading && (
              <button type="button" className="hm-btn" onClick={() => setLinkedId(null)}>Relier à une autre fiche ou la créer</button>
            )}
          </div>
        ) : (
          <MediaEditor key={doc.$id} doc={doc} pricedTypes={pricedTypes} pricedLabel={pricedLabel} pricedBadge={pricedBadge} onDirty={(d) => { dirtyRef.current = d; }} onDone={onClose} />
        )}
      </section>
    </>,
    document.body
  );
}

/* ─── Ligne non reliée : relier à une fiche ou la créer ───────────────── */

function LinkStep({ row, hotels, onLinked }) {
  const { createHotel } = useHotels();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const candidates = useMemo(() => linkCandidates(hotels, row, query).slice(0, 8), [hotels, row, query]);
  const entry = catalogEntryFromRow(row);

  const create = async () => {
    if (!entry.name) return;
    setBusy(true);
    try {
      const doc = await createHotel(entry);
      toast.success(`Fiche « ${doc.name} » créée dans le catalogue.`);
      onLinked(doc);
    } catch (e) {
      toast.error(e.message || "Création de la fiche impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="hm-body">
      <div className="hm-section">
        <h3>Relier cette ligne au catalogue</h3>
        <p className="hm-help">
          Cette ligne d'hôtel n'est pas reliée à une fiche du catalogue : ses photos n'auraient nulle part où être rangées.
          Choisissez la fiche de cet hôtel, ou créez-la à partir de la ligne. Les tarifs de la formule ne changent pas.
        </p>
        <label className="hm-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom ou ville de l'hôtel" aria-label="Rechercher une fiche hôtel" />
        </label>
        {candidates.length > 0 ? (
          <ul className="hm-candidates">
            {candidates.map((h) => (
              <li key={h.$id}>
                <span className="hm-cand-thumb">{hotelCover(h) ? <MediaImg src={hotelCover(h)} sizes="56px" alt="" loading="lazy" /> : <Hotel size={16} aria-hidden="true" />}</span>
                <span className="hm-cand-text">
                  <b>{h.name}</b>
                  <small>{[h.city, Number(h.stars) ? `${h.stars} étoiles` : "", `${photoCount(h)} photo${photoCount(h) > 1 ? "s" : ""}`].filter(Boolean).join(" · ")}</small>
                </span>
                <button type="button" className="hm-btn hm-btn-sm" disabled={busy} onClick={() => onLinked(h)} aria-label={`Relier à ${h.name}`}>
                  Relier
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hm-empty">Aucune fiche ne correspond{query ? ` à « ${query} »` : ""}.</p>
        )}
      </div>
      <div className="hm-section">
        <h3>Ou créer la fiche</h3>
        <p className="hm-help">
          {entry.name
            ? <>Nouvelle fiche « {entry.name} »{entry.city ? `, ${entry.city}` : ""}{entry.stars ? `, ${entry.stars} étoiles` : ""}, reprise de la ligne. Vous pourrez la compléter dans le catalogue d'hôtels.</>
            : "Donnez d'abord un nom à l'hôtel dans la ligne de la formule."}
        </p>
        <button type="button" className="hm-btn hm-btn-primary" disabled={!entry.name || busy} onClick={create}>
          <Plus size={15} aria-hidden="true" /> {busy ? "Création…" : "Créer la fiche et la relier"}
        </button>
      </div>
    </div>
  );
}

/* ─── Photos de l'hôtel et des chambres ───────────────────────────────── */

function useUploader() {
  const [progress, setProgress] = useState(null); // { done, total }
  const upload = async (files, room) => {
    const list = [...files].slice(0, room);
    if (files.length > room) toast.warn(`${files.length - room} photo(s) ignorée(s) : limite atteinte.`);
    const ok = [];
    for (const f of list) {
      const problem = uploadProblem(f);
      if (problem) toast.error(problem);
    }
    const valid = list.filter((f) => !uploadProblem(f));
    if (!valid.length) return ok;
    setProgress({ done: 0, total: valid.length });
    for (const [i, f] of valid.entries()) {
      try {
        const up = await StorageService.upload(f);
        ok.push({ url: StorageService.getView(up.$id), alt: "" });
      } catch (e) {
        toast.error(`« ${f.name} » : envoi impossible (${e.message || "erreur"}).`);
      }
      setProgress({ done: i + 1, total: valid.length });
    }
    setProgress(null);
    return ok;
  };
  return { upload, progress };
}

function MediaEditor({ doc, pricedTypes, pricedLabel, pricedBadge, onDirty, onDone }) {
  const { updateHotel } = useHotels();
  const [gallery, setGallery] = useState(() => hotelGallery(doc));
  const [rooms, setRooms] = useState(() => hotelRoomMedia(doc));
  const [saving, setSaving] = useState(false);
  const { upload, progress } = useUploader();
  const initial = useMemo(() => JSON.stringify(mediaPatch(hotelGallery(doc), hotelRoomMedia(doc))), [doc]);
  const dirty = JSON.stringify(mediaPatch(gallery, rooms)) !== initial;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const addHotelPhotos = async (files) => {
    const added = await upload(files, MAX_GALLERY - gallery.length);
    if (added.length) setGallery((g) => [...g, ...added]);
  };
  const addRoomPhotos = async (key, files) => {
    const added = await upload(files, MAX_ROOM_PHOTOS - rooms[key].photos.length);
    if (added.length) setRooms((r) => ({ ...r, [key]: { ...r[key], photos: [...r[key].photos, ...added] } }));
  };
  const setRoom = (key, patch) => setRooms((r) => ({ ...r, [key]: { ...r[key], ...patch } }));

  const save = async () => {
    setSaving(true);
    try {
      await updateHotel(doc.$id, mediaPatch(gallery, rooms));
      onDirty(false);
      toast.success("Photos enregistrées : elles s'affichent sur tous les voyages qui utilisent cet hôtel.");
      onDone();
    } catch (e) {
      toast.error(e.message || "Enregistrement impossible.");
    } finally {
      setSaving(false);
    }
  };

  const priced = CANONICAL_ROOM_TYPES.filter((rt) => pricedTypes.includes(rt.key));
  const others = CANONICAL_ROOM_TYPES.filter((rt) => !pricedTypes.includes(rt.key));
  const busy = !!progress || saving;

  return (
    <>
      <div className="hm-body">
        <div className="hm-section">
          <div className="hm-section-head">
            <h3>Photos de l'hôtel</h3>
            <span className="hm-count">{gallery.length} / {MAX_GALLERY}</span>
          </div>
          <p className="hm-help">La première photo sert de couverture sur les cartes du site. Glissez les photos ou utilisez les flèches pour changer l'ordre.</p>
          <PhotoGrid
            photos={gallery}
            onChange={setGallery}
            withCover
            withAlt
            label="Photo de l'hôtel"
          />
          <DropZone disabled={busy || gallery.length >= MAX_GALLERY} onFiles={addHotelPhotos} label="Ajouter des photos de l'hôtel" />
        </div>

        <div className="hm-section">
          <div className="hm-section-head">
            <h3>Chambres</h3>
          </div>
          <p className="hm-help">
            Une ligne de description par type (lit, surface, vue) et quelques photos. La première photo d'un type s'affiche à côté de la chambre proposée au client.
          </p>
          {priced.length > 0 && (
            <>
              <h4 className="hm-sub">{pricedLabel}</h4>
              {priced.map((rt) => (
                <RoomEditor key={rt.key} rt={rt} media={rooms[rt.key]} priced={pricedBadge} onChange={(p) => setRoom(rt.key, p)} onFiles={(f) => addRoomPhotos(rt.key, f)} busy={busy} />
              ))}
            </>
          )}
          {priced.length > 0 ? (
            <details className="hm-others">
              <summary>Autres types de chambre de l'hôtel ({others.length})</summary>
              {others.map((rt) => (
                <RoomEditor key={rt.key} rt={rt} media={rooms[rt.key]} onChange={(p) => setRoom(rt.key, p)} onFiles={(f) => addRoomPhotos(rt.key, f)} busy={busy} />
              ))}
            </details>
          ) : (
            others.map((rt) => (
              <RoomEditor key={rt.key} rt={rt} media={rooms[rt.key]} onChange={(p) => setRoom(rt.key, p)} onFiles={(f) => addRoomPhotos(rt.key, f)} busy={busy} />
            ))
          )}
        </div>
      </div>

      <footer className="hm-foot">
        <span className="hm-foot-status" role="status" aria-live="polite">
          {progress ? `Envoi ${progress.done} / ${progress.total}…` : dirty ? "Modifications non enregistrées" : ""}
        </span>
        <button type="button" className="hm-btn" onClick={onDone} disabled={saving}>Annuler</button>
        <button type="button" className="hm-btn hm-btn-primary" onClick={save} disabled={!dirty || busy}>
          {saving ? "Enregistrement…" : "Enregistrer les photos"}
        </button>
      </footer>
    </>
  );
}

function RoomEditor({ rt, media, priced = "", onChange, onFiles, busy }) {
  const id = `hm-room-${rt.key}`;
  return (
    <div className={`hm-room${priced ? " is-priced" : ""}`}>
      <div className="hm-room-head">
        <b>{rt.label}</b>
        <small>{ROOM_HINTS[rt.key]}</small>
        {priced && <span className="hm-badge">{priced}</span>}
        <span className="hm-count">{media.photos.length} / {MAX_ROOM_PHOTOS}</span>
      </div>
      <label className="hm-field" htmlFor={id}>
        <span>Description (une ligne)</span>
        <input
          id={id}
          type="text"
          value={media.description}
          maxLength={MAX_DESCRIPTION}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="Ex. : lit queen, 25 m², vue sur le Bosphore"
        />
      </label>
      <PhotoGrid photos={media.photos} onChange={(photos) => onChange({ photos })} small label={`Photo de la chambre ${rt.label}`} />
      <DropZone small disabled={busy || media.photos.length >= MAX_ROOM_PHOTOS} onFiles={onFiles} label={`Ajouter des photos de la chambre ${rt.label}`} />
    </div>
  );
}

/** Zone d'envoi : bouton (clavier) et dépôt de fichiers. */
function DropZone({ onFiles, disabled, label, small = false }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`hm-drop${small ? " is-small" : ""}${over ? " is-over" : ""}`}
      onDragOver={(e) => {
        if (disabled || ![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (disabled || !e.dataTransfer.files?.length) return;
        e.preventDefault();
        setOver(false);
        onFiles(e.dataTransfer.files);
      }}
    >
      <button type="button" className="hm-btn" disabled={disabled} onClick={() => input.current?.click()}>
        <ImagePlus size={15} aria-hidden="true" /> {label}
      </button>
      {!small && <span className="hm-drop-hint">ou déposez-les ici · JPEG, PNG, WebP, AVIF · 20 Mo max.</span>}
      <input
        ref={input}
        type="file"
        accept={UPLOAD_TYPES.join(",")}
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** Grille de photos : ordre (glisser ou flèches), couverture, texte alternatif, suppression. */
function PhotoGrid({ photos, onChange, withCover = false, withAlt = false, small = false, label }) {
  const [drag, setDrag] = useState(null);
  if (!photos.length) return <p className="hm-empty">Aucune photo pour l'instant.</p>;
  const Prev = small ? ArrowLeft : ArrowUp;
  const Next = small ? ArrowRight : ArrowDown;
  const move = (from, to) => onChange(moveItem(photos, from, to));
  return (
    <ol className={`hm-grid${small ? " is-small" : ""}`}>
      {photos.map((p, i) => (
        <li
          key={p.url}
          className={`hm-tile${drag === i ? " is-drag" : ""}`}
          draggable
          onDragStart={(e) => {
            setDrag(i);
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(i));
          }}
          onDragOver={(e) => {
            if (drag === null) return;
            e.preventDefault();
          }}
          onDrop={(e) => {
            if (drag === null) return;
            e.preventDefault();
            move(drag, i);
            setDrag(null);
          }}
          onDragEnd={() => setDrag(null)}
        >
          <div className="hm-tile-img">
            <MediaImg src={p.url} sizes={small ? "96px" : "200px"} alt={p.alt || `${label} ${i + 1}`} loading="lazy" decoding="async" draggable={false} />
            {withCover && i === 0 && <span className="hm-cover-badge"><Star size={11} aria-hidden="true" /> Couverture</span>}
          </div>
          {withAlt && (
            <input
              className="hm-alt"
              type="text"
              value={p.alt}
              maxLength={MAX_ALT}
              onChange={(e) => onChange(photos.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))}
              placeholder="Texte alternatif (ce que montre la photo)"
              aria-label={`Texte alternatif de la photo ${i + 1}`}
            />
          )}
          <div className="hm-tile-tools">
            <button type="button" className="hm-icon-btn" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Avancer la photo ${i + 1}`}><Prev size={14} /></button>
            <button type="button" className="hm-icon-btn" disabled={i === photos.length - 1} onClick={() => move(i, i + 1)} aria-label={`Reculer la photo ${i + 1}`}><Next size={14} /></button>
            {withCover && i > 0 && (
              <button type="button" className="hm-link-btn" onClick={() => onChange(makeCover(photos, i))}>Mettre en couverture</button>
            )}
            <span className="hm-spacer" />
            <button
              type="button"
              className="hm-icon-btn is-danger"
              onClick={() => onChange(photos.filter((_, j) => j !== i))}
              aria-label={`Retirer la photo ${i + 1}`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Vignette + nombre de photos d'une fiche (ligne de formule, carte du catalogue). */
export function HotelMediaSummary({ doc, linked = !!doc }) {
  const cover = doc ? hotelCover(doc) : "";
  const n = doc ? photoCount(doc) : 0;
  return (
    <span className="hm-summary">
      <span className="hm-summary-thumb">{cover ? <MediaImg src={cover} sizes="48px" alt="" loading="lazy" /> : <Hotel size={14} aria-hidden="true" />}</span>
      <span className="hm-summary-text">{!linked ? "Non relié au catalogue" : !doc ? "Fiche hôtel introuvable" : n ? `${n} photo${n > 1 ? "s" : ""}` : "Aucune photo"}</span>
    </span>
  );
}
