// Outils de routage des deux modes du back-office (Admin /dashboard, Console /console).
import { Navigate, useLocation, useSearchParams } from "react-router-dom";

/**
 * Onglet ou rubrique rangé à une autre place (anciens liens, liens internes des pages) :
 * redirige en gardant tous les paramètres de l'URL. `elsewhere` : clé → chemin (LEGACY).
 */
export function TabGate({ elsewhere, param = "tab", children }) {
  const [params] = useSearchParams();
  const { search, hash, pathname } = useLocation();
  const key = params.get(param);
  const to = key ? elsewhere[key] : null;
  if (to && to !== pathname) return <Navigate to={`${to}${search}${hash}`} replace />;
  return children;
}

/** Page déplacée : même paramètres d'URL, nouvelle adresse. */
export function Moved({ to }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

/**
 * Ancienne page Paramètres (/dashboard/settings?rubrique=…) : réglages en Console, contenu du
 * site en Admin › Marketing. Sans rubrique : la fiche agence (gérant) ou le contenu du site.
 */
export function SettingsMoved({ elsewhere, isAdmin }) {
  const [params] = useSearchParams();
  const { search, hash } = useLocation();
  const r = params.get("rubrique");
  const to = (r && elsewhere[r]) || (isAdmin ? "/console/agence" : "/dashboard/contenu");
  return <Navigate to={`${to}${search}${hash}`} replace />;
}
