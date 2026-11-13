// Mise en phrase des changements du journal d'activité (page Journal et
// onglet Historique d'un dossier). Une modification est enregistrée par l'API
// en paires { champ: [avant, après] } ; une création ou une suppression de
// compte en valeurs simples { email, roles }.

export const FIELD_LABELS = {
  status: "Statut", payments: "Paiements", participants: "Voyageurs", totalEstimate: "Total", schedule: "Échéancier",
  costs: "Coûts", assignedTo: "Conseiller", hotels: "Hôtels", dateFrom: "Départ", dateTo: "Retour", travelStart: "Date de départ",
  travelEnd: "Date de retour", userName: "Client", supplements: "Suppléments", cancelledAt: "Annulée le", invoiceNumber: "Facture",
  name: "Nom", email: "Email", roles: "Rôles", password: "Mot de passe", title: "Titre", internalNotes: "Notes internes",
  "dossiersDésassignés": "Dossiers désassignés",
};

const STATUS_LABELS = {
  pending: "En attente", confirmed: "Confirmée", paid: "Payée", cancelled: "Annulée", completed: "Terminée",
  published: "Publié", draft: "Brouillon", active: "Actif", inactive: "Inactif",
};
const ROLE_LABELS = { admin: "Administrateur", agent: "Conseiller", accounting: "Comptable" };

const money = (n) => `${Math.round(n).toLocaleString("fr-FR")} DH`;

/** Total des paiements d'une valeur `payments` (JSON ou tableau), null si illisible. */
function paidTotal(v) {
  try {
    const list = typeof v === "string" ? (v ? JSON.parse(v) : []) : v ?? [];
    return Array.isArray(list) ? list.reduce((s, p) => s + (Number(p?.amount) || 0), 0) : null;
  } catch {
    return null;
  }
}

/** Valeur lisible, ou null si elle est trop longue / structurée pour une ligne. */
function readable(key, v, nameOf) {
  if (v === null || v === undefined || v === "") return "—";
  if (key === "assignedTo") return nameOf?.(v) || String(v);
  if (key === "status") return typeof v === "boolean" ? (v ? "actif" : "désactivé") : STATUS_LABELS[v] || String(v);
  if (key === "roles") {
    const list = Array.isArray(v) ? v : String(v).split(/,\s*/).filter(Boolean);
    return list.map((r) => ROLE_LABELS[r] || r).join(", ") || "aucun";
  }
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "object") return null;
  const s = String(v);
  return s.length > 60 ? null : s;
}

// Liste de rôles enregistrée telle quelle (ancien format, ou création de
// compte) : une valeur, pas une paire avant/après.
const isPair = (key, v) => Array.isArray(v) && v.length === 2 && !(key === "roles" && v.every((x) => typeof x === "string"));

/**
 * @param {Record<string, unknown> | null | undefined} changes
 * @param {{ nameOf?: (userId: string) => string | undefined }} [opts]
 */
export function describeChanges(changes, { nameOf } = {}) {
  if (!changes || typeof changes !== "object") return "";
  return Object.entries(changes)
    .map(([key, v]) => {
      const label = FIELD_LABELS[key] || key;
      if (isPair(key, v)) {
        const [before, after] = v;
        if (key === "payments") {
          const b = paidTotal(before);
          const a = paidTotal(after);
          if (b !== null && a !== null) return `${label} : ${money(b)} → ${money(a)} encaissés`;
        }
        const b = readable(key, before, nameOf);
        const a = readable(key, after, nameOf);
        return b === null || a === null ? `${label} modifié(s)` : `${label} : ${b} → ${a}`;
      }
      const s = readable(key, v, nameOf);
      return s === null ? label : `${label} : ${s}`;
    })
    .join(" · ");
}
