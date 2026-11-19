// Formules d'un programme Omra → cartes du parcours de réservation.
import { cityLabel, hotelName, tierLabel } from "../../services/omra";
import { stayCities } from "../omraView";

/** Formules Omra ouvertes → cartes du parcours (hôtels par ville, prix « dès »). */
export function omraFormulaCards(pkg, locale) {
  const cities = stayCities(pkg);
  return (pkg.formulas || [])
    .filter((f) => !f.closed)
    .map((f) => {
      const prices = Object.values(f.prices || {}).map(Number).filter((n) => n > 0);
      return {
        id: f.id,
        label: tierLabel((pkg.tiers || []).find((x) => x.id === f.tierId), locale),
        hotels: cities
          .filter((c) => hotelName(f[c], locale))
          .map((c) => ({ city: c, cityLabel: cityLabel(c, locale), name: hotelName(f[c], locale), stars: f[c]?.stars || 0 })),
        from: prices.length ? Math.min(...prices) : 0,
      };
    });
}
