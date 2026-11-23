import { lazy, Suspense, useRef, useState } from "react";
import Icon from "../icons/Icon";
import "../styles/IconPicker.css";

// La fenêtre (et ses ≈ 6 600 icônes) n'est chargée qu'à l'ouverture.
const IconPicker = lazy(() => import("./IconPicker"));

/**
 * Champ « Icône » du dashboard : l'icône actuelle (Tabler, ou emoji d'avant) et
 * un bouton qui ouvre la fenêtre de choix. `onChange({ icon, iconData, iconColor })`
 * en un seul appel (les trois champs sont enregistrés ensemble).
 * `compact` : bouton carré seul (lignes d'éléments).
 */
export default function IconField({ label, value, data, color, onChange, compact = false }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null);
  const close = () => {
    setOpen(false);
    btnRef.current?.focus();
  };
  const preview = <Icon value={value} data={data} color={color} size={compact ? 20 : 18} emoji />;
  const button = (
    <button
      ref={btnRef}
      type="button"
      className={compact ? "ip-field-square" : "ip-field-btn"}
      aria-haspopup="dialog"
      aria-label={compact ? "Choisir une icône" : undefined}
      title={compact ? "Choisir une icône" : undefined}
      onClick={() => setOpen(true)}
    >
      {preview || <span className="ip-field-empty" aria-hidden="true">+</span>}
      {!compact && <span>{value || data ? "Changer d'icône" : "Choisir une icône"}</span>}
    </button>
  );
  return (
    <>
      {compact ? button : (
        <div className="ed-field">
          {label && <span className="ed-field-label">{label}</span>}
          {button}
        </div>
      )}
      {open && (
        <Suspense fallback={null}>
          <IconPicker
            value={value}
            data={data}
            color={color}
            onClose={close}
            onSelect={(v) => {
              onChange(v);
              close();
            }}
            onClear={() => {
              onChange({ icon: "", iconData: null, iconColor: "" });
              close();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
