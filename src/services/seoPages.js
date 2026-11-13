import { useEffect, useState } from "react";
import { request } from "./api";
import { packageDestinationId, sameName } from "../marketing/destinations";

// SEO du site public piloté par l'API (GET /v1/seo/pages) : titre complet,
// description, H1, intro, FAQ et noindex de chaque page indexable, modifiables
// depuis le dashboard (SEO). Une seule requête par visite, partagée entre les
// pages, comme les avis Google. En cas d'échec (API sans ces routes : 404,
// réseau…) : { available: false } et chaque page garde ses valeurs actuelles.
let pending = null;

const EMPTY = { available: false, pages: [], byKey: new Map(), byPath: new Map(), destinations: [] };

/** Index des pages par clé (« package:<id> », « destination:<id> », « home »…) et par chemin. */
export function indexSeoPages(pages) {
  const list = Array.isArray(pages) ? pages.filter((p) => p && p.key) : [];
  return {
    available: true,
    pages: list,
    byKey: new Map(list.map((p) => [p.key, p])),
    byPath: new Map(list.map((p) => [p.path, p])),
    destinations: list.filter((p) => p.type === "destination"),
  };
}

export function fetchSeoPages() {
  pending ??= request("GET", "/v1/seo/pages")
    .then(indexSeoPages)
    .catch(() => EMPTY);
  return pending;
}

/** null pendant le chargement, puis { available, pages, byKey, byPath, destinations }. */
export function useSeoPages() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    fetchSeoPages().then((d) => alive && setData(d || EMPTY));
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

/** Page SEO d'une clé, ou null (chargement, API absente, page non indexable). */
export function useSeoPage(key) {
  const seo = useSeoPages();
  return (key && seo?.byKey.get(key)) || null;
}

/**
 * Arguments de usePageMeta : les valeurs de l'API quand la page existe
 * (titre complet tel quel, description, noindex), sinon celles de la page.
 */
export function withSeo(page, title, description, options = {}) {
  if (!page) return [title, description, options];
  const fields = page.fields || {};
  return [
    page.fullTitle || fields.title || title,
    fields.description || description,
    { ...options, exactTitle: !!page.fullTitle, noindex: !!options.noindex || !!fields.noindex },
  ];
}

/**
 * Page destination d'un voyage : d'après la destination renseignée sur le
 * package (`products.destinations`), sinon d'après son pays. null si l'API
 * ne publie pas de page pour cette destination.
 */
export function destinationPageForPackage(seo, doc) {
  const pages = seo?.destinations || [];
  if (!pages.length || !doc) return null;
  const id = packageDestinationId(doc);
  return (id && pages.find((p) => p.entityId === id)) || pages.find((p) => sameName(p.label, doc.country)) || null;
}

/** Chemin de la page d'une destination du CMS (id), ou null. */
export function destinationPagePath(seo, destId) {
  return (seo?.destinations || []).find((p) => p.entityId === destId)?.path || null;
}
