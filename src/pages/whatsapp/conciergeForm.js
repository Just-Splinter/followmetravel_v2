// Console › Chat du site : réglages du Concierge (nom, promesse, avatar, puces
// d'inspiration, tranches de budget), rangés dans le réglage `webchat`
// (webchat.concierge). Logique pure, testée dans conciergeForm.test.js.
import { CONCIERGE_DEFAULTS, MAX_BUDGET_BANDS, MAX_INSPIRATIONS, safeAvatarUrl } from "../../marketing/concierge/concierge";

/** Bornes de l'API (parseConcierge) : codes de 24 caractères, libellés de 40, nom de 60, promesse de 140. */
export const LIMITS = { value: 24, label: 40, name: 60, promise: 140, minBand: 100 };
/** Code réservé à la puce « Je ne sais pas encore », ajoutée par le serveur. */
export const MOOD_ANY = "any";
/** Même règle que l'API : la promesse ne dit jamais « 24h/24 » (conseillers aux heures d'ouverture). */
export const ROUND_THE_CLOCK = /24\s*h?\s*(?:\/|sur)\s*24|24\s*\/\s*7|\bh24\b/i;

/** Code d'une puce : minuscules, sans accent ni espace (« Culture & découverte » → « culture-decouverte »). */
export function slugValue(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, LIMITS.value)
    .replace(/-+$/, "");
}

/** Code d'une tranche de budget, déduit de son plafond (« lte-7000 », « plus » pour la tranche ouverte). */
export const bandValue = (max) => (max ? `lte-${max}` : "plus");

/** Puces affichées dans l'éditeur : celles du réglage, sinon celles du site par défaut. */
export function editableInspirations(concierge) {
  const list = Array.isArray(concierge?.inspirations) ? concierge.inspirations : [];
  return list.length ? list : CONCIERGE_DEFAULTS.fr.inspirations.map((o) => ({ ...o }));
}

/**
 * Valeur enregistrée : textes nettoyés (vides = défauts du site), puces avec
 * un code, tranches triées par plafond croissant (la tranche sans plafond en
 * dernier, une seule), codes des tranches recalculés.
 */
export function normalizeConcierge(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const seen = new Set();
  const inspirations = [];
  for (const o of Array.isArray(c.inspirations) ? c.inspirations : []) {
    const label = String(o?.label || "").trim().slice(0, LIMITS.label);
    const value = slugValue(o?.value) || slugValue(label);
    if (!label || !value || value === MOOD_ANY || seen.has(value)) continue;
    seen.add(value);
    inspirations.push({ value, label });
    if (inspirations.length >= MAX_INSPIRATIONS) break;
  }

  const bands = [];
  let open = false;
  for (const b of Array.isArray(c.budgetBands) ? c.budgetBands : []) {
    const label = String(b?.label || "").trim().slice(0, LIMITS.label);
    const n = Math.round(Number(b?.max));
    const max = Number.isFinite(n) && n >= LIMITS.minBand ? n : null;
    if (!label) continue;
    if (max === null) {
      if (open) continue;
      open = true;
    } else if (bands.some((x) => x.max === max)) continue;
    bands.push({ label, max });
  }
  bands.sort((a, b) => (a.max === null) - (b.max === null) || (a.max || 0) - (b.max || 0));

  return {
    name: String(c.name || "").trim().slice(0, LIMITS.name),
    promise: String(c.promise || "").trim().slice(0, LIMITS.promise),
    avatarUrl: safeAvatarUrl(c.avatarUrl),
    inspirations,
    budgetBands: bands.slice(0, MAX_BUDGET_BANDS).map((b) => ({ value: bandValue(b.max), label: b.label, max: b.max })),
  };
}

/** Libellé proposé pour une tranche (« Moins de 7 000 DH », « Plus de 15 000 DH »). */
export function suggestBandLabel(max, previousMax) {
  const nf = new Intl.NumberFormat("fr-MA");
  if (max) return previousMax ? `${nf.format(previousMax)} à ${nf.format(max)} DH` : `Moins de ${nf.format(max)} DH`;
  return previousMax ? `Plus de ${nf.format(previousMax)} DH` : "";
}
