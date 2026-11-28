// Programme source d'un voyage ou d'une Omra importé(e) : le PDF ou l'image d'origine
// (brochure gardée dans le bucket privé, services/brochure.js). Bouton pour l'ouvrir dans un
// onglet, et panneau qui l'affiche à côté de l'éditeur pour comparer avec la fiche.
import { useEffect, useState } from "react";
import { ExternalLink, FileText, RefreshCw } from "lucide-react";
import { brochureLink } from "../services/brochure";
import { kindLabel, openSource } from "../services/sourceDocument";
import "../styles/SourceDocument.css";

/**
 * Bouton « Programme source ». `onOpen` remplace l'ouverture dans un onglet (ex. éditeur :
 * afficher la source dans le panneau d'aperçu). `iconOnly` : bouton icône (cartes, listes).
 */
export function SourceButton({ brochure, className = "", iconOnly = false, label = "Programme source", onOpen, onError }) {
  const [busy, setBusy] = useState(false);
  if (!brochure) return null;
  const title = `${label} : ${brochure.name || kindLabel(brochure)} (${kindLabel(brochure)} importé)`;
  const click = async (e) => {
    e.stopPropagation();
    if (onOpen) { onOpen(); return; }
    setBusy(true);
    try {
      await openSource(brochure);
    } catch (err) {
      onError?.(err?.message || "Ouverture de la source impossible.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className={className} onClick={click} disabled={busy} title={title} aria-label={title}>
      <FileText size={15} strokeWidth={1.7} aria-hidden="true" />
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

/**
 * Source affichée dans un panneau (PDF dans la visionneuse du navigateur, image entière).
 * Le lien signé vaut 10 minutes : le fichier déjà affiché reste visible ; « Recharger »
 * en demande un nouveau.
 */
export function SourcePane({ brochure }) {
  const [state, setState] = useState({ url: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    brochureLink(brochure.fileId)
      .then((url) => alive && setState({ url, error: null, loading: false }))
      .catch((e) => alive && setState({ url: null, error: e?.message || "Source introuvable.", loading: false }));
    return () => { alive = false; };
  }, [brochure.fileId, nonce]);
  const load = () => {
    setState((st) => ({ ...st, loading: true, error: null }));
    setNonce((n) => n + 1);
  };

  const isPdf = brochure.mimeType === "application/pdf";
  return (
    <div className="src-pane">
      <div className="src-pane-bar">
        <FileText size={14} aria-hidden="true" />
        <span className="src-pane-name" title={brochure.name}>{brochure.name || "Programme source"}</span>
        <button type="button" className="src-pane-btn" onClick={load} disabled={state.loading} title="Recharger la source" aria-label="Recharger la source">
          <RefreshCw size={13} />
        </button>
        {state.url && (
          <a className="src-pane-btn" href={state.url} target="_blank" rel="noopener noreferrer" title="Ouvrir dans un nouvel onglet">
            <ExternalLink size={13} aria-hidden="true" /> <span>Onglet</span>
          </a>
        )}
      </div>
      <div className="src-pane-view">
        {state.error ? (
          <p className="src-pane-msg" role="alert">{state.error}</p>
        ) : !state.url ? (
          <p className="src-pane-msg">Chargement de la source…</p>
        ) : isPdf ? (
          <iframe key={state.url} src={`${state.url}#view=FitH`} title={`Programme source : ${brochure.name}`} />
        ) : (
          <div className="src-pane-img"><img src={state.url} alt={`Programme source : ${brochure.name}`} /></div>
        )}
      </div>
    </div>
  );
}
