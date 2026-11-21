// État partagé du Concierge entre l'accueil (barre du hero), le lanceur
// flottant (monté une seule fois dans PublicShell) et le panneau du chat :
// une seule conversation, ouverte depuis n'importe quelle entrée. Petit store
// externe (useSyncExternalStore), sans fournisseur React.
import { useEffect, useSyncExternalStore } from "react";

let state = {
  open: false,
  /** Première action du visiteur à envoyer dès que la session est ouverte : { text, answer? }. */
  pending: null,
  /** Voyage consulté (fiche) : contexte des messages et du message WhatsApp. */
  page: { packageId: null, packageTitle: null },
  /** Dernières cartes reçues dans la conversation (colonne « Votre sélection »). */
  cards: [],
  /** Barre du Concierge de l'accueil à l'écran : la pastille flottante s'efface (une seule entrée visible). */
  heroInView: false,
};
let returnFocus = null;
const listeners = new Set();

const emit = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const snapshot = () => state;

export const conciergeState = snapshot;

/** Ouvre le panneau ; `action` (facultative) est envoyée à l'ouverture de la session. */
export function openConcierge({ action = null, focusBack = null } = {}) {
  returnFocus = focusBack || (typeof document !== "undefined" ? document.activeElement : null);
  emit({ open: true, pending: action || state.pending });
}

/** Ferme le panneau et rend le focus à l'élément qui l'a ouvert. */
export function closeConcierge() {
  emit({ open: false, pending: null });
  const el = returnFocus;
  returnFocus = null;
  if (el && typeof el.focus === "function" && el.isConnected) setTimeout(() => el.focus(), 0);
}

/** Action en attente, lue une seule fois par le panneau. */
export function takePendingAction() {
  const p = state.pending;
  if (p) emit({ pending: null });
  return p;
}

/** Action ajoutée alors que le panneau est déjà ouvert (puce de l'accueil). */
export function queueAction(action) {
  emit({ open: true, pending: action });
}

export function setConversationCards(cards) {
  const next = Array.isArray(cards) ? cards : [];
  const same = next.length === state.cards.length && next.every((c, i) => c.packageId === state.cards[i]?.packageId);
  if (!same) emit({ cards: next });
}

export function setHeroInView(v) {
  if (state.heroInView !== !!v) emit({ heroInView: !!v });
}

export function useConcierge() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Fiche voyage : déclare le voyage consulté tant que la page est affichée. */
export function useConciergePage({ packageId, packageTitle }) {
  useEffect(() => {
    if (!packageId && !packageTitle) return undefined;
    emit({ page: { packageId: packageId || null, packageTitle: packageTitle || null } });
    return () => {
      if (state.page.packageId === (packageId || null)) emit({ page: { packageId: null, packageTitle: null } });
    };
  }, [packageId, packageTitle]);
}
