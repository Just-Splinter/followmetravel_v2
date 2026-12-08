import { parseJSON, parsePrice, type PackageData } from "../reservations/pricing";

/**
 * Changement de prix d'un package (mise à jour en masse du dashboard, prix
 * du catalogue de l'app) : +/- % et/ou +/- DH, arrondi au multiple voulu,
 * sur le prix « à partir de », les tarifs des chambres et/ou les
 * suppléments de départ. Les réservations existantes ne bougent pas.
 */
export function priceChange(
  data: Record<string, unknown>,
  o: { percent: number; amount: number; roundTo: number; apply: { base?: boolean; rooms?: boolean; departures?: boolean } },
) {
  const adjust = (v: number) => Math.max(0, Math.round((v * (1 + o.percent / 100) + o.amount) / o.roundTo) * o.roundTo);
  const blob = parseJSON<PackageData & Record<string, any>>(data.data, {});
  const top: Record<string, unknown> = {};
  const before = Number(data.basePrice) || parsePrice(blob.basePrice);
  let after = before;
  if (o.apply.base && before > 0) {
    after = adjust(before);
    top.basePrice = after;
    blob.basePrice = String(after);
  }
  if (o.apply.rooms) {
    for (const cat of blob.hotelCategories || []) {
      for (const h of cat.hotels || []) {
        h.cols = (h.cols || []).map((c) => (parsePrice(c) > 0 ? String(adjust(parsePrice(c))) : c));
      }
    }
  }
  if (o.apply.departures) {
    for (const d of blob.departureDates || []) {
      const s = Number(d.supplement) || 0;
      // Seules les dates avec un supplément bougent ; une remise (négatif) suit le même %.
      if (s) d.supplement = s > 0 ? adjust(s) : -adjust(-s);
      // Suppléments par hôtel et par type de chambre (docs/tarifs-par-depart.md) : même règle.
      for (const h of d.hotelSupplements || []) {
        for (const [k, v] of Object.entries(h.rooms || {})) {
          const n = Number(v) || 0;
          if (n && h.rooms) h.rooms[k] = n > 0 ? adjust(n) : -adjust(-n);
        }
      }
    }
    // Tarifs par période : le supplément par personne de chaque période suit la même règle.
    for (const p of Array.isArray(blob.tariffPeriods) ? blob.tariffPeriods : []) {
      const s = Number(p?.supplement) || 0;
      if (s) p.supplement = s > 0 ? adjust(s) : -adjust(-s);
    }
  }
  // Tarifs par période : les prix des chambres de chaque période suivent l'option « chambres ».
  if (o.apply.rooms) {
    for (const p of Array.isArray(blob.tariffPeriods) ? blob.tariffPeriods : []) {
      for (const f of Object.values(p?.formules || {})) {
        for (const h of Object.values((f as { hotels?: Record<string, { cols?: unknown[] }> })?.hotels || {})) {
          if (Array.isArray(h?.cols)) h.cols = h.cols.map((c) => (c !== null && c !== undefined && parsePrice(c) > 0 ? String(adjust(parsePrice(c))) : c));
        }
      }
    }
  }
  return { patch: { ...top, data: JSON.stringify(blob) }, top, before, after };
}
