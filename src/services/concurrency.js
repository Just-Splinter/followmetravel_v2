// Écritures concurrentes (audit C2/C3) : le dashboard n'envoie que les champs qu'il a modifiés,
// avec la valeur qu'il avait lue (`expect`) ; l'API refuse (409 document_conflict) si quelqu'un
// d'autre a changé l'un de ces champs entre-temps — paiement d'un collègue, reçu du client,
// statut automatique. Les autres champs du document ne sont plus jamais réécrits.

/** L'API a refusé l'écriture : le document a changé depuis la lecture de l'écran. */
export const isConflict = (e) => e?.code === 409 && e?.type === "document_conflict";

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Champs que l'écran a modifiés par rapport au document lu (`base`), sans les attributs
 * système ($id, $updatedAt…) : `{ patch, expect }`, `patch` vide = rien à enregistrer.
 */
export function changedFields(base, next) {
  const patch = {};
  const expect = {};
  for (const [k, v] of Object.entries(next || {})) {
    if (k.startsWith("$") || same(v, base?.[k])) continue;
    patch[k] = v;
    expect[k] = base?.[k] ?? null;
  }
  return { patch, expect };
}

export const CONFLICT_MESSAGE =
  "Ce dossier a été modifié entre-temps (paiement, reçu, statut ou autre conseiller). Il vient d'être rechargé : vérifiez puis refaites votre modification.";
