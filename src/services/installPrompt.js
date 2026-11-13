// Invitation à installer l'application (PWA) : Chrome, Edge et Samsung
// Internet émettent `beforeinstallprompt` au chargement ; on le garde pour
// le bouton discret « Installer l'app » (jamais de fenêtre automatique).
// iPhone : pas d'événement, une explication (Partager → écran d'accueil).
// Importé une fois au démarrage (main.jsx), avant que l'événement parte.

let deferred = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn(!!deferred));

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // pas de mini-barre automatique : le bouton suffit
    deferred = e;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

/** Le navigateur propose l'installation (bouton à afficher). */
export const canInstall = () => !!deferred;

/** Déjà ouverte comme application (écran d'accueil). */
export function isStandalone() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || window.navigator?.standalone === true;
}

/** Suivre la disponibilité de l'installation ; renvoie la fonction de désabonnement. */
export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Ouvre la fenêtre d'installation du navigateur (au clic). true : installée. */
export async function promptInstall() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  notify();
  e.prompt();
  const choice = await e.userChoice.catch(() => null);
  return choice?.outcome === "accepted";
}
