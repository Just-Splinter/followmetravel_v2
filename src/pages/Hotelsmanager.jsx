import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import {
  Hotel, MapPin, Star, Plus, Trash2, Search, Save, X, Image as ImageIcon, MoreHorizontal, Eye,
} from "lucide-react";
import { useHotels, parseHotelRoomTypes } from "../context/HotelsContext";
import StorageService from "../services/storage";
import { ROOM_TYPES, canonicalRoomType } from "../services/roomTypes";
import { hotelCover, photoCount } from "../services/hotelMedia";
import HotelMediaPanel, { HotelMediaSummary } from "../components/hotelMedia/HotelMediaPanel";
import { loadHotelUsage, propagateHotel } from "../services/hotelUsage";
import { ADM } from "../styles/adminTokens";
import { useDetailModal } from "../services/detailModal";
import { useClickOutside } from "../components/ClickOutSide";
import { Skeleton } from "../components/skeleton/Skeleton";
import { AdminCardsSkeleton } from "../components/skeleton/AdminSkeletons";
import s from "../styles/Hotels.module.css";
import useMenuPlacement from "../components/useMenuPlacement";

// Couleurs du design system admin (styles/adminTokens.js).
const T = {
  primary: ADM.primary,
  accent: ADM.brand,
  gray: ADM.muted,
  lightGray: ADM.surface2,
};

// Teinte de repli quand l'hôtel n'a pas d'image (stable par hôtel).
const TINTS = ["#FDE7D3", "#EDE5FF", "#DCF5E8", "#E0EAFF", "#F4F4F5", "#FDE2E2"];
const tintFor = (id) => {
  let h = 0;
  for (const c of String(id || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
};

const STAR_CHIPS = [0, 5, 4, 3];

// ─── Star Rating (formulaire) ───────────────────────────────────────────────
const StarRating = ({ rating, maxStars = 5, size = 16, interactive = false, onRate }) => {
  const [hover, setHover] = useState(0);
  return (
    <div style={{ display: "flex", gap: 2 }}>
      {Array.from({ length: maxStars }).map((_, i) => {
        const starValue = i + 1;
        const filled = interactive ? (hover || rating) >= starValue : rating >= starValue;
        return (
          <Star
            key={i}
            size={size}
            onClick={() => interactive && onRate && onRate(starValue)}
            onMouseEnter={() => interactive && setHover(starValue)}
            onMouseLeave={() => interactive && setHover(0)}
            aria-label={interactive ? `${starValue} étoile${starValue > 1 ? "s" : ""}` : undefined}
            style={{
              cursor: interactive ? "pointer" : "default",
              fill: filled ? "#f59e0b" : "none",
              stroke: filled ? "#f59e0b" : ADM.lineStrong,
              transition: "all 0.2s",
            }}
          />
        );
      })}
    </div>
  );
};

// ─── Modal ──────────────────────────────────────────────────────────────────
const Modal = ({ isOpen, onClose, title, children }) => {
  if (!isOpen) return null;
  return (
    <div
      style={{
        position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: "rgba(24,24,27,0.4)", display: "flex",
        alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 20,
      }}
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: "#fff", borderRadius: 12, width: "100%", maxWidth: 560,
          maxHeight: "90vh", overflow: "auto", border: `1px solid ${ADM.line}`, boxShadow: "0 20px 50px rgba(24,24,27,0.18)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="adm-modal-header" style={{ padding: "18px 24px", borderBottom: `1px solid ${ADM.line}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: ADM.ink }}>{title}</h3>
          <button onClick={onClose} aria-label="Fermer" style={{ background: "none", border: "none", cursor: "pointer", padding: 4, borderRadius: 6, color: T.gray }}>
            <X size={18} />
          </button>
        </div>
        <div style={{ padding: 24 }}>{children}</div>
      </div>
    </div>
  );
};

// ─── Main component ─────────────────────────────────────────────────────────
export default function HotelManager() {
  const { hotels, loading, createHotel, updateHotel, deleteHotel } = useHotels();
  const [searchTerm, setSearchTerm] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [starsFilter, setStarsFilter] = useState(0); // 0 = toutes catégories
  const [modalMode, setModalMode] = useState(null); // null | "create" | "edit"
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  // Fiche dont le panneau « Photos de l'hôtel et des chambres » est ouvert.
  const [mediaFor, setMediaFor] = useState(null);
  // Packages qui utilisent chaque hôtel (lignes de formule reliées au catalogue).
  const [usage, setUsage] = useState({ products: [], usage: {} });
  const [usageLoaded, setUsageLoaded] = useState(false);
  const refreshUsage = useCallback(
    () => loadHotelUsage().then((u) => { setUsage(u); setUsageLoaded(true); }).catch(() => {}),
    []
  );
  useEffect(() => {
    refreshUsage();
  }, [refreshUsage]);

  const openCreate = () => { setEditing({ name: "", city: "", address: "", phone: "", stars: 3, image: "", roomTypes: [] }); setModalMode("create"); };
  const openEdit = (h) => { setEditing({ ...h, roomTypes: parseHotelRoomTypes(h.rooms) }); setModalMode("edit"); };
  const close = () => { setModalMode(null); setEditing(null); };

  // Liens entrants : bouton « Nouvel hôtel » de la barre du haut (?new=1) et
  // palette ⌘K (?q=<texte>). Appliqués une fois puis retirés de l'URL.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const q = searchParams.get("q");
    const wantsNew = searchParams.get("new") === "1";
    if (q === null && !wantsNew) return;
    /* eslint-disable react-hooks/set-state-in-effect -- état dérivé d'un lien entrant, appliqué une fois */
    if (q !== null) setSearchTerm(q);
    if (wantsNew) {
      setEditing({ name: "", city: "", address: "", stars: 3, image: "", roomTypes: [] });
      setModalMode("create");
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    setSearchParams((p) => { p.delete("q"); p.delete("new"); return p; }, { replace: true });
  }, [searchParams, setSearchParams]);

  const cities = useMemo(
    () => [...new Set(hotels.map((h) => h.city).filter(Boolean))].sort(),
    [hotels]
  );

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return hotels.filter((h) => {
      const matchesSearch = !q || [h.name, h.city, h.address].some((v) => v?.toLowerCase().includes(q));
      const matchesCity = !cityFilter || h.city === cityFilter;
      const matchesStars = !starsFilter || Number(h.stars || 0) === starsFilter;
      return matchesSearch && matchesCity && matchesStars;
    });
  }, [hotels, searchTerm, cityFilter, starsFilter]);

  const stats = useMemo(() => {
    const rated = hotels.filter((h) => Number(h.stars) > 0);
    return {
      total: hotels.length,
      noPhoto: hotels.filter((h) => !hotelCover(h)).length,
      cities: cities.length,
      rated: rated.length,
      avgStars: rated.length ? rated.reduce((a, h) => a + Number(h.stars), 0) / rated.length : 0,
      unused: hotels.filter((h) => !(usage.usage[h.$id] || []).length).length,
    };
  }, [hotels, cities, usage]);

  const save = async () => {
    if (!editing.name?.trim() || !editing.city?.trim()) {
      toast.error("Nom et ville sont requis.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: editing.name.trim(),
        city: editing.city.trim(),
        address: editing.address || "",
        // Téléphone de la réception : app (voyage en cours) et documents du client.
        phone: String(editing.phone || "").trim(),
        stars: Number(editing.stars) || 0,
        // Photos : la photo choisie à la création devient la couverture de la galerie ;
        // ensuite elles se gèrent dans le panneau « Photos de l'hôtel et des chambres ».
        ...(modalMode === "create" ? { image: editing.image || "", gallery: editing.image ? [{ url: editing.image }] : [] } : {}),
        rooms: JSON.stringify(
          (editing.roomTypes || [])
            .map((r) => ({ type: r.type?.trim(), price: Number(r.price) || 0 }))
            .filter((r) => r.type)
        ),
      };
      if (modalMode === "create") {
        await createHotel(payload);
        toast.success("Hôtel ajouté.");
      } else {
        await updateHotel(editing.$id, payload);
        toast.success("Hôtel mis à jour.");
        // Nom / ville / étoiles modifiés : proposer de les reporter dans les
        // packages qui affichent cet hôtel (leurs tarifs ne bougent pas).
        const used = usage.usage[editing.$id] || [];
        const before = hotels.find((h) => h.$id === editing.$id) || {};
        const identityChanged = before.name !== payload.name || before.city !== payload.city || Number(before.stars) !== payload.stars;
        if (used.length && identityChanged && window.confirm(
          `Cet hôtel est utilisé dans ${used.length} package(s) : ${used.map((u) => u.title).join(", ")}.\n` +
          "Reporter le nouveau nom, la ville et les étoiles dans ces packages ? (les tarifs ne changent pas)"
        )) {
          const n = await propagateHotel(usage.products, { $id: editing.$id, ...payload });
          toast.success(`${n} package(s) mis à jour.`);
          refreshUsage();
        }
      }
      close();
    } catch (err) {
      toast.error(err.message || "Erreur lors de l'enregistrement.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (h) => {
    const used = usage.usage[h.$id] || [];
    const warning = used.length
      ? `\n\nUtilisé dans ${used.length} package(s) : ${used.map((u) => u.title).join(", ")}.\nCes packages garderont le nom de l'hôtel en texte libre, mais perdront le suivi des chambres.`
      : "";
    if (!window.confirm(`Supprimer "${h.name}" ?${warning}`)) return;
    try {
      await deleteHotel(h.$id);
      toast.success("Hôtel supprimé.");
    } catch (err) {
      toast.error(err.message || "Erreur lors de la suppression.");
    }
  };

  const hasFilters = !!(searchTerm || cityFilter || starsFilter);

  return (
    <div className={s.root}>
      <div>
        <h1 className={s.h1}>Gestion hôtelière</h1>
        <p className={s.sub}>
          Catalogue partagé : les hôtels sont réutilisés dans les formules des packages et dans les réservations.
        </p>
      </div>

      <div className={s.kpis}>
        <Kpi label="Hôtels" value={stats.total} help={stats.noPhoto ? `${stats.noPhoto} sans photo` : "Tous avec photo"} />
        <Kpi label="Villes" value={stats.cities} help="où le catalogue a un hôtel" />
        <Kpi
          label="Catégorie moyenne"
          value={stats.rated ? <>{stats.avgStars.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} <span className={s.kpiStar}>★</span></> : "—"}
          help={`sur ${stats.rated} hôtel${stats.rated > 1 ? "s" : ""} classé${stats.rated > 1 ? "s" : ""}`}
        />
        <Kpi label="Non utilisés" value={usageLoaded ? stats.unused : <Skeleton width={36} height={22} />} help="dans aucune formule" />
      </div>

      <div className={s.filterBar}>
        <label className={s.search}>
          <Search size={15} strokeWidth={1.8} aria-hidden="true" />
          <input
            type="search"
            aria-label="Rechercher un hôtel"
            placeholder="Nom, ville, adresse…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          {searchTerm && (
            <button type="button" className={s.searchClear} onClick={() => setSearchTerm("")} aria-label="Effacer la recherche">
              <X size={13} />
            </button>
          )}
        </label>
        <div className={s.chips} role="group" aria-label="Catégorie">
          {STAR_CHIPS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={starsFilter === n}
              className={`${s.chip} ${starsFilter === n ? s.chipOn : ""}`}
              onClick={() => setStarsFilter(n)}
            >
              {n ? `${n} ★` : "Tous"}
            </button>
          ))}
        </div>
        <span className={s.spacer} />
        <label className={s.cityField}>
          Ville
          <select className={s.citySelect} value={cityFilter} onChange={(e) => setCityFilter(e.target.value)}>
            <option value="">Toutes</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </label>
      </div>

      {loading && !hotels.length ? (
        <AdminCardsSkeleton label="Chargement des hôtels…" count={8} />
      ) : filtered.length === 0 ? (
        <div className={s.state}>
          <Hotel size={22} strokeWidth={1.6} />
          <b>{hotels.length === 0 ? "Aucun hôtel dans le catalogue pour l'instant." : "Aucun hôtel ne correspond à ces filtres."}</b>
          {hotels.length === 0 ? (
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={openCreate}>
              <Plus size={15} /> Ajouter le premier hôtel
            </button>
          ) : hasFilters && (
            <button type="button" className={s.btn} onClick={() => { setSearchTerm(""); setCityFilter(""); setStarsFilter(0); }}>
              Réinitialiser les filtres
            </button>
          )}
        </div>
      ) : (
        <div className={s.grid}>
          {filtered.map((h) => (
            <HotelCard key={h.$id} hotel={h} usedIn={usage.usage[h.$id] || []} usageLoaded={usageLoaded} onEdit={() => openEdit(h)} onPhotos={() => setMediaFor(h.$id)} onDelete={() => remove(h)} />
          ))}
        </div>
      )}

      <Modal isOpen={!!modalMode} onClose={close} title={modalMode === "create" ? "Nouvel hôtel" : editing?.name || "Hôtel"}>
        {editing && (
          <HotelForm
            hotel={editing}
            creating={modalMode === "create"}
            catalogDoc={modalMode === "edit" ? hotels.find((h) => h.$id === editing.$id) : null}
            onPhotos={() => setMediaFor(editing.$id)}
            onChange={setEditing}
            onSave={save}
            onCancel={close}
            saving={saving}
          />
        )}
      </Modal>

      {mediaFor && (
        <HotelMediaPanel
          hotelId={mediaFor}
          pricedTypes={catalogRoomKeys(hotels.find((h) => h.$id === mediaFor))}
          pricedLabel="Types de chambre de la fiche"
          pricedBadge="Dans la fiche"
          usedIn={usage.usage[mediaFor] || []}
          onClose={() => setMediaFor(null)}
        />
      )}
    </div>
  );
}

/** Types canoniques des chambres de la fiche (types et prix par défaut) : mis en avant dans le panneau photos. */
function catalogRoomKeys(doc) {
  return [...new Set(parseHotelRoomTypes(doc?.rooms).map((r) => canonicalRoomType(r.type)).filter(Boolean))];
}

// ─── KPI ────────────────────────────────────────────────────────────────────
function Kpi({ label, value, help }) {
  return (
    <div className={s.kpi}>
      <span className={s.kpiLabel}>{label}</span>
      <b className={s.kpiValue}>{value}</b>
      {help && <span className={s.kpiHelp}>{help}</span>}
    </div>
  );
}

// ─── Hotel Card ─────────────────────────────────────────────────────────────
function HotelCard({ hotel, usedIn, usageLoaded, onEdit, onPhotos, onDelete }) {
  const { openPackage, openHotel } = useDetailModal();
  const roomTypes = parseHotelRoomTypes(hotel.rooms);
  const stars = Number(hotel.stars) || 0;
  const cover = hotelCover(hotel);
  const photos = photoCount(hotel);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useClickOutside(menuRef, () => setMenuOpen(false));
  const menuListRef = useRef(null);
  useMenuPlacement(menuListRef, menuOpen);

  return (
    <article className={s.card}>
      <div
        className={s.media}
        style={cover ? { backgroundImage: `url(${cover})` } : { background: tintFor(hotel.$id) }}
      >
        {!cover && <span className={s.initial} aria-hidden="true">{(hotel.name || "?").trim().charAt(0).toUpperCase()}</span>}
        {stars > 0 && <span className={s.stars} aria-label={`${stars} étoile${stars > 1 ? "s" : ""}`}>{"★".repeat(stars)}</span>}
        <span className={s.photoBadge}>{photos ? `${photos} photo${photos > 1 ? "s" : ""}` : "Sans photo"}</span>
      </div>

      <div className={s.body}>
        <button type="button" className={s.name} onClick={() => openHotel(hotel.$id)}>{hotel.name}</button>
        <span className={s.place}><MapPin size={13} strokeWidth={1.8} aria-hidden="true" /> {hotel.city || "Ville non renseignée"}</span>
        {hotel.address && <span className={s.info}>{hotel.address}</span>}
        {roomTypes.length > 0 && (
          <span className={s.types}>{roomTypes.length} type{roomTypes.length > 1 ? "s" : ""} de chambre avec tarifs par défaut</span>
        )}
        {usedIn.length > 0 && (
          <div className={s.offers}>
            {usedIn.map((u) => (
              <button
                key={u.packageId}
                type="button"
                className={s.offer}
                onClick={() => openPackage(u.packageId)}
                title={u.formules.length ? `Formule(s) : ${u.formules.join(", ")}` : u.title}
              >
                {u.title}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={s.foot}>
        <button type="button" onClick={onEdit} className={`${s.btn} ${s.btnSm}`}>Modifier</button>
        <button type="button" onClick={onPhotos} className={`${s.btn} ${s.btnSm}`} aria-label={`Photos de l'hôtel et des chambres : ${hotel.name}`}>
          <ImageIcon size={14} aria-hidden="true" /> Photos
        </button>
        <span className={s.usage}>
          {!usageLoaded ? "" : usedIn.length ? `Dans ${usedIn.length} offre${usedIn.length > 1 ? "s" : ""}` : "Non utilisé"}
        </span>
        <span className={s.spacer} />
        <div ref={menuRef} className={s.menuWrap}>
          <button type="button" className={s.iconBtn} aria-label="Plus d'actions" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            <MoreHorizontal size={16} strokeWidth={1.8} />
          </button>
          {menuOpen && (
            <div ref={menuListRef} className={s.menu} role="menu">
              <button type="button" role="menuitem" className={s.menuItem} onClick={() => { setMenuOpen(false); openHotel(hotel.$id); }}>
                <Eye size={15} strokeWidth={1.8} /> Voir la fiche
              </button>
              <button type="button" role="menuitem" className={`${s.menuItem} ${s.menuDanger}`} onClick={() => { setMenuOpen(false); onDelete(); }}>
                <Trash2 size={15} strokeWidth={1.8} /> Supprimer
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

// ─── Hotel Form ─────────────────────────────────────────────────────────────
function HotelForm({ hotel, creating, catalogDoc, onPhotos, onChange, onSave, onCancel, saving }) {
  const inputRef = useRef();
  const [uploading, setUploading] = useState(false);
  const [newType, setNewType] = useState("");
  const roomTypes = hotel.roomTypes || [];

  const addType = (type, price = 0) => {
    const t = type.trim();
    if (!t || roomTypes.some((r) => r.type === t)) return;
    onChange({ ...hotel, roomTypes: [...roomTypes, { type: t, price }] });
    setNewType("");
  };
  const updateType = (i, field, val) =>
    onChange({ ...hotel, roomTypes: roomTypes.map((r, idx) => idx === i ? { ...r, [field]: val } : r) });
  const removeType = (i) =>
    onChange({ ...hotel, roomTypes: roomTypes.filter((_, idx) => idx !== i) });

  const quickAdd = ROOM_TYPES.filter((rt) => !roomTypes.some((r) => r.type === rt.label));

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploading(true);
      const uploaded = await StorageService.upload(file);
      onChange({ ...hotel, image: StorageService.getView(uploaded.$id) });
    } catch {
      toast.error("Erreur lors de l'upload de l'image.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {!creating ? (
        <FormField label="Photos de l'hôtel et des chambres">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <HotelMediaSummary doc={catalogDoc} linked />
            <button type="button" onClick={onPhotos} style={{ ...cancelButtonStyle, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ImageIcon size={14} aria-hidden="true" /> Gérer les photos
            </button>
          </div>
          <p style={{ fontSize: 11.5, color: T.gray, margin: "8px 0 0" }}>
            Galerie, couverture et photos par type de chambre, partagées avec tous les voyages qui utilisent cet hôtel.
          </p>
        </FormField>
      ) : (
      <FormField label="Photo de couverture">
        <div
          onClick={() => !uploading && inputRef.current.click()}
          style={{
            height: 120, borderRadius: 8, border: `1px dashed ${ADM.lineStrong}`, cursor: "pointer",
            backgroundColor: T.lightGray, backgroundImage: hotel.image ? `url(${hotel.image})` : "none",
            backgroundSize: "cover", backgroundPosition: "center",
            display: "flex", alignItems: "center", justifyContent: "center", color: T.gray, fontSize: 13,
          }}
        >
          {uploading ? "Upload…" : !hotel.image && (
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}><ImageIcon size={16} /> Choisir une image</span>
          )}
        </div>
        <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif" style={{ display: "none" }} onChange={handleUpload} />
        <p style={{ fontSize: 11.5, color: T.gray, margin: "8px 0 0" }}>
          Les autres photos (galerie, chambres) s'ajoutent ensuite avec le bouton « Photos » de la fiche.
        </p>
      </FormField>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <FormField label="Nom de l'hôtel" required>
          <input type="text" value={hotel.name || ""} onChange={(e) => onChange({ ...hotel, name: e.target.value })} style={inputStyle} placeholder="Ex: Grand Hôtel" />
        </FormField>
        <FormField label="Ville" required>
          <input type="text" value={hotel.city || ""} onChange={(e) => onChange({ ...hotel, city: e.target.value })} style={inputStyle} placeholder="Ex: Marrakech" />
        </FormField>
      </div>
      <FormField label="Adresse">
        <input type="text" value={hotel.address || ""} onChange={(e) => onChange({ ...hotel, address: e.target.value })} style={inputStyle} />
      </FormField>
      <FormField label="Téléphone de la réception">
        <input type="tel" inputMode="tel" autoComplete="off" value={hotel.phone || ""} onChange={(e) => onChange({ ...hotel, phone: e.target.value })} style={inputStyle} placeholder="Ex : +90 212 000 00 00" />
      </FormField>
      <FormField label="Étoiles">
        <StarRating rating={hotel.stars || 0} interactive size={22} onRate={(v) => onChange({ ...hotel, stars: v })} />
      </FormField>

      <FormField label="Types de chambre & prix par défaut">
        {roomTypes.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
            {roomTypes.map((r, i) => (
              <div key={i} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  type="text"
                  value={r.type}
                  onChange={(e) => updateType(i, "type", e.target.value)}
                  style={{ ...inputStyle, flex: 2 }}
                  placeholder="Type (ex: Suite Junior)"
                />
                <div style={{ position: "relative", flex: 1 }}>
                  <input
                    type="number"
                    min={0}
                    value={r.price}
                    onChange={(e) => updateType(i, "price", Number(e.target.value))}
                    style={{ ...inputStyle, paddingRight: 36 }}
                    placeholder="Prix"
                    title="Prix par défaut (DH)"
                  />
                  <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: T.gray, pointerEvents: "none" }}>DH</span>
                </div>
                <button
                  type="button"
                  onClick={() => removeType(i)}
                  aria-label="Retirer ce type"
                  style={{ padding: 8, backgroundColor: "transparent", color: ADM.muted, border: `1px solid ${ADM.line}`, borderRadius: 8, cursor: "pointer", flexShrink: 0, display: "flex" }}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {quickAdd.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {quickAdd.map((rt) => (
              <button
                key={rt.key}
                type="button"
                onClick={() => addType(rt.label)}
                style={{ padding: "5px 10px", fontSize: 12, fontWeight: 600, color: ADM.text2, background: ADM.surface, border: `1px solid ${ADM.line}`, borderRadius: 999, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <Plus size={12} /> {rt.label}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="text"
            value={newType}
            onChange={(e) => setNewType(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addType(newType); } }}
            placeholder="Type personnalisé"
            style={inputStyle}
          />
          <button type="button" onClick={() => addType(newType)} aria-label="Ajouter ce type" style={{ ...cancelButtonStyle, padding: "0 12px", flexShrink: 0, display: "flex", alignItems: "center" }}>
            <Plus size={14} />
          </button>
        </div>
        <p style={{ fontSize: 11.5, color: T.gray, margin: "8px 0 0" }}>
          En choisissant cet hôtel dans une formule de package, ces types et leurs prix remplacent les colonnes de prix actuelles.
        </p>
      </FormField>

      <div className="adm-modal-footer">
        <button onClick={onCancel} style={cancelButtonStyle}>Annuler</button>
        <button onClick={onSave} disabled={saving} style={{ ...saveButtonStyle, opacity: saving ? 0.6 : 1 }}>
          <Save size={16} />
          {saving ? "Enregistrement…" : "Enregistrer"}
        </button>
      </div>
    </div>
  );
}

function FormField({ label, children, required }) {
  return (
    <div>
      <label style={{ display: "block", marginBottom: 6, fontWeight: 500, fontSize: 13 }}>
        {label} {required && <span style={{ color: T.accent }}>*</span>}
      </label>
      {children}
    </div>
  );
}

// Styles
const inputStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 12px",
  border: `1px solid ${ADM.line}`,
  borderRadius: 8,
  fontSize: 13.5,
  outline: "none",
  fontFamily: "inherit",
};

const saveButtonStyle = {
  height: 36,
  padding: "0 16px",
  backgroundColor: T.primary,
  color: "#fff",
  border: "none",
  borderRadius: 8,
  fontWeight: 500,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontSize: 13,
  fontFamily: "inherit",
};

const cancelButtonStyle = {
  height: 36,
  padding: "0 16px",
  backgroundColor: ADM.surface,
  color: ADM.ink,
  border: `1px solid ${ADM.line}`,
  borderRadius: 8,
  fontWeight: 500,
  cursor: "pointer",
  fontSize: 13,
  fontFamily: "inherit",
};
