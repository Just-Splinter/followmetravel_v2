import { Injectable } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { badRequest, notFound } from "../common/errors";
import { isPackageRow } from "../finance/finance.service";
import { reservationTravel } from "../finance/schedule";
import { financeOf } from "../finance/schedule";
import { parseJSON, type PackageData } from "../reservations/pricing";
import { addDays, daysBetween, nextOccurrence, travelPeriod } from "../reservations/travel-dates";
import { DossiersService } from "./dossiers.service";
import { participantsOf } from "./dossiers.core";
import { MobileRepo } from "./mobile.repo";
import { passportStatus } from "./rules";
import { buildToday, departureForStart, effectiveScope } from "./today";

const TODAY_TTL_MS = 30_000;
const ACTIVE = ["pending", "confirmed", "paid", "completed"];

/** Écran « Aujourd'hui » : un appel, cache serveur 30 s par (membre, portée). */
@Injectable()
export class TodayService {
  private cache = new Map<string, { at: number; value: unknown }>();
  now = () => Date.now();

  constructor(
    private readonly dossiers: DossiersService,
    private readonly repo: MobileRepo,
  ) {}

  async today(caller: Caller, requestedScope: unknown) {
    const scope = effectiveScope(caller, requestedScope);
    const key = `${caller.id}:${caller.roles.join(",")}:${scope}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < TODAY_TTL_MS) return hit.value;
    // Une seule série de requêtes en parallèle : index des dossiers, catalogue, compteurs à valider.
    const [idx, products, pending] = await Promise.all([this.dossiers.index(), this.repo.products(), this.repo.pendingCounts()]);
    const value = buildToday({ caller, scope, items: idx.items, agency: idx.agency, products, pending, today: idx.today, generatedAt: new Date(this.now()).toISOString() });
    if (this.cache.size > 200) this.cache.clear();
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  invalidate() {
    this.cache.clear();
  }
}

/** Départs : détail d'un départ (voyageurs, passeports, soldes) et fermeture des ventes. */
@Injectable()
export class DeparturesService {
  constructor(
    private readonly repo: MobileRepo,
    private readonly dossiers: DossiersService,
    private readonly audit: AuditService,
  ) {}

  /** `from` : date de départ AAAA-MM-JJ (ou JJ/MM du catalogue : prochaine occurrence). */
  static startOf(from: string, today: Date = new Date()): string | null {
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) return from;
    const d = nextOccurrence(decodeURIComponent(from), today);
    return d ? d.toISOString().slice(0, 10) : null;
  }

  async detail(packageId: string, from: string) {
    const start = DeparturesService.startOf(from);
    if (!start) throw badRequest("Date de départ invalide (AAAA-MM-JJ attendu).");
    const pkg = await this.repo.findRowOrNull("products", packageId);
    if (!pkg || !isPackageRow(pkg)) throw notFound("document_not_found", "Voyage introuvable.");
    const blob = parseJSON<PackageData & Record<string, unknown>>(pkg.data.data, {});
    const dep = departureForStart(blob, start);
    const idx = await this.dossiers.index();
    const rows = (await this.repo.reservationsOfPackage(packageId)).filter((r) => ACTIVE.slice(0, 3).includes(String(r.data.status ?? "pending")) && reservationTravel(r.data, r.created_at)?.travelStart === start);
    const travelers: { dossierId: string; name: string; passportOk: boolean; balanceDue: number }[] = [];
    let unpaidBalances = 0;
    let end: string | null = dep ? travelPeriod(dep.from, dep.to, new Date(`${start}T00:00:00Z`))?.travelEnd ?? null : null;
    for (const r of rows) {
      const f = financeOf(r.data, r.created_at, idx.agency, idx.today);
      end ??= f.travel?.travelEnd ?? null;
      if (f.remaining > 0) unpaidBalances++;
      const people = participantsOf(r.data);
      const pax = Math.max(Number(r.data.totalPax) || 0, people.length);
      for (let i = 0; i < pax; i++) {
        const p = people[i];
        const st = passportStatus(p?.passportNumber, p?.passportExpiry, f.travel?.travelEnd ?? end, idx.agency.passportValidityMonths);
        travelers.push({ dossierId: r.id, name: String(p?.fullName ?? "").trim() || `${String(r.data.userName ?? "Client")} — voyageur ${i + 1}`, passportOk: st.valid, balanceDue: i === 0 ? f.remaining : 0 });
      }
    }
    const capacity = Number(dep?.capacity) > 0 ? Number(dep!.capacity) : null;
    const sold = rows.reduce((s, r) => s + (Number(r.data.totalPax) || 0), 0);
    return {
      packageId,
      title: String(pkg.data.title ?? ""),
      from: start,
      to: end ?? start,
      daysLeft: daysBetween(idx.today, start),
      sold,
      capacity,
      remaining: capacity === null ? null : Math.max(0, capacity - sold),
      closed: !!dep?.closed,
      guaranteed: !!dep?.guaranteed,
      inCatalogue: !!dep,
      travelers,
      missingPassports: travelers.filter((t) => !t.passportOk).length,
      unpaidBalances,
    };
  }

  /** Admin : fermer (ou rouvrir) les ventes d'un départ — plus réservable sur le site. */
  async close(packageId: string, from: string, closed: unknown, caller: Caller) {
    if (typeof closed !== "boolean") throw badRequest("closed : true ou false attendu.");
    const start = DeparturesService.startOf(from);
    if (!start) throw badRequest("Date de départ invalide (AAAA-MM-JJ attendu).");
    const pkg = await this.repo.findRowOrNull("products", packageId);
    if (!pkg || !isPackageRow(pkg)) throw notFound("document_not_found", "Voyage introuvable.");
    const blob = parseJSON<PackageData & Record<string, unknown>>(pkg.data.data, {});
    const dep = departureForStart(blob, start);
    if (!dep) throw notFound("departure_not_found", "Ce départ n'est pas dans le catalogue du voyage.");
    if (!!dep.closed !== closed) {
      dep.closed = closed;
      await this.repo.patch("products", packageId, { data: JSON.stringify(blob) });
      await this.audit.record({ caller, collection: "products", documentId: packageId, action: "update", changes: { [`départ ${dep.from}`]: [closed ? "ouvert" : "fermé", closed ? "fermé" : "ouvert"] }, message: `Ventes ${closed ? "fermées" : "rouvertes"} pour le départ du ${start.split("-").reverse().join("/")} (application mobile)` });
      this.dossiers.invalidate();
    }
    return this.detail(packageId, start);
  }
}

/** Pilotage : chiffres de la période selon le rôle (gérant : agence ; conseiller : « Mes chiffres » ; comptable : trésorerie). */
@Injectable()
export class KpisService {
  constructor(
    private readonly dossiers: DossiersService,
    private readonly repo: MobileRepo,
  ) {}

  static periodStart(period: string, today: string): string {
    if (period === "week") return addDays(today, -6);
    if (period === "year") return `${today.slice(0, 4)}-01-01`;
    return `${today.slice(0, 7)}-01`;
  }

  async kpis(caller: Caller, periodRaw: unknown) {
    const period = periodRaw === "week" || periodRaw === "year" ? periodRaw : "month";
    const idx = await this.dossiers.index();
    const from = KpisService.periodStart(period, idx.today);
    const to = idx.today;
    const role = caller.isAdmin ? "admin" : caller.roles.includes("agent") ? "agent" : "accounting";
    const all = idx.items.filter((i) => i.summary.kind === "reservation");
    const scoped = role === "agent" ? all.filter((i) => i.summary.assignedTo === caller.id) : all;
    const inPeriod = (d: string) => d >= from && d <= to;
    const round = (n: number) => Math.round(n * 100) / 100;
    const stats = (list: typeof all) => {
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
    };
    const receivables = (list: typeof all) => {
      const open = list.filter((i) => ["pending", "confirmed", "paid"].includes(i.summary.status));
      return { remaining: round(open.reduce((s, i) => s + i.remaining, 0)), overdue: round(open.reduce((s, i) => s + i.overdueAmount, 0)), overdueCount: open.filter((i) => i.summary.overdue).length };
    };
    const base = { period, from, to, role };
    if (role === "agent") {
      return { ...base, scope: "me", mine: { ...stats(scoped), objective: idx.agency.monthlyTargets?.users?.[caller.id] ?? null, receivables: receivables(scoped), prospects: idx.items.filter((i) => i.summary.kind === "prospect" && i.summary.assignedTo === caller.id && !["lost"].includes(i.summary.stage)).length } };
    }
    const byMethod: Record<string, number> = {};
    for (const p of all.flatMap((i) => i.payments).filter((p) => inPeriod(p.date) && p.method !== "credit")) byMethod[p.method === "check" ? "cheque" : p.method] = round((byMethod[p.method === "check" ? "cheque" : p.method] ?? 0) + p.amount);
    if (role === "accounting") return { ...base, scope: "agency", treasury: { collected: stats(all).collected, byMethod, receivables: receivables(all) } };
    const memberIds = [...new Set(all.map((i) => i.summary.assignedTo).filter((x): x is string => !!x))];
    const names = await this.repo.userNames(memberIds);
    const prospects = idx.items.filter((i) => i.summary.kind === "prospect" && inPeriod(i.createdAt.slice(0, 10))).length;
    const agency = stats(all);
    return {
      ...base,
      scope: "agency",
      agency: { ...agency, objective: idx.agency.monthlyTargets?.agency ?? null, prospects, conversionRate: prospects + agency.reservations > 0 ? round(agency.reservations / (prospects + agency.reservations)) : null },
      treasury: { collected: agency.collected, byMethod, receivables: receivables(all) },
      team: memberIds.map((id) => ({ userId: id, name: names.get(id) ?? id, objective: idx.agency.monthlyTargets?.users?.[id] ?? null, ...stats(all.filter((i) => i.summary.assignedTo === id)) })),
    };
  }
}
