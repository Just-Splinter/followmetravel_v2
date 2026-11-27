// Fenêtre « { } Variable » de l'éditeur d'e-mails : recherche, rubriques, nom lisible +
// valeur d'exemple ; ↑ ↓ Entrée au clavier, Échap pour fermer. Une recherche qui ne
// correspond à aucune variable connue propose de l'insérer comme variable personnalisée.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { EMAIL_VARIABLE_GROUPS, EMAIL_VARIABLE_INDEX } from "../../services/emailVariables";
import { normalizeKey, searchVariables } from "./variableTokens";

/** Bouton qui ouvre la fenêtre. */
export function VariableButton({ onClick, label = "Variable", small = false, open = false, field }) {
  return (
    <button
      data-var-anchor={field}
      type="button"
      className={`mm-varbtn${small ? " sm" : ""}${open ? " is-open" : ""}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-haspopup="dialog"
      aria-expanded={open}
      title="Insérer une variable (ou tapez {{ dans le texte)"
    >
      <code aria-hidden="true">{"{ }"}</code>
      <span className="mm-varbtn-label">{label}</span>
    </button>
  );
}

/**
 * `anchor` : bouton (ou champ) sous lequel s'ouvre la fenêtre, aligné à droite ; la
 * fenêtre est rendue dans un parent positionné (position: relative).
 */
export function VariablePicker({ anchor, onPick, onClose }) {
  const boxRef = useRef(null);
  const listRef = useRef(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(null);
  const [hl, setHl] = useState(0);

  const groups = useMemo(() => searchVariables(query, group), [query, group]);
  const flat = useMemo(() => groups.flatMap((g) => g.variables.map((v) => v.key)), [groups]);
  const custom = normalizeKey(query);
  const offerCustom = custom.length > 1 && !EMAIL_VARIABLE_INDEX[custom];
  const options = offerCustom ? [...flat, `custom:${custom}`] : flat;
  const active = Math.min(hl, Math.max(0, options.length - 1));

  // Position sous l'ancre, bord droit aligné, dans le parent positionné.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const parent = box?.offsetParent;
    if (!box || !parent || !anchor) return;
    const p = parent.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    box.style.top = `${Math.round(a.bottom - p.top + 6)}px`;
    box.style.right = `${Math.max(0, Math.round(p.right - a.right))}px`;
  }, [anchor]);

  // Clic en dehors : fermer (le bouton d'ouverture gère lui-même son clic).
  useEffect(() => {
    const down = (e) => {
      if (boxRef.current?.contains(e.target) || anchor?.contains(e.target)) return;
      onClose({ refocus: false });
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [anchor, onClose]);

  useEffect(() => {
    listRef.current?.querySelector(".mm-vp-opt.is-hl")?.scrollIntoView({ block: "nearest" });
  }, [active, options.length]);

  const pick = (opt) => {
    if (!opt) return;
    onPick(opt.startsWith("custom:") ? opt.slice(7) : opt);
  };

  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHl((h) => Math.min(Math.min(h, options.length - 1) + 1, options.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHl((h) => Math.max(Math.min(h, options.length - 1) - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(options[active]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose({ refocus: true }); }
  };

  const indexOf = new Map(flat.map((k, n) => [k, n]));
  return (
    <div ref={boxRef} className="mm-vp" role="dialog" aria-label="Insérer une variable" onKeyDown={onKey}>
      <label className="mm-vp-search">
        <Search size={14} aria-hidden="true" />
        <input
          autoFocus
          value={query}
          onChange={(e) => { setQuery(e.target.value); setHl(0); }}
          placeholder="Rechercher : date, montant, téléphone…"
          aria-label="Rechercher une variable"
          aria-controls="mm-vp-list"
          aria-activedescendant={options[active] ? `mm-vp-${options[active]}` : undefined}
        />
      </label>
      <div className="mm-vp-cats" role="group" aria-label="Rubriques">
        {[null, ...EMAIL_VARIABLE_GROUPS.map((g) => g.label)].map((g) => (
          <button
            key={g || "all"}
            type="button"
            className={group === g ? "is-on" : ""}
            aria-pressed={group === g}
            onClick={() => { setGroup(g); setHl(0); }}
          >
            {g || "Tout"}
          </button>
        ))}
      </div>
      <div className="mm-vp-list" id="mm-vp-list" role="listbox" ref={listRef}>
        {groups.map((g) => (
          <div key={g.label} role="group" aria-label={g.label}>
            <div className="mm-vp-gh">{g.label}</div>
            {g.variables.map((v) => {
              const idx = indexOf.get(v.key);
              const on = idx === active;
              return (
                <div
                  key={v.key}
                  id={`mm-vp-${v.key}`}
                  role="option"
                  aria-selected={on}
                  className={`mm-vp-opt${on ? " is-hl" : ""}`}
                  title={`{{${v.key}}} — ${v.description}`}
                  onMouseEnter={() => setHl(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(v.key)}
                >
                  <span>{v.label}</span>
                  <small>{v.preview}</small>
                </div>
              );
            })}
          </div>
        ))}
        {offerCustom && (
          <div
            id={`mm-vp-custom:${custom}`}
            role="option"
            aria-selected={active === options.length - 1}
            className={`mm-vp-opt mm-vp-custom${active === options.length - 1 ? " is-hl" : ""}`}
            onMouseEnter={() => setHl(options.length - 1)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(`custom:${custom}`)}
          >
            <span>Variable personnalisée <code>{`{{${custom}}}`}</code></span>
            <small>Entrée</small>
          </div>
        )}
        {!options.length && <p className="mm-vp-empty">Aucune variable. Tapez un nom pour créer une variable personnalisée.</p>}
      </div>
      {!query && <p className="mm-vp-foot">Variable personnalisée : tapez son nom dans la recherche.</p>}
    </div>
  );
}
