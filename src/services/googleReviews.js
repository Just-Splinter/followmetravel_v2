import { useEffect, useState } from "react";
import { request } from "./api";

// Avis Google de l'agence, servis par l'API (GET /v1/reviews/google, gardés
// en cache côté serveur). Une seule requête par visite, partagée entre les
// sections de l'accueil. En cas d'échec : { enabled: false }, et le site garde
// ses témoignages du CMS.
let pending = null;

export function fetchGoogleReviews() {
  pending ??= request("GET", "/v1/reviews/google").catch(() => ({ enabled: false }));
  return pending;
}

/** null pendant le chargement, puis { enabled, rating, count, url, writeUrl, reviews }. */
export function useGoogleReviews() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    fetchGoogleReviews().then((d) => alive && setData(d || { enabled: false }));
    return () => { alive = false; };
  }, []);
  return data;
}
