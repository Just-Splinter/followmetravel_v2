import type { Agency } from "../agency/agency";
import { isPackageRow } from "../finance/finance.service";
import type { Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { parseJSON, type Departure, type PackageData } from "../reservations/pricing";
import { addDays, daysBetween, parseDayMonth } from "../reservations/travel-dates";
import type { DossierItem } from "./dossiers.core";

/**
 * Écran « Aujourd'hui » — construction pure à partir de l'index des dossiers
 * (api/test/mobile-today.test.ts : U-TODAY-01, U-TODAY-02).
 *
 * Argent de l'agence selon le rôle (SPECS §2) :
 *   admin       tout ;
 *   accounting  encaissements (jour, mois, évolution) — pas l'objectif ;
 *   agent       jamais : collectedMonth / collectedToday / monthTarget /
 *               deltaPrevMonthPct = null ; « mine » (son objectif, ses encaissements).
 * Portée : admin choisit (agency par défaut) ; agent : « me » forcé (ses
 * dossiers et les nouveaux non attribués) ; accounting : agency.
 */

export type TodayScope = "agency" | "me";

/** Départ du catalogue (JJ/MM, année facultative) correspondant à une date de départ AAAA-MM-JJ. */
export function departureForStart(blob: PackageData, startIso: string): Departure | null {
  const [y, m, d] = startIso.split("-").map(Number);
  return (blob.departureDates || []).find((dep) => {
    const p = parseDayMonth(dep.from);
    return !!p && p.day === d && p.month === m && (!p.year || p.year === y);
  }) ?? null;
}
const ACTIVE = ["pending", "confirmed", "paid"];
const DEPARTURE_DAYS = 60;
const PASSPORT_DAYS = 45;

export function effectiveScope(caller: Caller, requested: unknown): TodayScope {
  if (caller.isAdmin) return requested === "me" ? "me" : "agency";
  if (caller.roles.includes("agent")) return "me";
  return "agency";
}

export interface TodayInput {
  caller: Caller;
  scope: TodayScope;
  items: DossierItem[];
  agency: Agency;
  products: Row[];
  pending: { replies: number; posts: number; campaigns: number; requests: number };
  today: string;
  generatedAt: string;
}

const sum = (list: { amount: number }[]) => Math.round(list.reduce((s, p) => s + p.amount, 0) * 100) / 100;
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export function buildToday(i: TodayInput) {
  const { caller, scope, items, agency, today } = i;
  const monthStart = `${today.slice(0, 7)}-01`;
  const prevMonthStart = (() => {
    const d = new Date(`${monthStart}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1);
    return d.toISOString().slice(0, 10);
  })();
  // Même période le mois précédent (du 1er au même jour, borné à la fin du mois).
  const prevSameDay = (() => {
    const lastPrev = addDays(monthStart, -1);
    const candidate = `${prevMonthStart.slice(0, 8)}${today.slice(8, 10)}`;
    return candidate > lastPrev ? lastPrev : candidate;
  })();
  const reservations = items.filter((x) => x.summary.kind === "reservation");
  // Règlements par avoir exclus : ce n'est pas de l'argent encaissé.
  const payments = reservations.flatMap((r) => r.payments.filter((p) => p.method !== "credit").map((p) => ({ ...p, assignedTo: r.summary.assignedTo })));
  const month = payments.filter((p) => p.date >= monthStart && p.date <= today);
  const prev = payments.filter((p) => p.date >= prevMonthStart && p.date <= prevSameDay);
  const collectedMonth = sum(month);
  const collectedPrev = sum(prev);

  const role = caller.isAdmin ? "admin" : caller.roles.includes("agent") ? "agent" : "accounting";
  const money = role !== "agent";
  const mineScope = scope === "me";
  // Portée « me » : mes dossiers, plus les nouveaux encore attribués à personne.
  const mine = (x: DossierItem) => x.summary.assignedTo === caller.id;
  const inScope = (x: DossierItem) => !mineScope || mine(x) || (x.summary.isNew && !x.summary.assignedTo);

  const newRes = reservations.filter((x) => x.summary.isNew && inScope(x)).length;
  const newProspects = items.filter((x) => x.summary.kind === "prospect" && x.summary.isNew && x.summary.stage !== "lost" && inScope(x)).length;
  const overdue = reservations.filter((x) => x.summary.overdue && (!mineScope || mine(x)));
  const seats = reservations.filter((x) => x.createdAt.slice(0, 10) >= monthStart && ACTIVE.concat("completed").includes(x.summary.status)).reduce((s, x) => s + x.summary.pax, 0);

  // Départs des 60 prochains jours (réservations actives groupées par voyage et date).
  const packages = new Map(i.products.filter(isPackageRow).map((p) => [p.id, p]));
  const groups = new Map<string, { packageId: string; title: string; from: string; to: string; sold: number; missingPassports: number; unpaidBalances: number }>();
  for (const r of reservations) {
    if (!ACTIVE.includes(r.summary.status) || !r.travelStart || !r.packageId) continue;
    if (r.travelStart < today || r.travelStart > addDays(today, DEPARTURE_DAYS)) continue;
    const key = `${r.packageId}|${r.travelStart}`;
    const g = groups.get(key) ?? { packageId: r.packageId, title: r.summary.title, from: r.travelStart, to: r.travelEnd ?? r.travelStart, sold: 0, missingPassports: 0, unpaidBalances: 0 };
    g.sold += r.summary.pax;
    g.missingPassports += r.missingPassports;
    if (r.remaining > 0) g.unpaidBalances++;
    groups.set(key, g);
  }
  const departures = [...groups.values()]
    .sort((a, b) => a.from.localeCompare(b.from) || a.title.localeCompare(b.title))
    .slice(0, 10)
    .map((g) => {
      const pkg = packages.get(g.packageId);
      const blob = parseJSON<PackageData & Record<string, unknown>>(pkg?.data.data, {});
      const dep = departureForStart(blob, g.from);
      const capacity = Number(dep?.capacity) > 0 ? Number(dep!.capacity) : null;
      return { packageId: g.packageId, title: String(pkg?.data.title ?? g.title), from: g.from, to: g.to, sold: g.sold, capacity, missingPassports: g.missingPassports, unpaidBalances: g.unpaidBalances, daysLeft: daysBetween(today, g.from), guaranteed: !!dep?.guaranteed };
    });

  const todo: Record<string, unknown>[] = [];
  if (newRes + newProspects > 0) {
    const parts = [newRes && plural(newRes, "réservation", "réservations"), newProspects && plural(newProspects, "prospect", "prospects")].filter(Boolean);
    todo.push({ kind: "new_reservations", count: newRes + newProspects, reservations: newRes, prospects: newProspects, label: parts.join(" et "), target: { screen: "dossiers", params: { filter: "new" } } });
  }
  // Pré-réservations du site : à étudier (délai d'alerte en heures d'ouverture) et reçus à vérifier.
  // Le conseiller voit les siennes et celles que personne n'a encore prises.
  const booking = reservations.filter((x) => x.summary.booking?.step && (!mineScope || mine(x) || !x.summary.assignedTo));
  const toReview = booking.filter((x) => x.summary.booking!.step === "review");
  const proofs = booking.filter((x) => x.summary.booking!.step === "payment_review").length;
  const lateReviews = toReview.filter((x) => x.summary.booking!.reviewOverdue).length;
  const reviewable = role === "accounting" ? 0 : toReview.length;
  if (reviewable + proofs > 0) {
    const parts = [reviewable && plural(reviewable, "pré-réservation à étudier", "pré-réservations à étudier"), proofs && plural(proofs, "reçu à vérifier", "reçus à vérifier")].filter(Boolean);
    todo.push({
      kind: "prereservations", count: reviewable + proofs, review: reviewable, overdue: role === "accounting" ? 0 : lateReviews, proofs,
      oldestAt: toReview.map((x) => x.createdAt).sort()[0] ?? null,
      label: parts.join(" et "), target: { screen: "dossiers", params: { filter: "prereservation" } },
    });
  }
  if (overdue.length) {
    todo.push({ kind: "overdue_payments", count: overdue.length, amount: sum(overdue.map((x) => ({ amount: x.overdueAmount }))), label: `${plural(overdue.length, "paiement en retard", "paiements en retard")}`, target: { screen: "dossiers", params: { filter: "overdue" } } });
  }
  if (role !== "accounting" && i.pending.replies > 0) {
    todo.push({ kind: "agent_replies", count: i.pending.replies, label: plural(i.pending.replies, "réponse de l'assistant à valider", "réponses de l'assistant à valider"), target: { screen: "approvals" } });
  }
  const soon = departures.filter((d) => d.daysLeft <= PASSPORT_DAYS && d.missingPassports > 0);
  if (soon.length) {
    const n = soon.reduce((s, d) => s + d.missingPassports, 0);
    todo.push({ kind: "missing_passports", count: n, label: plural(n, "passeport manquant", "passeports manquants"), target: { screen: "departure", params: { packageId: soon[0].packageId, from: soon[0].from } } });
  }
  if (caller.isAdmin && i.pending.posts > 0) {
    todo.push({ kind: "posts_to_approve", count: i.pending.posts, label: plural(i.pending.posts, "post à valider", "posts à valider"), target: { screen: "approvals", params: { tab: "posts" } } });
  }
  if (caller.isAdmin && i.pending.requests > 0) {
    todo.push({ kind: "requests_to_approve", count: i.pending.requests, label: plural(i.pending.requests, "demande à valider", "demandes à valider"), target: { screen: "approvals", params: { tab: "requests" } } });
  }

  const target = agency.monthlyTargets?.users?.[caller.id] ?? null;
  // Réglages utiles à l'app (contrôles côté client ; l'API reste la garante).
  const ceiling = caller.isAdmin ? null : Math.max(0, caller.roles.includes("agent") ? agency.discountCeilingPercent.agent : 0, caller.roles.includes("accounting") ? agency.discountCeilingPercent.accounting : 0);
  return {
    generatedAt: i.generatedAt,
    scope,
    settings: {
      transferReceiptRequiredAbove: agency.transferReceiptRequiredAbove, discountCeilingPercent: ceiling, monthlyTarget: target,
      // Délais du parcours de réservation (heures d'ouverture) : valeurs proposées dans l'offre.
      offerAcceptHours: agency.offerAcceptHours, paymentDelayHours: agency.paymentDelayHours, reviewAlertHours: agency.reviewAlertHours,
    },
    kpis: {
      collectedMonth: money ? collectedMonth : null,
      collectedToday: money ? sum(payments.filter((p) => p.date === today)) : null,
      monthTarget: role === "admin" ? (agency.monthlyTargets?.agency ?? null) : null,
      deltaPrevMonthPct: money && collectedPrev > 0 ? Math.round(((collectedMonth - collectedPrev) / collectedPrev) * 100) : null,
      newProspects,
      newReservations: newRes,
      seatsSoldMonth: seats,
    },
    mine: { objective: target, achieved: sum(month.filter((p) => p.assignedTo === caller.id)) },
    todo,
    departures,
  };
}
