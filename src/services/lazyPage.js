import { createElement, lazy } from "react";

/**
 * Page publique chargée à la demande (React.lazy), qu'on peut aussi charger
 * à l'avance : `Page.preload()`. Une fois le module chargé, la page est rendue
 * directement, sans passer par <Suspense> — la page d'arrivée, préchargée
 * avant le premier rendu (main.jsx), s'affiche donc sans écran « Chargement… ».
 */
export function lazyPage(load) {
  let Loaded = null;
  let pending = null;
  const preload = () =>
    (pending ??= load().then(
      (mod) => {
        Loaded = mod.default;
        return mod;
      },
      (err) => {
        pending = null; // nouvelle tentative au prochain rendu
        throw err;
      },
    ));
  const Lazy = lazy(preload);
  function Page(props) {
    return createElement(Loaded || Lazy, props);
  }
  Page.preload = preload;
  return Page;
}
