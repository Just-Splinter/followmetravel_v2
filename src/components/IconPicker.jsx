import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import Icon from "../icons/Icon";
import { ICON_COLORS, iconName, safeColor } from "../icons/iconUtils";
import { FR_KEYWORDS, TRAVEL_GROUPS, TRAVEL_LABELS, foldText } from "../icons/travelCatalog";
import { TRAVEL_ICON_NODES } from "../icons/travelIcons.gen";
import { parseSvgBody } from "../icons/svgNodes";
import tablerUrl from "@iconify-json/tabler/icons.json?url";

const RECENT_KEY = "fmt.icons.recent";
const PAGE = 240;

const readRecent = () => {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((x) => x && typeof x.name === "string" && Array.isArray(x.nodes)).slice(0, 24) : [];
  } catch {
    return [];
  }
};
const pushRecent = (name, nodes) => {
  try {
    const next = [{ name, nodes }, ...readRecent().filter((x) => x.name !== name)].slice(0, 24);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* navigation privée : pas de récentes */
  }
};

/**
 * Toutes les icônes Tabler (≈ 6 600), chargées seulement à l'ouverture de « Toutes »
 * ou d'une recherche : fichier JSON servi tel quel (2,2 Mo, compressé par le serveur).
 */
let fullSet = null;
const loadFullSet = () =>
  (fullSet ??= fetch(tablerUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => {
      const names = Object.keys(data.icons).sort();
      const body = (n) => data.icons[n]?.body || (data.aliases?.[n] && data.icons[data.aliases[n].parent]?.body) || "";
      return { names, nodesOf: (n) => parseSvgBody(body(n)) };
    })
    .catch((e) => {
      fullSet = null; // nouvel essai à la prochaine ouverture
      throw e;
    }));

/** Une recherche en français couvre aussi les noms anglais de Tabler (FR_KEYWORDS). */
function matcher(q) {
  const f = foldText(q);
  if (!f) return null;
  const dashed = f.replace(/\s+/g, "-");
  const frags = f.length >= 3 ? Object.entries(FR_KEYWORDS).filter(([k]) => k.startsWith(f) || f.startsWith(k)).flatMap(([, v]) => v) : [];
  return (name) => name.includes(dashed) || foldText(TRAVEL_LABELS[name]).includes(f) || frags.some((x) => name.includes(x));
}

/**
 * Fenêtre « Choisir une icône » : jeu Voyage rangé par thèmes, récentes, toutes
 * les icônes Tabler, recherche FR/EN, couleur. Un clic choisit, « Utiliser »
 * (ou double-clic) applique. Échap ferme.
 */
export default function IconPicker({ value, data, color, onSelect, onClear, onClose }) {
  const current = iconName(value);
  const [tab, setTab] = useState("travel");
  const [q, setQ] = useState("");
  const [full, setFull] = useState(null);
  const [limit, setLimit] = useState(PAGE);
  const [pick, setPick] = useState(current ? { name: current, nodes: Array.isArray(data) && data.length ? data : TRAVEL_ICON_NODES[current] || null } : null);
  const [tint, setTint] = useState(safeColor(color));
  const [recent] = useState(readRecent);
  const searchRef = useRef(null);
  const boxRef = useRef(null);
  const match = useMemo(() => matcher(q), [q]);

  useEffect(() => {
    searchRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if ((tab !== "all" && !match) || full) return undefined;
    let alive = true;
    loadFullSet().then(
      (s) => alive && (setFull(s), setLoadError(false)),
      () => alive && setLoadError(true)
    );
    return () => {
      alive = false;
    };
  }, [tab, match, full, attempt]);
  const loadFailed = loadError && (
    <p className="ip-empty" role="alert">
      Impossible de charger toutes les icônes (connexion ?).{" "}
      <button type="button" className="ip-retry" onClick={() => { setLoadError(false); setAttempt((n) => n + 1); }}>Réessayer</button>
    </p>
  );

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
    if (e.key !== "Tab" || !boxRef.current) return;
    const items = [...boxRef.current.querySelectorAll("button:not([disabled]), input")];
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const nodesOf = (name) => TRAVEL_ICON_NODES[name] || full?.nodesOf(name) || null;
  const apply = (p = pick) => {
    if (!p?.nodes) return;
    pushRecent(p.name, p.nodes);
    onSelect({ icon: `tabler:${p.name}`, iconData: p.nodes, iconColor: tint });
  };
  const cell = (name, nodes = nodesOf(name)) => {
    if (!nodes) return null;
    const label = TRAVEL_LABELS[name] || name.replace(/-/g, " ");
    const on = pick?.name === name;
    return (
      <button key={name} type="button" className={`ip-cell${on ? " is-on" : ""}`} title={label} aria-label={label} aria-pressed={on} onClick={() => setPick({ name, nodes })} onDoubleClick={() => apply({ name, nodes })}>
        <Icon data={nodes} size={22} color={tint} />
      </button>
    );
  };

  let body;
  if (match) {
    const travel = [...new Set(TRAVEL_GROUPS.flatMap((g) => g.icons.map(([n]) => n)))].filter(match);
    const others = full ? full.names.filter((n) => !TRAVEL_LABELS[n] && match(n)) : [];
    const list = [...travel, ...others];
    body = (
      <>
        {loadFailed || <p className="ip-count" aria-live="polite">{full ? `${list.length} icône${list.length > 1 ? "s" : ""}` : "Recherche dans toutes les icônes…"}</p>}
        {list.length > 0 ? <div className="ip-grid">{list.slice(0, limit).map((n) => cell(n))}</div> : full && <p className="ip-empty">Aucune icône pour « {q} ». Essayez un mot plus simple (avion, hôtel, repas…).</p>}
        {list.length > limit && <button type="button" className="ip-more" onClick={() => setLimit((l) => l + PAGE)}>Afficher plus</button>}
      </>
    );
  } else if (tab === "travel") {
    body = TRAVEL_GROUPS.map((g) => (
      <section key={g.key} className="ip-group" aria-label={g.label}>
        <h4>{g.label}</h4>
        <div className="ip-grid">{g.icons.map(([n]) => cell(n))}</div>
      </section>
    ));
  } else if (tab === "recent") {
    body = recent.length ? <div className="ip-grid">{recent.map((r) => cell(r.name, r.nodes))}</div> : <p className="ip-empty">Les icônes que vous choisissez apparaîtront ici.</p>;
  } else {
    body = full ? (
      <>
        <p className="ip-count">{full.names.length} icônes · Tabler Icons</p>
        <div className="ip-grid">{full.names.slice(0, limit).map((n) => cell(n))}</div>
        {full.names.length > limit && <button type="button" className="ip-more" onClick={() => setLimit((l) => l + PAGE)}>Afficher plus</button>}
      </>
    ) : (
      loadFailed || <p className="ip-count" role="status">Chargement des icônes…</p>
    );
  }

  return (
    <div className="ip-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={onKey}>
      <div ref={boxRef} className="ip-box" role="dialog" aria-modal="true" aria-labelledby="ip-title">
        <header className="ip-head">
          <h3 id="ip-title">Choisir une icône</h3>
          <button type="button" className="ip-x" aria-label="Fermer" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="ip-tools">
          <input ref={searchRef} type="search" className="ed-input ip-search" placeholder="Rechercher : avion, hôtel, repas, mosquée, plage…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} aria-label="Rechercher une icône" />
          {!match && (
            <div className="ip-tabs" role="tablist" aria-label="Catégories">
              {[["travel", "Voyage"], ["recent", "Récentes"], ["all", "Toutes"]].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setLimit(PAGE); }}>{l}</button>
              ))}
            </div>
          )}
        </div>
        <div className="ip-body">{body}</div>
        <footer className="ip-foot">
          <div className="ip-colors" role="radiogroup" aria-label="Couleur de l'icône">
            {ICON_COLORS.map(([label, c]) => (
              <button key={label} type="button" role="radio" aria-checked={tint === c} title={label} aria-label={label} className={`ip-swatch${c ? "" : " is-default"}`} style={c ? { background: c } : undefined} onClick={() => setTint(c)} />
            ))}
            <label className="ip-custom" title="Autre couleur">
              <input type="color" value={tint || "#1b1713"} onChange={(e) => setTint(e.target.value)} aria-label="Autre couleur" />
            </label>
          </div>
          <div className="ip-actions">
            <span className="ip-preview" aria-live="polite">
              {pick?.nodes ? <><Icon data={pick.nodes} size={26} color={tint} /> <span>{TRAVEL_LABELS[pick.name] || pick.name}</span></> : <span className="ip-none">Aucune icône choisie</span>}
            </span>
            {onClear && (value || data) && <button type="button" className="res-btn ghost" onClick={onClear}>Retirer l'icône</button>}
            <button type="button" className="res-btn primary" disabled={!pick?.nodes} onClick={() => apply()}>Utiliser</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
