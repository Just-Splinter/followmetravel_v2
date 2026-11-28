import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Search, X, LayoutGrid, List as ListIcon, ChevronDown, Languages, MoreHorizontal,
  ExternalLink, Link2, Pencil, Copy, CircleCheck, FilePen, Archive, Trash2, Loader2, SearchX,
} from "lucide-react";
import { Modal } from "../components/UI";
import PackageEditorPage from "./PackageeditorPage";
import { isConflict } from "../services/concurrency";
import { usePackages } from "../context/PackagesContext";
import { useHotels } from "../context/HotelsContext";
import { roomTypesFor } from "../services/roomTypes";
import CreatePackageModal from "../components/CreatePackageModal";
import { TravelDataProvider } from "../context/TravelDataContext";
import { useClickOutside } from "../components/ClickOutSide";
import useMenuPlacement from "../components/useMenuPlacement";
import { toast } from "react-toastify";
import { withTranslations } from "../services/translate";
import TranslationTag from "../components/TranslationTag";
import { SourceButton } from "../components/SourceDocument";
import { sourceOf } from "../services/sourceDocument";
import { packageTranslation } from "../services/translationStatus";
import { bulkPrice } from "../services/operations";
import { packagePath } from "../marketing/seo";
import { AdminCardsSkeleton, AdminTableSkeleton } from "../components/skeleton/AdminSkeletons";
import "../styles/Analyticsdashboard.css";
import "../styles/PackagesPage.css";
// Icônes (ex-police Tabler, retirée du back-office) : lucide, comme le reste du dashboard.
import { ArrowRight as TiArrowRight, Building2 as TiBuilding2, PlaneTakeoff as TiPlaneTakeoff } from "lucide-react";

// ── Helper: normalize real package data into display-friendly shape ──

// Normalizes a raw Appwrite package row (row fields + row.data content blob)
// into the shape the rest of this page reads from, both at the top level
// (pkg.status, pkg.tags, pkg.currency, ...) and under pkg.data (pkg.data.destination,
// pkg.data.duration, ...). Content fields are aliased onto both places since
// different components in this file read them from either location.
function normalize(p) {
  const data = p.data || {};
  const name = data.tagline || `${data.destination || ""}${data.destinationAccent || ""}`;
  const destination = `${data.destination || ""}${data.destinationAccent || ""}`;
  const agency = [data.agency1, data.agency2].filter(Boolean).join(" · ");
  const durationMatch = (data.durationLabel || "").match(/(\d+)\s*J[ours]*/i);
  const nightsMatch = (data.durationLabel || "").match(/(\d+)\s*N[uits]*/i);
  const duration = durationMatch ? parseInt(durationMatch[1]) : (data.days?.length || 0);
  const nights = nightsMatch ? parseInt(nightsMatch[1]) : duration - 1;
  const airlineItem = (data.includes || []).find(i => i.icon === "✈️");
  const airline = airlineItem
    ? airlineItem.text.replace(/^billet\s+a\/r\s+(avec\s+)?/i, "").trim()
    : "—";
  const basePrice = parseInt(String(data.basePrice).replace(/\s/g, ""), 10) || 0;
  const departureDates = data.departureDates || [];
  // Packages edited in the current package editor carry data.hotelCategories
  // — one entry per formule (4★, 5★...), each with its own hotels/tableHeaders/
  // note. Older, never-re-saved packages instead have a flat data.hotels list
  // from before formules existed — wrapped here as a single implicit category
  // so they still render, instead of `data.hotels || data.hotelCategories`
  // silently handing a list of *category* objects to code that expects hotels
  // (that mismatch is why the admin detail view stopped reflecting real data).
  const hotelCategories = data.hotelCategories?.length
    ? data.hotelCategories
    : data.hotels?.length
      ? [{ id: "legacy", label: null, hotels: data.hotels, tableHeaders: data.hotelTableHeaders, note: data.hotelTableNote }]
      : [];
  // Pays du voyage (attribut du document) ; sinon celui du programme, jamais le continent
  // (des imports ont enregistré le continent dans data.country : « Afrique », « Asie »).
  const continentOf = p.continent || data.continent || "";
  const blobCountry = data.country && data.country !== continentOf ? data.country : "";
  const country = p.country || blobCountry || "";

  const enrichedData = {
    ...data,
    agency,
    destination,
    duration,
    nights,
    country,
    basePrice,
    departureDates,
    hotelCategories,
  };

  return {
    ...p,
    ...data,
    _name: name,
    _destination: destination,
    _agency: agency,
    _airline: airline,
    _category: p.category || "summer",
    status: p.status || "active",
    continent: p.continent || data.continent || "Europe",
    country,
    basePrice,
    tags: p.tags || [],
    data: enrichedData,
  };
}

const countHotels = (categories) =>
  (categories || []).reduce((n, cat) => n + (cat.hotels?.length || 0), 0);

// Departure dates are "DD/MM" strings (see marketing/dates.js) — the card
// shows the window of months that have a departure (departurePeriod) rather
// than every individual date range.
const departureMonthNums = (dates) => {
  const months = new Set();
  (dates || []).forEach((d) => {
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(String(d?.from || "").trim());
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) months.add(Number(m[2]));
  });
  return [...months].sort((a, b) => a - b);
};

// Pictograms for what's included — detected from the package's own "Offre
// comprend"-style sections rather than shown unconditionally, so a
// land-only package (no flight) doesn't claim one it doesn't have.
const INCLUDE_PICTOS = [
  { key: "flight", match: /\bvols?\b|avion|billet/i, icon: "ti-plane", label: "Vol inclus" },
  { key: "hotel", match: /hôtel|hotel|logement|nuit/i, icon: "ti-bed", label: "Hôtel inclus" },
  { key: "transfer", match: /transfert|navette/i, icon: "ti-car", label: "Transfert inclus" },
];
const includedPictos = (data) => {
  // Two shapes exist in the wild: the current package editor's
  // data.sections[].items, and the older flat data.includes (still what
  // IncludesTab/normalize's airline extraction read) — check both so
  // detection works regardless of which one a given package has.
  const sectionItems = (data?.sections || []).flatMap((s) => s.items || []);
  const flatItems = Array.isArray(data?.includes) ? data.includes : [];
  const text = [...sectionItems, ...flatItems].map((i) => i.text || "").join(" ");
  return INCLUDE_PICTOS.filter((p) => p.match.test(text));
};

const CATEGORY_META = {
  summer: { label: "Summer" },
  luxury: { label: "Luxury" },
  mythique: { label: "Mythique" },
};

// Statuts : pastilles de la maquette (actif/publié = vert, brouillon = neutre,
// archivé = rouge).
const STATUS_META = {
  active: { label: "Actif", tone: "ok" },
  published: { label: "Publié", tone: "ok" },
  draft: { label: "Brouillon", tone: "muted" },
  archived: { label: "Archivé", tone: "danger" },
};

function StatusPill({ status }) {
  const st = STATUS_META[status] || STATUS_META.draft;
  return <span className={`pkg-pill is-${st.tone}`}>{st.label}</span>;
}

// Teinte de repli quand le package n'a pas encore d'image (stable par package).
const TINTS = ["#FDE7D3", "#E0EAFF", "#DCF5E8", "#EDE5FF", "#F4F4F5", "#FDE2E2"];
const tintFor = (id) => {
  let h = 0;
  for (const c of String(id || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
};

const fmtPrice = (n) => (Number(n) || 0).toLocaleString("fr-FR");

// Période de départ lisible (« Oct. → mars », « Toute l'année ») à partir des
// mois qui ont au moins un départ ; une période qui chevauche l'année commence
// après le plus grand trou entre deux mois.
const MONTH_SHORT_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const departurePeriod = (dates) => {
  const months = departureMonthNums(dates);
  if (!months.length) return null;
  if (months.length === 12) return "Toute l'année";
  if (months.length === 1) return capitalize(MONTH_SHORT_FR[months[0] - 1]);
  let start = 0;
  let biggest = -1;
  months.forEach((m, i) => {
    const prev = months[(i - 1 + months.length) % months.length];
    const gap = (m - prev + 12) % 12;
    if (gap > biggest) { biggest = gap; start = i; }
  });
  const first = months[start];
  const last = months[(start - 1 + months.length) % months.length];
  return `${capitalize(MONTH_SHORT_FR[first - 1])} → ${MONTH_SHORT_FR[last - 1]}`;
};

// Lieu affiché sur la carte : le pays s'il est renseigné (sinon normalize()
// y met le continent), à défaut la destination, puis le continent.
const placeOf = (pkg) => {
  const country = pkg.data.country && pkg.data.country !== pkg.continent ? pkg.data.country : "";
  const place = String(country || pkg._destination || pkg.continent || "").trim();
  return place && place === place.toUpperCase()
    ? place.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase())
    : place;
};

const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;

const CONTINENTS = ["Tous", "Europe", "Asie", "Afrique", "Amériques", "Océanie"];
const CATEGORIES = ["Tous", "summer", "luxury", "mythique"];
const STATUSES = ["Tous", "active", "draft", "archived"];
const SORT_OPTIONS = [
  { value: "updatedAt_desc", label: "Récemment modifié" },
  { value: "basePrice_asc", label: "Prix croissant" },
  { value: "basePrice_desc", label: "Prix décroissant" },
  { value: "name_asc", label: "Nom A → Z" },
  { value: "departures_desc", label: "Plus de départs" },
];
const PRICE_MAX = 30000;

export default function PackagesManager() {
  const {
    createPackage,
    updatePackage,
    deletePackage,
    findPackages,
    loading,
  } = usePackages();
  const [confirmStatus, setConfirmStatus] = useState(null);
  const [openCreate, setOpenCreate] = useState(false);
  const [rawPackages, setRawPackages] = useState([]);
  const packages = useMemo(() => rawPackages.map(normalize), [rawPackages]);
  const [openEdit, setOpenEdit] = useState(false);
  const [editorKey, setEditorKey] = useState(0); // remonte l'éditeur après un rechargement (conflit)
  const [openDetail, setOpenDetail] = useState(false);
  const [openEditInfo, setOpenEditInfo] = useState(false);


  const [search, setSearch] = useState("");
  const [filterContinent, setFilterContinent] = useState("Tous");
  const [filterCategory, setFilterCategory] = useState("Tous");
  const [filterStatus, setFilterStatus] = useState("Tous");
  const [filterAgency, setFilterAgency] = useState("Tous");
  const [priceRange, setPriceRange] = useState([0, PRICE_MAX]);
  const [sortBy, setSortBy] = useState("updatedAt_desc");
  const [viewMode, setViewMode] = useState("grid");
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [detailPkg, setDetailPkg] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  // Liens entrants : bouton « Nouveau package » de la barre du haut (?new=1)
  // et palette ⌘K (?q=<texte>). Appliqués une fois puis retirés de l'URL.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const q = searchParams.get("q");
    const wantsNew = searchParams.get("new") === "1";
    if (q === null && !wantsNew) return;
    /* eslint-disable react-hooks/set-state-in-effect -- état dérivé d'un lien entrant, appliqué une fois */
    if (q !== null) setSearch(q);
    if (wantsNew) setOpenCreate(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    setSearchParams((p) => { p.delete("q"); p.delete("new"); return p; }, { replace: true });
  }, [searchParams, setSearchParams]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    let list = packages.filter((p) => {
      // Recherche texte
      if (q) {
        const searchableText = [
          p.title,
          p.destination,
          p.destinationAccent,
          p.itineraryTitle,
          p.agency1,
          p.agency2,
          ...(p.data.tags || [])
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (!searchableText.includes(q)) {
          return false;
        }
      }

      // Statut
      if (
        filterStatus !== "Tous" &&
        p.status !== filterStatus
      ) {
        return false;
      }

      // Catégorie
      if (
        filterCategory !== "Tous" &&
        p.category !== filterCategory
      ) {
        return false;
      }
      // Continent
      if (
        filterContinent !== "Tous" &&
        p.continent !== filterContinent
      ) {
        return false;
      }

      // Prix
      const price = Number(
        String(p.basePrice || "0").replace(/\s/g, "")
      );

      if (
        price < priceRange[0] ||
        price > priceRange[1]
      ) {
        return false;
      }

      return true;
    });

    const [field, dir] = sortBy.split("_");

    list.sort((a, b) => {
      let va;
      let vb;

      switch (field) {
        case "departures":
          va = a.departureDates?.length || 0;
          vb = b.departureDates?.length || 0;
          break;

        case "basePrice":
          va = Number(
            String(a.basePrice || "0").replace(/\s/g, "")
          );
          vb = Number(
            String(b.basePrice || "0").replace(/\s/g, "")
          );
          break;

        case "name":
          va = a.title || "";
          vb = b.title || "";
          break;

        default:
          va = a.updated_at || "";
          vb = b.updated_at || "";
      }

      if (typeof va === "string") {
        return dir === "asc"
          ? va.localeCompare(vb)
          : vb.localeCompare(va);
      }

      return dir === "asc"
        ? va - vb
        : vb - va;
    });

    return list;
  }, [
    packages,
    search,
    filterCategory,
    filterStatus,
    filterContinent,
    priceRange,
    sortBy
  ]);

  // Dernière modification réelle du catalogue (et non un « aujourd'hui » figé).
  const lastUpdate = useMemo(() => {
    const ts = packages.map((p) => Date.parse(p.$updatedAt || p.updated_at || "")).filter(Number.isFinite);
    if (!ts.length) return null;
    const d = new Date(Math.max(...ts));
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return "aujourd'hui";
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return "hier";
    return `le ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" })}`;
  }, [packages]);


  const duplicatePackage = async (pkg) => {
    const raw = rawPackages.find((r) => r.$id === pkg.$id);
    if (!raw) return;
    const copy = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith("$")));
    try {
      await createPackage({
        ...copy,
        title: `${raw.title || "Package"} (copie)`,
        status: "draft",
        publishAt: "",
        unpublishAt: "",
        data: JSON.stringify(raw.data || {}),
      });
      toast.success("Package dupliqué en brouillon.");
      await loadPackages();
    } catch (e) {
      toast.error(e?.message || "Duplication impossible.");
    }
  };

  const [bulkOpen, setBulkOpen] = useState(false);

  const toggleSelect = id => setSelectedIds(s => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });

  const doDelete = async (id) => {
    try {
      setLoadingStatusId?.(id);

      await deletePackage(id);

      setRawPackages((p) => p.filter((x) => x.$id !== id));

      toast.success("Package supprimé avec succès.");
      setConfirmDelete(null);
    } catch (err) {
      toast.error(
        err?.message || "Impossible de supprimer le package."
      );
      console.error(err);
    } finally {
      setLoadingStatusId?.(null);
    }
  };

  const [loadingStatusId, setLoadingStatusId] = useState(null);

  // Blob du voyage tel qu'il est enregistré (étiquette de traduction : mêmes textes que ceux traduits).
  const rawDataOf = (id) => {
    const d = rawPackages.find((r) => r.$id === id)?.data;
    if (typeof d !== "string") return d || {};
    try { return JSON.parse(d) || {}; } catch { return {}; }
  };

  // one-call LLM translation of a package's content (EN/AR) via the API (/v1/ai/translate)
  const [translatingId, setTranslatingId] = useState(null);
  const handleTranslate = async (pkg) => {
    if (translatingId) return;
    setTranslatingId(pkg.$id);
    try {
      // translate the RAW stored blob, not the normalized/enriched copy
      const raw = rawPackages.find((r) => r.$id === pkg.$id);
      let data = raw?.data ?? {};
      if (typeof data === "string") { try { data = JSON.parse(data) || {}; } catch { data = {}; } }
      const next = await withTranslations(data);
      // Seulement si le voyage n'a pas changé depuis sa lecture (audit C3).
      const saved = await updatePackage(pkg.$id, { data: JSON.stringify(next) }, raw?.$updatedAt ? { expectUpdatedAt: raw.$updatedAt } : undefined);
      setRawPackages((prev) => prev.map((item) => (item.$id === pkg.$id ? { ...item, ...saved, data: next } : item)));
      toast.success("Traductions EN/AR mises à jour");
    } catch (e) {
      toast.error(isConflict(e)
        ? "Traduction non enregistrée : le voyage a été modifié entre-temps. Rechargez la page puis relancez la traduction."
        : "Traduction échouée : " + (e?.message || e));
    } finally {
      setTranslatingId(null);
    }
  };

  const statusMessages = {
    published: {
      success: "Package publié avec succès.",
    },
    archived: {
      success: "Package archivé.",
    },
    draft: {
      success: "Package sauvegardé en brouillon.",
    },
    active: {
      success: "Package activé.",
    },
  };

  const toggleStatus = async (id, status) => {
    try {
      setLoadingStatusId(id);

      await updatePackage(id, { status });

      setRawPackages((p) =>
        p.map((x) =>
          x.$id === id ? { ...x, status } : x
        )
      );

      toast.success(
        statusMessages?.[status]?.success ||
        "Statut mis à jour."
      );
    } catch (err) {
      toast.error(
        err?.message || "Impossible de modifier le statut."
      );
    } finally {
      setLoadingStatusId(null);
    }
  };


  const priceFiltered = priceRange[0] > 0 || priceRange[1] < PRICE_MAX;
  const activeFilters = [filterContinent, filterCategory, filterStatus, filterAgency]
    .filter(f => f !== "Tous").length + (search ? 1 : 0) + (priceFiltered ? 1 : 0);

  const resetFilters = () => {
    setSearch("");
    setFilterContinent("Tous");
    setFilterCategory("Tous");
    setFilterStatus("Tous");
    setFilterAgency("Tous");
    setPriceRange([0, PRICE_MAX]);
  };

  // Aplatit row.data (JSON string) + métadonnées du row
  const loadPackages = useCallback(async () => {
    try {
      const result = await findPackages();
      const rows = (Array.isArray(result?.documents) ? result.documents : []).map(r => {
        let data = r.data;

        if (typeof data === "string") {
          try {
            data = JSON.parse(data);
          } catch {
            data = {}; // ou garder r.data selon ton besoin
          }
        }

        return {
          ...r,
          data
        };
      })
        // Les réglages du site vivent aussi dans `products` (data.kind : hero
        // slides, omra, contact, notifications, agence) mais se gèrent depuis
        // Paramètres, pas ici.
        .filter(r => !r.data?.kind);
      setRawPackages(rows);
    } catch (err) {
      console.error("Erreur chargement packages:", err);
    }
  }, [findPackages]);

  useEffect(() => {
    loadPackages();
  }, [loadPackages]);

  const cardHandlers = (pkg) => ({
    selected: selectedIds.has(pkg.$id),
    loadingStatus: loadingStatusId === pkg.$id,
    onSelect: () => toggleSelect(pkg.$id),
    onDetail: () => {
      setDetailPkg(pkg);
      setOpenDetail(true);
    },
    onDelete: () => setConfirmDelete(pkg),
    onDuplicate: () => duplicatePackage(pkg),
    onEditInfo: () => {
      setDetailPkg(pkg);
      setOpenEditInfo(true);
    },
    onEdit: () => {
      setDetailPkg(pkg);
      setOpenEdit(true);
    },
    onTranslate: () => handleTranslate(pkg),
    translating: translatingId === pkg.$id,
    translation: packageTranslation(rawDataOf(pkg.$id)),
    onToggleStatus: (status) =>
      setConfirmStatus({
        id: pkg.$id,
        title: pkg.title,
        status,
      }),
  });

  const selectFilters = [
    { label: "Continent", value: filterContinent, set: setFilterContinent, opts: CONTINENTS, labelFn: v => v },
    { label: "Catégorie", value: filterCategory, set: setFilterCategory, opts: CATEGORIES, labelFn: v => v === "Tous" ? "Toutes" : CATEGORY_META[v]?.label ?? v },
    { label: "Statut", value: filterStatus, set: setFilterStatus, opts: STATUSES, labelFn: v => v === "Tous" ? "Tous" : STATUS_META[v]?.label ?? v },
  ];

  return (
    <div className="pkg-root">

      {/* ── En-tête ── */}
      <div className="pkg-head">
        <div>
          <h1 className="pkg-h1">Gestion des packages</h1>
          <p className="pkg-sub">
            {filtered.length} résultat{filtered.length !== 1 ? "s" : ""}
            {lastUpdate ? ` · Dernière mise à jour ${lastUpdate}` : ""}
          </p>
        </div>
        <div className="pkg-head-actions">
          <button className="pkg-btn" disabled={selectedIds.size === 0} onClick={() => setBulkOpen(true)}
            title={selectedIds.size ? "Modifier les prix des packages cochés" : "Cochez des packages pour modifier leurs prix"}>
            Prix en masse ({selectedIds.size})
          </button>
          <div className="pkg-seg" role="group" aria-label="Affichage">
            {[["grid", LayoutGrid, "Grille"], ["list", ListIcon, "Liste"]].map(([m, Icon, label]) => (
              <button key={m} type="button" aria-label={label} aria-pressed={viewMode === m} title={label}
                onClick={() => setViewMode(m)} className={viewMode === m ? "is-on" : ""}>
                <Icon size={14} strokeWidth={1.8} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Filtres ── */}
      <div className="pkg-filters">
        <label className="pkg-search">
          <Search size={15} strokeWidth={1.8} aria-hidden="true" />
          <input type="search" aria-label="Rechercher" placeholder="Rechercher destination, nom…" value={search} onChange={e => setSearch(e.target.value)} />
          {search && (
            <button type="button" className="pkg-search-clear" onClick={() => setSearch("")} aria-label="Effacer la recherche">
              <X size={13} />
            </button>
          )}
        </label>

        {selectFilters.map((f) => (
          <label key={f.label} className={`pkg-field ${f.value !== "Tous" ? "has-value" : ""}`}>
            {f.label}
            <select value={f.value} onChange={e => f.set(e.target.value)}>
              {f.opts.map((o) => <option key={o} value={o}>{f.labelFn(o)}</option>)}
            </select>
          </label>
        ))}

        <PriceFilter range={priceRange} onChange={setPriceRange} />

        {activeFilters > 0 && (
          <button type="button" onClick={resetFilters} className="pkg-clear">
            <X size={12} /> {activeFilters} filtre{activeFilters > 1 ? "s" : ""}
          </button>
        )}

        <span className="pkg-spacer" />
        <label className="pkg-sort">
          Trier
          <select value={sortBy} onChange={e => setSortBy(e.target.value)}>
            {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      </div>

      {/* ── Grille / liste ── */}
      {loading ? (
        viewMode === "grid"
          ? <AdminCardsSkeleton label="Chargement des packages…" count={6} min={270} />
          : <div className="pkg-table"><AdminTableSkeleton label="Chargement des packages…" rows={8} cols={6} /></div>
      ) : filtered.length === 0 ? (
        <div className="pkg-state">
          <SearchX size={22} strokeWidth={1.6} />
          <b>Aucun package trouvé</b>
          <span>Essayez de modifier vos filtres.</span>
          {activeFilters > 0 && <button type="button" className="pkg-btn" onClick={resetFilters}>Réinitialiser les filtres</button>}
        </div>
      ) : viewMode === "grid" ? (
        <div className="pkg-grid">
          {filtered.map((pkg) => (
            <PackageCard key={pkg.$id} pkg={pkg} {...cardHandlers(pkg)} />
          ))}
        </div>
      ) : (
        <div className="pkg-table">
          <ListHeader
            allSelected={filtered.length > 0 && filtered.every((p) => selectedIds.has(p.$id))}
            onSelectAll={(on) => setSelectedIds((s) => {
              const n = new Set(s);
              filtered.forEach((p) => (on ? n.add(p.$id) : n.delete(p.$id)));
              return n;
            })}
          />
          {filtered.map((pkg) => (
            <PackageRow key={pkg.$id} pkg={pkg} {...cardHandlers(pkg)} />
          ))}
        </div>
      )}

      {detailPkg && openDetail && (
        <DetailPanel pkg={detailPkg} onClose={() => setOpenDetail(false)} onEdit={() => setOpenEdit(true)}
          onTranslate={() => detailPkg && handleTranslate(detailPkg)} translating={translatingId === detailPkg?.$id}
          onDelete={() => { setConfirmDelete(detailPkg); setDetailPkg(null); setOpenDetail(false) }} />
      )}

      {confirmDelete && (
        <div className="em-modal-backdrop" style={{ alignItems: "center" }}>
          <div className="em-confirm">
            <div className="em-confirm-icon">
              <Trash2 size={20} aria-hidden="true" />
            </div>
            <h3 className="em-confirm-title">Supprimer ce package ?</h3>
            <p className="em-confirm-text">
              <strong>{confirmDelete.title}</strong> sera définitivement supprimé. Cette action est irréversible.
            </p>
            <p className="em-confirm-text">
              Partent avec lui : ses réglages SEO, les propositions de l'agent SEO en attente et les posts des réseaux
              pas encore publiés qui mènent à sa page. Les posts déjà publiés restent en ligne ; leurs liens mènent
              désormais à la liste des voyages.
            </p>
            <div className="em-confirm-actions">
              <button onClick={() => setConfirmDelete(null)} className="em-btn-secondary">Annuler</button>
              <button onClick={() => doDelete(confirmDelete.$id)} className="em-btn-danger">Supprimer</button>
            </div>
          </div>
        </div>
      )}
      {confirmStatus && (
        <div className="em-modal-backdrop" style={{ alignItems: "center" }}>
          <div className="em-confirm">
            <h3 className="em-confirm-title">Changer le statut ?</h3>
            <p className="em-confirm-text">
              Le package <strong>{confirmStatus.title}</strong> sera passé au
              statut <strong>{STATUS_META[confirmStatus.status]?.label}</strong>.
            </p>
            <div className="em-confirm-actions">
              <button onClick={() => setConfirmStatus(null)} className="em-btn-secondary">Annuler</button>
              <button
                onClick={async () => {
                  await toggleStatus(
                    confirmStatus.id,
                    confirmStatus.status
                  );
                  setConfirmStatus(null);
                }}
                className="em-action-btn primary"
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}

      {openEdit && (
        <PackageEditorModal
          key={editorKey}
          pkg={detailPkg}
          onReload={(fresh) => {
            // Conflit dans l'éditeur : version enregistrée relue, éditeur remonté dessus.
            const parsed = { ...fresh, data: typeof fresh.data === "string" ? JSON.parse(fresh.data) : fresh.data };
            setDetailPkg(parsed);
            setRawPackages((prev) => prev.map((item) => (item.$id === fresh.$id ? parsed : item)));
            setEditorKey((k) => k + 1);
          }}
          onSave={(pkg) => {
            setLoadingStatusId(pkg.$id);
            setDetailPkg({ ...pkg, data: JSON.parse(pkg.data) })
            setRawPackages(prev =>
              prev.map(item =>
                item.$id === pkg.$id
                  ? { ...pkg, data: JSON.parse(pkg.data) }
                  : item
              )
            );
            setLoadingStatusId(undefined);
          }}
          onClose={() => setOpenEdit(false)}
        />
      )}
      {/* Prix en masse : indépendant de la création (la modale ne s'ouvrait
          auparavant que si la création était ouverte en même temps). */}
      {bulkOpen && (
        <BulkPriceModal
          ids={[...selectedIds]}
          titles={rawPackages.filter((r) => selectedIds.has(r.$id)).map((r) => r.title)}
          onClose={() => setBulkOpen(false)}
          onDone={async () => {
            setBulkOpen(false);
            setSelectedIds(new Set());
            await loadPackages();
          }}
        />
      )}
      {openCreate && (
        <TravelDataProvider>
          <CreatePackageModal
            pkg={undefined}
            onClose={() => setOpenCreate(false)}
            onCreated={loadPackages}  // recharge la liste après création
          />
        </TravelDataProvider>

      )}
      {openEditInfo && (
        <TravelDataProvider>
          <CreatePackageModal
            pkg={detailPkg}
            onClose={() => setOpenEditInfo(false)}
            onCreated={loadPackages}  // recharge la liste après création
          />
        </TravelDataProvider>

      )}
    </div>
  );
}

// Filtre de prix : un bouton « Prix 0 – 30 000 DH » qui ouvre les deux curseurs.
function PriceFilter({ range, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useClickOutside(ref, () => setOpen(false));
  const active = range[0] > 0 || range[1] < PRICE_MAX;
  return (
    <div ref={ref} className="pkg-price">
      <button type="button" className={`pkg-field ${active ? "has-value" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Prix
        <b>{fmtPrice(range[0])} – {fmtPrice(range[1])} DH</b>
        <ChevronDown size={14} strokeWidth={1.8} />
      </button>
      {open && (
        <div className="pkg-price-pop">
          <label>
            <span>Minimum <b>{fmtPrice(range[0])} DH</b></span>
            <input type="range" min={0} max={PRICE_MAX} step={500} value={range[0]}
              onChange={e => onChange([Math.min(+e.target.value, range[1]), range[1]])} />
          </label>
          <label>
            <span>Maximum <b>{fmtPrice(range[1])} DH</b></span>
            <input type="range" min={0} max={PRICE_MAX} step={500} value={range[1]}
              onChange={e => onChange([range[0], Math.max(+e.target.value, range[0])])} />
          </label>
          {active && <button type="button" className="pkg-link" onClick={() => onChange([0, PRICE_MAX])}>Tous les prix</button>}
        </div>
      )}
    </div>
  );
}

// ── Prix en masse ──────────────────────────────────────────────────
/**
 * Hausse (ou baisse) de prix sur les packages cochés : prix « à partir de »,
 * tarifs des chambres, suppléments de départ — arrondis. Les réservations
 * existantes ne changent pas.
 */
function BulkPriceModal({ ids, titles, onClose, onDone }) {
  const [percent, setPercent] = useState("5");
  const [amount, setAmount] = useState("");
  const [roundTo, setRoundTo] = useState("10");
  const [apply, setApply] = useState({ base: true, rooms: true, departures: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const run = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await bulkPrice({ ids, percent: Number(percent) || 0, amount: Number(amount) || 0, roundTo: Number(roundTo) || 1, apply });
      toast.success(`${r.updated} package(s) mis à jour.`);
      await onDone();
    } catch (e) {
      setError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };
  const box = { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 600, color: "#475569" };
  const inp = { padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 8, fontFamily: "inherit" };
  return (
    <Modal onClose={onClose} title={`Modifier les prix — ${ids.length} package(s)`}>
      <p style={{ fontSize: 13, color: "#64748b", marginTop: 0 }}>{titles.join(" · ")}</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
        <label style={box}>Variation (%)<input style={inp} type="number" step="0.5" value={percent} onChange={(e) => setPercent(e.target.value)} /></label>
        <label style={box}>et / ou montant (DH)<input style={inp} type="number" step="50" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" /></label>
        <label style={box}>Arrondi à<input style={inp} type="number" min="1" value={roundTo} onChange={(e) => setRoundTo(e.target.value)} /></label>
      </div>
      <div style={{ display: "flex", gap: 16, margin: "14px 0", fontSize: 13 }}>
        {[["base", "Prix « à partir de »"], ["rooms", "Tarifs des chambres"], ["departures", "Suppléments de départ"]].map(([k, l]) => (
          <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={apply[k]} onChange={(e) => setApply((a) => ({ ...a, [k]: e.target.checked }))} /> {l}
          </label>
        ))}
      </div>
      <p style={{ fontSize: 12, color: "#94a3b8" }}>Exemple : +5 % et arrondi à 10 → 13 900 DH devient 14 600 DH. Les réservations déjà enregistrées gardent leur prix.</p>
      {error && <p style={{ color: "#dc2626", fontSize: 13 }}>⚠ {error}</p>}
      <div className="adm-modal-footer">
        <button className="em-action-btn" onClick={onClose}>Annuler</button>
        <button className="em-action-btn primary" disabled={saving} onClick={run}>{saving ? "…" : "Appliquer"}</button>
      </div>
    </Modal>
  );
}

// Menu « ⋯ » commun à la carte et à la ligne de liste.
function PackageMenu({ pkg, onEditInfo, onDuplicate, onToggleStatus, onDelete }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const menuRef = useRef(null);
  useClickOutside(ref, () => setOpen(false));
  // En bas de l'écran : le menu s'ouvre vers le haut (sinon il fallait faire défiler).
  useMenuPlacement(menuRef, open);
  const items = [
    {
      icon: ExternalLink, label: "Ouvrir sur le site", fn: () => {
        window.open(`${window.location.origin}${packagePath(pkg.$id, pkg.title)}`, "_blank");
      }
    },
    {
      icon: Link2, label: "Copier le lien", fn: () => {
        navigator.clipboard.writeText(`${window.location.origin}${packagePath(pkg.$id, pkg.title)}?mode=admin`);
        toast.success("Lien copié.");
      }
    },
    { icon: Pencil, label: "Modifier les infos", fn: onEditInfo },
    { icon: Copy, label: "Dupliquer", fn: onDuplicate },
    ...(pkg.status !== "active" && pkg.status !== "published" ? [{ icon: CircleCheck, label: "Activer", fn: () => onToggleStatus("active") }] : []),
    ...(pkg.status !== "draft" ? [{ icon: FilePen, label: "Passer en brouillon", fn: () => onToggleStatus("draft") }] : []),
    ...(pkg.status !== "archived" ? [{ icon: Archive, label: "Archiver", fn: () => onToggleStatus("archived") }] : []),
    { icon: Trash2, label: "Supprimer", fn: onDelete, red: true },
  ];
  return (
    <div ref={ref} className="pkg-menu-wrap" onClick={e => e.stopPropagation()}>
      <button type="button" className="pkg-icon-btn" aria-label="Plus d'actions" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal size={16} strokeWidth={1.8} />
      </button>
      {open && (
        <div ref={menuRef} className="pkg-menu" role="menu">
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" onClick={() => { item.fn(); setOpen(false); }} className={`pkg-menu-item ${item.red ? "danger" : ""}`}>
              <item.icon size={15} strokeWidth={1.8} aria-hidden="true" /> {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PackageCard({ pkg, selected, onSelect, onDetail, onDelete, onToggleStatus, onEdit, onDuplicate, loadingStatus, onEditInfo, onTranslate, translating, translation }) {
  const cat = CATEGORY_META[pkg._category];
  const image = pkg.data.heroBg || pkg.data.gallery?.[0]?.url;
  const period = departurePeriod(pkg.data.departureDates);
  const nDep = pkg.data.departureDates.length;
  const nHotels = countHotels(pkg.data.hotelCategories);
  const pictos = includedPictos(pkg.data);
  const origin = [placeOf(pkg), cat?.label].filter(Boolean).join(" · ");

  return (
    <article className={`pkg-card ${selected ? "selected" : ""}`}>
      {loadingStatus && (
        <div className="pkg-card-loading">
          <Loader2 size={20} className="pkg-spin" />
          <span>Mise à jour…</span>
        </div>
      )}

      <div
        className="pkg-card-media"
        style={image ? { backgroundImage: `url(${image})` } : { background: tintFor(pkg.$id) }}
      >
        {!image && <span className="pkg-card-initial" aria-hidden="true">{(pkg.title || "?").trim().charAt(0).toUpperCase()}</span>}
        <input
          type="checkbox"
          className="pkg-card-check"
          checked={selected}
          onChange={onSelect}
          aria-label={`Sélectionner ${pkg.title} pour le prix en masse`}
        />
        <span className="pkg-card-status"><StatusPill status={pkg.status} /></span>
      </div>

      <div className="pkg-card-body" onClick={onDetail}>
        {origin && <span className="pkg-card-origin">{origin}</span>}
        <b className="pkg-card-name">{pkg.title}</b>
        <span className="pkg-card-price">
          {pkg.priceFromLabel || "À partir de"} <b>{fmtPrice(pkg.basePrice)}</b> <span>{pkg.currency || "DH"}/pers.</span>
        </span>
        <div className="pkg-card-meta">
          {period && <span>{period}</span>}
          <span>{plural(nDep, "départ")}</span>
          <span>{plural(nHotels, "hôtel")}</span>
        </div>
        <div className="pkg-card-tr"><TranslationTag info={translation} /></div>
        {pictos.length > 0 && (
          <div className="pkg-card-chips">
            {pictos.map((p) => (
              <span key={p.key} className="pkg-chip" title={p.label}>{p.label.replace(" inclus", "")}</span>
            ))}
          </div>
        )}
      </div>

      <div className="pkg-card-foot">
        <button type="button" onClick={onDetail} className="pkg-btn sm">Détails</button>
        <button type="button" onClick={onEdit} className="pkg-btn sm primary">Éditeur</button>
        <span className="pkg-spacer" />
        <SourceButton brochure={sourceOf(pkg)} iconOnly className="pkg-icon-btn" onError={(m) => toast.error(m)} />
        <button
          type="button"
          onClick={() => onTranslate && onTranslate()}
          className="pkg-icon-btn"
          disabled={translating}
          aria-label="Mettre à jour les traductions (EN/AR)"
          title="Mettre à jour les traductions (EN/AR)"
        >
          {translating ? <Loader2 size={15} className="pkg-spin" /> : <Languages size={15} strokeWidth={1.7} />}
        </button>
        <PackageMenu pkg={pkg} onEditInfo={onEditInfo} onDuplicate={onDuplicate} onToggleStatus={onToggleStatus} onDelete={onDelete} />
      </div>
    </article>
  );
}

// ── Vue liste ─────────────────────────────────────────────────────────
function ListHeader({ allSelected, onSelectAll }) {
  return (
    <div className="pkg-list-header">
      <input type="checkbox" checked={allSelected} onChange={(e) => onSelectAll(e.target.checked)} aria-label="Tout sélectionner" />
      <span>Package</span><span>Destination</span><span>Durée</span><span>Prix</span><span>Départs</span><span>Catégorie</span><span>Statut</span><span />
    </div>
  );
}

function PackageRow({ pkg, selected, onSelect, onDetail, onDelete, onEdit, onTranslate, translating, onEditInfo, onDuplicate, onToggleStatus }) {
  const cat = CATEGORY_META[pkg._category];
  return (
    <div className={`pkg-row ${selected ? "selected" : ""}`} onClick={onDetail}>
      <input type="checkbox" checked={selected} onClick={e => e.stopPropagation()} onChange={onSelect} aria-label={`Sélectionner ${pkg.title}`} />
      <div className="pkg-cell-main">
        <div className="pkg-row-title">{pkg.title}</div>
        {pkg.data.agency && <div className="pkg-row-sub">{pkg.data.agency}</div>}
      </div>
      <div>
        <div>{pkg.data.destination || "—"}</div>
        <div className="pkg-row-sub">{pkg.data.country}</div>
      </div>
      <div>
        <div>{pkg.data.duration}J / {pkg.data.nights}N</div>
        {pkg.data.periodLabel && <div className="pkg-row-sub">{pkg.data.periodLabel}</div>}
      </div>
      <span className="pkg-row-price">{fmtPrice(pkg.data.basePrice)} <span>DH</span></span>
      <span className="pkg-row-muted">{plural(pkg.data.departureDates.length, "départ")}</span>
      <span className="pkg-row-muted">{cat?.label || "—"}</span>
      <span><StatusPill status={pkg.status} /></span>
      <div className="pkg-row-actions" onClick={e => e.stopPropagation()}>
        <button type="button" onClick={onEdit} className="pkg-btn sm primary">Éditeur</button>
        <SourceButton brochure={sourceOf(pkg)} iconOnly className="pkg-icon-btn" onError={(m) => toast.error(m)} />
        <button
          type="button"
          onClick={() => onTranslate && onTranslate()}
          className="pkg-icon-btn"
          disabled={translating}
          aria-label="Mettre à jour les traductions (EN/AR)"
          title="Mettre à jour les traductions (EN/AR)"
        >
          {translating ? <Loader2 size={15} className="pkg-spin" /> : <Languages size={15} strokeWidth={1.7} />}
        </button>
        <PackageMenu pkg={pkg} onEditInfo={onEditInfo} onDuplicate={onDuplicate} onToggleStatus={onToggleStatus} onDelete={onDelete} />
      </div>
    </div>
  );
}

// ── Detail panel ──────────────────────────────────────────────────────
function DetailPanel({ pkg, onClose, onDelete, onEdit, onTranslate, translating }) {
  const [tab, setTab] = useState("overview");
  const { refreshAvailability } = useHotels();
  useEffect(() => { refreshAvailability(); }, [refreshAvailability]);

  return (
    <div className="pkg-detail-overlay" onClick={onClose}>
      <div className="pkg-detail-panel" onClick={e => e.stopPropagation()}>

        <div className="pkg-detail-header">
          <div className="pkg-detail-title-row">
            <div>
              <h2 className="pkg-detail-title">{pkg.title}</h2>
              <div className="pkg-detail-price">
                {pkg.priceFromLabel || "À partir de"} <b>{fmtPrice(pkg.basePrice)}</b> <span>{pkg.currency || "DH"}/pers.</span>
                <StatusPill status={pkg.status} />
              </div>
            </div>
            <button type="button" onClick={onClose} className="pkg-icon-btn bordered" aria-label="Fermer">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="pkg-tabs" role="tablist">
          {[["overview", "Aperçu"], ["includes", "Inclus / Options"], ["departures", "Départs"], ["hotels", "Hôtels & Tarifs"]].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={tab === id ? "is-active" : ""}>
              {label}
            </button>
          ))}
        </div>

        <div className="pkg-detail-body">
          {tab === "overview" && <OverviewTab pkg={pkg} />}
          {tab === "includes" && <IncludesTab pkg={pkg} />}
          {tab === "departures" && <DeparturesTab pkg={pkg} />}
          {tab === "hotels" && <HotelsTab pkg={pkg} />}
        </div>

        <div className="pkg-detail-footer">
          <button type="button" onClick={onDelete} className="pkg-btn danger">
            <Trash2 size={15} strokeWidth={1.8} /> Supprimer
          </button>
          <button type="button" onClick={onTranslate} disabled={translating} className="pkg-btn" title="Mettre à jour les traductions (EN/AR)" aria-label="Mettre à jour les traductions (EN/AR)">
            {translating ? <Loader2 size={15} className="pkg-spin" /> : <Languages size={15} strokeWidth={1.7} />}
          </button>
          <button type="button" onClick={onEdit} className="pkg-btn primary grow">
            <Pencil size={15} strokeWidth={1.8} /> Ouvrir l'éditeur
          </button>
        </div>
      </div>
    </div>
  );
}

function OverviewTab({ pkg }) {
  const pictos = includedPictos(pkg.data);
  return (
    <div>
      {pictos.length > 0 && (
        <div className="pkg-card-includes" style={{ marginBottom: 16 }}>
          {pictos.map((p) => (
            <span key={p.key} className="pkg-card-picto" title={p.label}>
              <i className={`ti ${p.icon}`} aria-hidden="true" /> {p.label.replace(" inclus", "")}
            </span>
          ))}
        </div>
      )}

      <Section title="Informations générales">
        {[
          { icon: "ti-map-pin", label: "Ville(s)", value: pkg._destination || pkg.title },
          { icon: "ti-world", label: "Pays", value: pkg.country },
          { icon: "ti-id", label: "Référence", value: String(pkg.$id) },
          {
            icon: "ti-calendar-event",
            label: "Créé le",
            value: new Date(pkg.$createdAt).toLocaleDateString("fr-FR", {
              day: "2-digit",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
          {
            icon: "ti-clock-edit",
            label: "Modifié le",
            value: new Date(pkg.$updatedAt).toLocaleDateString("fr-FR", {
              day: "2-digit",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
          { icon: "ti-world-www", label: "Lien", value: `${window.location.origin}${packagePath(pkg.$id, pkg.title)}?mode=admin` }
        ].map((r, i) => (
          <div key={i} className="pkg-info-row">
            <span className="pkg-info-row-label">
              <i className={`ti ${r.icon}`} aria-hidden="true" />{r.label}
            </span>
            <span className="pkg-info-row-value">{r.value}</span>
          </div>
        ))}
      </Section>

      {pkg.tags.length > 0 && (
        <Section title="Tags">
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {pkg.tags.map(t => (
              <span key={t} className="pkg-tag">#{t}</span>
            ))}
          </div>
        </Section>
      )}


    </div>
  );
}

function IncludesTab({ pkg }) {
  const includesList = Array.isArray(pkg.data.includes) ? pkg.data.includes : [];
  const optionsList = Array.isArray(pkg.data.options) ? pkg.data.options : [];
  return (
    <div>
      <Section title={`${includesList.length} service${includesList.length !== 1 ? "s" : ""} inclus`}>
        {includesList.length === 0
          ? <p style={{ color: "#64748b", fontSize: 13 }}>Aucun service renseigné</p>
          : includesList.map(item => (
            <div key={item.id} className="pkg-include-item">
              <span style={{ fontSize: 18, flexShrink: 0, lineHeight: 1.2 }}>{item.icon}</span>
              <span>{item.text}</span>
            </div>
          ))
        }
      </Section>

      {optionsList.length > 0 && (
        <Section title={`${optionsList.length} option${optionsList.length !== 1 ? "s" : ""} disponibles`}>
          {optionsList.map(item => (
            <div key={item.id} className="pkg-option-item">
              <span style={{ fontSize: 18, flexShrink: 0, lineHeight: 1.2 }}>{item.icon}</span>
              <span>{item.text}</span>
            </div>
          ))}
          {pkg.optionPackageLabel && (
            <div className="em-info-box blue" style={{ marginTop: 8, marginBottom: 0, justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: "#f9871d" }}>{pkg.optionPackageLabel}</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#f9871d" }}>{pkg.optionPackagePrice} DH {pkg.optionPackagePer}</span>
            </div>
          )}
        </Section>
      )}
    </div>
  );
}

function DeparturesTab({ pkg }) {
  return (
    <div>
      <Section title={`${pkg.data.departureDates.length} date${pkg.data.departureDates.length !== 1 ? "s" : ""} de départ`}>
        {pkg.data.departureDates.length === 0
          ? <p style={{ color: "#64748b", fontSize: 13 }}>Aucune date configurée</p>
          : pkg.data.departureDates.map((d, i) => (
            <div key={d.id} className="pkg-departure-item">
              <div className="pkg-departure-num">{String(i + 1).padStart(2, "0")}</div>
              <div style={{ flex: 1 }}>
                <span style={{ fontWeight: 500, fontSize: 14 }}>{d.from}</span>
                <TiArrowRight size={13} style={{ flexShrink: 0, margin: "0 8px", color: "#94a3b8" }} aria-hidden="true" />
                <span style={{ fontWeight: 500, fontSize: 14 }}>{d.to}</span>
              </div>
              <TiPlaneTakeoff size={15} style={{ flexShrink: 0, color: "#f9871d" }} aria-hidden="true" />
            </div>
          ))
        }
      </Section>
    </div>
  );
}

function HotelsTab({ pkg }) {
  const { getBooked } = useHotels();
  const categories = pkg.data.hotelCategories || [];

  if (!categories.length) {
    return (
      <Section title="Hôtels & Tarifs">
        <p style={{ fontSize: 13, color: "#94a3b8" }}>Aucune formule hôtelière configurée pour ce package.</p>
      </Section>
    );
  }

  return (
    <div>
      {categories.map((cat, catIdx) => {
        const hotels = cat.hotels || [];
        // Price columns are always the last N headers, where N = cols.length
        // on the hotel rows — robust whether this category came from the
        // current editor (4 fixed prefix columns: Hôtel/Ville/Nuits/★) or an
        // old never-re-saved package (2-prefix legacy shape).
        const colCount = hotels[0]?.cols?.length || 0;
        const headers = cat.tableHeaders || [];
        const colHeaders = colCount ? headers.slice(headers.length - colCount) : [];
        const catRoomTypes = roomTypesFor(cat);
        const title = cat.label
          ? `${cat.label} — ${hotels.length} hôtel${hotels.length !== 1 ? "s" : ""}`
          : `${hotels.length} hôtel${hotels.length !== 1 ? "s" : ""} disponible${hotels.length !== 1 ? "s" : ""}`;

        return (
          <Section key={cat.id ?? catIdx} title={title}>
            {hotels.map(h => (
              <div key={h.id} className="pkg-hotel-card">
                <div className="pkg-hotel-head">
                  <div className="pkg-hotel-icon">
                    <TiBuilding2 size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 500, fontSize: 14 }}>{h.name}</div>
                    <div style={{ fontSize: 12, color: "#64748b" }}>
                      {[h.city, h.nights ? `${h.nights}N` : null].filter(Boolean).join(" · ")}
                    </div>
                    <div style={{ fontSize: 12, color: "#d97706", marginTop: 2 }}>{"★".repeat(h.stars || 0)}</div>
                  </div>
                </div>
                {h.cols && h.cols.length > 0 && (
                  <div className="pkg-hotel-cols" style={{ gridTemplateColumns: `repeat(${colHeaders.length}, 1fr)` }}>
                    {colHeaders.map((col, ci) => {
                      // Availability is keyed by the column's own label — the
                      // same string BookingFlow writes onto a reservation —
                      // so custom columns ("Baby 1-2") track too.
                      const rt = catRoomTypes[ci];
                      const total = rt ? Number(h.allotment?.[rt.colIdx]) || 0 : 0;
                      const booked = total > 0 && h.hotelId ? getBooked(h.hotelId, pkg.$id, rt.label) : null;
                      return (
                        <div key={ci} className="pkg-hotel-col">
                          <div className="pkg-hotel-col-label">{col}</div>
                          <div className="pkg-hotel-col-value">{h.cols[ci] || "—"}</div>
                          {booked !== null && (
                            <div className={`pkg-hotel-col-avail ${booked > total ? "over" : ""}`}>{booked}/{total}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            {cat.note && (
              <p style={{ fontSize: 11, color: "#94a3b8", marginTop: 6, fontStyle: "italic" }}>{cat.note}</p>
            )}
          </Section>
        );
      })}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <div className="pkg-section">
      <h3 className="pkg-section-title">{title}</h3>
      {children}
    </div>
  );
}

// ── Editor modal ──────────────────────────────────────────────────
function PackageEditorModal({ pkg, onChange, onSave, onClose, onReload }) {
  return (
    <Modal onClose={onClose} fullscreen>
      {pkg && (
        <PackageEditorPage
          pkg={pkg}
          onChange={onChange}
          onClose={onClose}
          onSave={onSave}
          onReload={onReload}
        />
      )}

    </Modal>
  );
}
