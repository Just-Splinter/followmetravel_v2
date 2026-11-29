// Activités en option d'un voyage (rubrique « Suppléments » de l'éditeur), telles que la fiche
// voyage les présente au client : nom, icône, prix par personne, description, ce qui est inclus
// et jours du programme concernés. Même contenu que « Voir le détail » à la réservation.

const clean = (v) => String(v ?? "").trim();
/** « * Îles des Princes » / « - Bursa » / « • Bosphore » → texte sans puce saisie à la main. */
const stripBullet = (s) => clean(s).replace(/^[*\-•·–]\s*/, "").trim();

/**
 * @param {object} pkg  voyage (packageFromDoc : suppliments, days)
 * @returns {{ key: string, label: string, price: number, mandatory: boolean, description: string,
 *   includes: string[], days: { n: number, title: string }[], icon: string, iconData: unknown, iconColor: string }[]}
 */
export function optionalActivities(pkg) {
  const days = Array.isArray(pkg?.days) ? pkg.days : [];
  return (Array.isArray(pkg?.suppliments) ? pkg.suppliments : [])
    .map((s, i) => {
      const label = clean(s?.label);
      if (!label) return null;
      const includes = (Array.isArray(s.includes) ? s.includes : String(s.includes ?? "").split("\n"))
        .map(stripBullet)
        .filter(Boolean);
      const linked = (Array.isArray(s.dayIds) ? s.dayIds : [])
        .map((id) => days.findIndex((d) => d && String(d.id) === String(id)))
        .filter((n) => n >= 0)
        .sort((a, b) => a - b)
        .map((n) => ({ n: n + 1, title: clean(days[n].title) }));
      return {
        key: clean(s.key || s.id) || `opt-${i}`,
        label,
        price: Math.max(0, Number(s.pricePerPax) || 0),
        mandatory: s.mandatory === true,
        description: clean(s.description),
        includes,
        days: linked,
        icon: clean(s.icon),
        iconData: s.iconData ?? null,
        iconColor: clean(s.iconColor),
      };
    })
    .filter(Boolean);
}

/**
 * Prix par voyageur d'une section-frais (Visa « 600 ») ; 0 si aucun. Même lecture que l'API
 * (pricing.ts : sectionFeePrice) : chiffres seulement, « 600 DH » → 600.
 */
export function sectionFeePrice(section) {
  const n = parseFloat(String(section?.price ?? "").replace(/[^\d,.]/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/**
 * Frais obligatoires d'un voyage (sections avec un prix et « Obligatoire », ex. Visa 600 DH) :
 * ajoutés pour chaque voyageur à la réservation, annoncés à côté du prix « dès ».
 * @returns {{ label: string, price: number }[]}
 */
export function mandatoryFees(pkg) {
  return (Array.isArray(pkg?.sections) ? pkg.sections : [])
    .filter((s) => s?.mandatory === true && clean(s.title))
    .map((s) => ({ label: clean(s.title), price: sectionFeePrice(s) }))
    .filter((f) => f.price > 0);
}
