// Statuts d'après le terrain, sans saisie : « Payée » quand le solde est encaissé, « Terminée » le
// lendemain du retour d'un dossier soldé. Un client revenu qui doit encore de l'argent reste
// « Confirmée » (il apparaît dans les relances et l'échéancier) jusqu'à son dernier paiement.
// Appliqué par la tâche de fond du parcours de réservation (BookingService.runLifecycle).
import type { Agency } from "../agency/agency";
import { financeOf } from "../finance/schedule";

export type AutoStatus = { to: "paid" | "completed"; reason: string };

/** Statuts que la synchronisation peut faire avancer. */
export const SYNC_STATUSES = ["confirmed", "paid"];

export function autoStatus(data: Record<string, unknown>, createdAt: Date, agency: Agency, today: string): AutoStatus | null {
  const status = String(data.status ?? "pending");
  if (!SYNC_STATUSES.includes(status)) return null;
  // Pré-réservation encore dans son parcours : c'est la tâche du parcours qui la fait avancer.
  if (data.bookingStep) return null;
  const f = financeOf(data, createdAt, agency, today);
  // Sans prix, « soldé » n'a pas de sens : le gérant décide.
  if (!(f.total > 0)) return null;
  const settled = f.paid >= f.total - 0.005;
  if (!settled) return null;
  const end = f.travel?.travelEnd ?? f.travel?.travelStart ?? null;
  if (end && today > end) return { to: "completed", reason: "Voyage terminé et dossier soldé : passé à « Terminée » automatiquement" };
  if (status === "confirmed") return { to: "paid", reason: "Solde encaissé : passé à « Payée » automatiquement" };
  return null;
}
