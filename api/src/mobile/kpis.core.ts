import { addDays, daysBetween } from "../reservations/travel-dates";
import type { DossierItem } from "./dossiers.core";

/**
 * Pilotage : chiffres d'une période, séries par jour, provenance des
 * dossiers et variation par rapport à la période précédente de même durée
 * — fonctions pures (api/test/mobile-gaps.test.ts).
 */

const ACTIVE = ["pending", "confirmed", "paid", "completed"];
const round = (n: number) => Math.round(n * 100) / 100;

export interface KpiStats {
  reservations: number;
  sales: number;
  seats: number;
  cancelled: number;
  collected: number;
  avgBasket: number;
}

/** Chiffres des réservations d'une période [from, to] (règlements par avoir exclus de l'encaissé). */
export function periodStats(list: DossierItem[], from: string, to: string): KpiStats {
  const inPeriod = (d: string) => d >= from && d <= to;
  const created = list.filter((i) => inPeriod(i.createdAt.slice(0, 10)));
  const sold = created.filter((i) => ACTIVE.includes(i.summary.status));
  const payments = list.flatMap((i) => i.payments).filter((p) => inPeriod(p.date) && p.method !== "credit");
  return {
    reservations: sold.length,
    sales: round(sold.reduce((s, i) => s + i.summary.total, 0)),
    seats: sold.reduce((s, i) => s + i.summary.pax, 0),
    cancelled: created.filter((i) => i.summary.status === "cancelled").length,
    collected: round(payments.reduce((s, p) => s + p.amount, 0)),
    avgBasket: sold.length ? Math.round(sold.reduce((s, i) => s + i.summary.total, 0) / sold.length) : 0,
  };
}

/** Période précédente de même durée, juste avant [from, to]. */
export function previousPeriod(from: string, to: string) {
  const days = daysBetween(from, to) + 1;
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(days - 1)), to: prevTo };
}

/** Variation en % (arrondie) ; null si la période précédente est à zéro. */
export const variationPct = (current: number, previous: number) => (previous > 0 ? Math.round(((current - previous) / previous) * 100) : null);

export function kpiInsights(reservations: DossierItem[], prospects: DossierItem[], from: string, to: string) {
  const inPeriod = (d: string) => d >= from && d <= to;
  const days = Math.max(1, daysBetween(from, to) + 1);
  const series = Array.from({ length: days }, (_, i) => ({ date: addDays(from, i), revenue: 0, collected: 0, newDossiers: 0, reservations: 0 }));
  const at = new Map(series.map((p) => [p.date, p]));
  for (const r of reservations) {
    const day = at.get(r.createdAt.slice(0, 10));
    if (day) {
      day.newDossiers++;
      if (ACTIVE.includes(r.summary.status)) {
        day.reservations++;
        day.revenue = round(day.revenue + r.summary.total);
      }
    }
    for (const p of r.payments) {
      const d = p.method !== "credit" ? at.get(p.date) : undefined;
      if (d) d.collected = round(d.collected + p.amount);
    }
  }
  for (const p of prospects) {
    const day = at.get(p.createdAt.slice(0, 10));
    if (day) day.newDossiers++;
  }
  // Provenance : site, chat, WhatsApp, devis, saisie manuelle (réservations et prospects de la période).
  const sources = new Map<string, { source: string; dossiers: number; reservations: number; revenue: number }>();
  const bump = (source: string, reservation: boolean, revenue: number) => {
    const s = sources.get(source) ?? { source, dossiers: 0, reservations: 0, revenue: 0 };
    s.dossiers++;
    if (reservation) {
      s.reservations++;
      s.revenue = round(s.revenue + revenue);
    }
    sources.set(source, s);
  };
  for (const r of reservations) if (inPeriod(r.createdAt.slice(0, 10)) && r.summary.status !== "cancelled") bump(r.summary.source, true, r.summary.total);
  for (const p of prospects) if (inPeriod(p.createdAt.slice(0, 10))) bump(p.summary.source, false, 0);
  const current = periodStats(reservations, from, to);
  const prev = previousPeriod(from, to);
  const previous = periodStats(reservations, prev.from, prev.to);
  return {
    series,
    sources: [...sources.values()].sort((a, b) => b.dossiers - a.dossiers || a.source.localeCompare(b.source)),
    previous: { ...prev, ...previous },
    variation: {
      sales: variationPct(current.sales, previous.sales),
      collected: variationPct(current.collected, previous.collected),
      reservations: variationPct(current.reservations, previous.reservations),
      seats: variationPct(current.seats, previous.seats),
    },
  };
}
