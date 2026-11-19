import { Injectable, Logger, Optional } from "@nestjs/common";
import { AgencyService, cancellationTiers } from "../agency/agency";
import { AuditService, diff } from "../audit/audit.service";
import { DocumentsService, toDocument, type Row } from "../collections/documents.service";
import { EDITORS, hasRole, type Caller } from "../collections/policies";
import { badRequest, forbidden, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { conflict } from "../common/mobile-errors";
import { ACTIVE_STATUSES } from "../finance/finance.service";
import { financeOf, reservationTravel } from "../finance/schedule";
import { depositAmount } from "../booking/lifecycle";
import { EmailsService } from "../mail/emails.service";
import { reservationPayload } from "../push/push.core";
import { PushService } from "../push/push.service";
import { assertPassports } from "../reservations/passport";
import { parseJSON, type PackageData } from "../reservations/pricing";
import { todayIso } from "../reservations/travel-dates";
import { isAgentOnly } from "./access";
import { DossiersService, financeFor } from "./dossiers.service";
import { MobileRepo, type ApprovalRow } from "./mobile.repo";
import { OpsRepo } from "./ops.repo";
import { TodayService } from "./overview.service";
import { priceQuote, type QuoteInput } from "./quote.core";
import { SETTLEMENTS, cancellationQuote, discountDecision, type Settlement } from "./rules";

const OPEN = ["pending", "confirmed", "paid"];
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface Discount {
  id: string;
  amount: number;
  percent: number;
  reason: string;
  by: string;
  byName: string | null;
  at: string;
  approvedBy?: string | null;
}

export const discountsOf = (data: Record<string, unknown>): Discount[] => {
  const list = parseJSON<Discount[]>(data.discounts, []);
  return Array.isArray(list) ? list.filter((d) => d && Number(d.amount) > 0) : [];
};

/**
 * Modifier, annuler, remise (SPECS M7) — tous les montants sont calculés ici :
 *  - modification : nouveau prix serveur (dryRun = aperçu), fiche à revalider par le client ;
 *  - annulation : frais selon le barème (package, sinon agence), remboursement,
 *    avoir 12 mois ou partiel, places rendues ; conseiller → demande au gérant
 *    si la fiche agence l'exige ;
 *  - remise : plafond par rôle, au-delà demande au gérant ; ligne sur la facture.
 */
@Injectable()
export class ChangesService {
  private readonly logger = new Logger(ChangesService.name);
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    @Optional() private readonly today?: TodayService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly emails?: EmailsService,
    @Optional() private readonly ops?: OpsRepo,
    @Optional() private readonly docs?: DocumentsService,
  ) {}

  private async reservation(id: string): Promise<Row> {
    const row = await this.repo.findRowOrNull("reservations", id);
    if (!row) throw notFound("document_not_found", "Dossier introuvable.");
    return row;
  }

  private invalidate() {
    this.dossiers.invalidate();
    this.today?.invalidate();
  }

  /* ── Modification ─────────────────────────────────────────────────── */

  async change(id: string, caller: Caller, body: Record<string, unknown>) {
    const dryRun = body?.dryRun !== false;
    if (!dryRun && !hasRole(caller, EDITORS)) throw forbidden("Modifier un dossier : gérant ou conseiller.");
    const row = await this.reservation(id);
    const d = row.data as Record<string, any>;
    if (!OPEN.includes(String(d.status ?? "pending"))) throw conflict("not_modifiable", "Seul un dossier en cours (non annulé, non terminé) peut être modifié.");
    const pkg = await this.repo.findRowOrNull("products", String(d.packageId ?? ""));
    if (!pkg) throw badRequest("Voyage du dossier introuvable : modification à faire dans le dashboard.", "package_not_found");
    const participants = body.participants !== undefined ? parseJSON<Record<string, unknown>[]>(body.participants, []) : null;
    if (participants !== null && !Array.isArray(participants)) throw badRequest("participants : liste attendue.");
    const existingHotels = parseJSON<{ hotelId?: string; name?: string; rooms?: unknown }[]>(d.hotels, []);
    const input: QuoteInput = {
      packageId: pkg.id,
      departureFrom: typeof body.dateFrom === "string" && body.dateFrom ? body.dateFrom : String(d.dateFrom ?? ""),
      category: typeof body.category === "string" || typeof body.category === "number" ? body.category : d.category,
      hotels: body.hotels !== undefined ? body.hotels : Array.isArray(existingHotels) ? existingHotels.map((h) => ({ hotelId: h.hotelId, name: h.name, rooms: h.rooms ?? [] })) : [],
      rooms: Array.isArray(body.rooms) ? (body.rooms as QuoteInput["rooms"]) : undefined,
      children: body.children !== undefined ? Number(body.children) : undefined,
      pax: participants ? participants.length : Number(d.totalPax) || 0,
      supplements: d.supplements,
    };
    // Même départ qu'avant : un départ fermé depuis la réservation reste modifiable (formule, chambres, voyageurs).
    const priced = priceQuote(pkg, input, new Date(this.now()), { allowClosedDeparture: !(typeof body.dateFrom === "string" && body.dateFrom) });
    if (priced.closed) throw conflict(priced.omra ? "formula_closed" : "departure_closed", priced.omra ? "Cette formule Omra est fermée." : "Ce départ n'est plus ouvert à la réservation.");
    if (!priced.verified) throw badRequest(`Prix non calculable pour cette modification : ${priced.reason}.`, "price_unverified");
    const discounts = discountsOf(d);
    const discountTotal = round2(discounts.reduce((s, x) => s + Number(x.amount), 0));
    const before = Number(d.totalEstimate) || 0;
    const afterTotal = round2(priced.total - discountTotal);
    const lines = [...priced.lines.filter((l) => !/^Remise|Ajustement/.test(l.label)), ...discounts.map((x) => ({ label: `Remise${x.reason ? ` — ${x.reason}` : ""}`, quantity: "", amount: -Number(x.amount) }))];
    const preview = { before: { total: before }, after: { total: afterTotal, lines }, delta: round2(afterTotal - before), requiresClientValidation: true };
    if (dryRun) return { ...preview, dryRun: true, finance: null as ReturnType<typeof financeFor> | null };

    const r = priced.reservation as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      dateFrom: r.dateFrom, dateTo: r.dateTo, travelStart: r.travelStart ?? d.travelStart, travelEnd: r.travelEnd ?? d.travelEnd,
      category: r.category, hotels: r.hotels, totalPax: r.totalPax, supplements: r.supplements, departureSupplement: r.departureSupplement, unitPrices: r.unitPrices,
      totalEstimate: afterTotal, priceVerified: true,
      // Nouvelle fiche à valider par le client.
      clientValidatedAt: null, documentsSentAt: null,
      changes: [...parseJSON<unknown[]>(d.changes, []), { at: new Date(this.now()).toISOString(), by: caller.id, byName: caller.name ?? null, before, after: afterTotal, delta: preview.delta }].slice(-20),
    };
    if (participants) {
      const agency = await this.agency.get();
      assertPassports(participants, d.participants, patch.travelEnd, agency.passportValidityMonths);
      patch.participants = JSON.stringify(participants);
    }
    if (patch.travelStart !== reservationTravel(d, row.created_at)?.travelStart) {
      if (priced.departure?.closed) throw conflict("departure_closed", "Ce départ n'est plus ouvert à la réservation.");
      const capacity = Number(priced.departure?.capacity) > 0 ? Number(priced.departure!.capacity) : null;
      if (capacity !== null) {
        const sold = (await this.repo.reservationsOfPackage(pkg.id))
          .filter((x) => x.id !== id && ACTIVE_STATUSES.includes(String(x.data.status)) && reservationTravel(x.data, x.created_at)?.travelStart === patch.travelStart)
          .reduce((s, x) => s + (Number(x.data.totalPax) || 0), 0);
        if (sold + Number(patch.totalPax) > capacity) throw conflict("departure_full", `Plus que ${Math.max(0, capacity - sold)} place(s) sur ce départ.`);
      }
    }
    await this.repo.patch("reservations", id, patch);
    const { participants: _p, changes: _c, ...visible } = patch;
    await this.audit.record({
      caller, collection: "reservations", documentId: id, action: "update", changes: diff(d, visible),
      message: `Dossier modifié depuis l'application mobile : ${before} → ${afterTotal} DH (écart ${preview.delta >= 0 ? "+" : ""}${preview.delta} DH)${participants ? `, ${participants.length} voyageur(s)` : ""} — fiche à revalider par le client`,
    });
    this.invalidate();
    const fresh = await this.reservation(id);
    return { ...preview, dryRun: false, finance: financeFor(fresh, await this.agency.get(), caller) as ReturnType<typeof financeFor> | null };
  }

  /* ── Confirmation ─────────────────────────────────────────────────── */

  /**
   * Confirmer un dossier « pending » : statut confirmed, journal, puis les
   * suites du dashboard — push / WhatsApp (DocumentsService.afterUpdate) et
   * email « réservation confirmée » (et WhatsApp équivalent selon l'accord).
   */
  async confirm(id: string, caller: Caller) {
    const row = await this.reservation(id);
    const status = String(row.data.status ?? "pending");
    if (status === "confirmed") throw conflict("already_confirmed", "Ce dossier est déjà confirmé.");
    if (status !== "pending") throw conflict("not_confirmable", "Seul un dossier en attente peut être confirmé.");
    // Confirmer engage l'agence : le gérant toujours ; un conseiller seulement acompte reçu ;
    // la comptabilité jamais (elle encaisse, le dossier se confirme alors tout seul).
    if (!caller.isAdmin) {
      if (!hasRole(caller, EDITORS)) throw forbidden("Confirmer un dossier : gérant ou conseiller.");
      const agency = await this.agency.get();
      const deposit = depositAmount(row.data, row.created_at, agency);
      const paid = financeOf(row.data, row.created_at, agency, todayIso()).paid;
      if (deposit > 0 && paid + 0.005 < deposit) {
        throw forbidden(`Acompte non reçu (${Math.round(paid)} DH sur ${Math.round(deposit)} DH) : seul le gérant peut confirmer ce dossier.`);
      }
    }
    const confirmedAt = new Date(this.now()).toISOString();
    const patch = { status: "confirmed", confirmedAt, confirmedBy: caller.id };
    await this.repo.patch("reservations", id, patch);
    this.docs?.afterUpdate("reservations", id, row.data, patch, caller);
    await this.audit.record({ caller, collection: "reservations", documentId: id, action: "update", changes: { status: [status, "confirmed"] }, message: "Dossier confirmé depuis l'application mobile" });
    const fresh = await this.reservation(id);
    this.emails?.sendForReservation("reservation_confirmed", toDocument(fresh), {}, caller).catch((e: Error) => this.logger.warn(`email de confirmation ${id} : ${e.message}`));
    this.invalidate();
    return { id, status: "confirmed", confirmedAt, finance: financeFor(fresh, await this.agency.get(), caller) };
  }

  /* ── Annulation ───────────────────────────────────────────────────── */

  private async cancelPreview(row: Row, body: Record<string, unknown>) {
    const d = row.data as Record<string, any>;
    const settlement = (SETTLEMENTS.includes(body?.settlement as Settlement) ? body.settlement : "refund") as Settlement;
    if (settlement === "partial" && !(Number(body?.refundAmount) >= 0)) throw badRequest("refundAmount obligatoire pour un remboursement partiel.");
    const agency = await this.agency.get();
    const today = todayIso();
    const f = financeOf(d, row.created_at, agency, today);
    const pkg = d.packageId ? await this.repo.findRowOrNull("products", String(d.packageId)) : null;
    const pkgPolicy = parseJSON<PackageData & { cancellationPolicy?: unknown }>(pkg?.data.data, {}).cancellationPolicy;
    const policy = Array.isArray(pkgPolicy) && pkgPolicy.length ? pkgPolicy : agency.cancellationPolicy;
    const quote = cancellationQuote({ total: f.total, paid: f.paid, travelStart: f.travel?.travelStart ?? null, today, policy, settlement, refundAmount: Number(body?.refundAmount) || 0 });
    // Grille appliquée (barème du package, sinon de l'agence) et palier retenu : affichés tels quels par l'app.
    const tiers = cancellationTiers(policy);
    const appliedTier = quote.daysBefore === null ? null : quote.daysBefore < 0 ? { daysBefore: 0, feePercent: 100 } : tiers.find((t) => quote.daysBefore! >= t.daysBefore) ?? null;
    return { quote: { ...quote, tiers, appliedTier, policySource: Array.isArray(pkgPolicy) && pkgPolicy.length ? "package" : "agency" }, agency };
  }

  async cancel(id: string, caller: Caller, body: Record<string, unknown>) {
    const dryRun = body?.dryRun !== false;
    const row = await this.reservation(id);
    if (!OPEN.includes(String(row.data.status ?? "pending"))) throw conflict("not_cancellable", "Ce dossier ne peut plus être annulé.");
    const { quote, agency } = await this.cancelPreview(row, body);
    if (dryRun) return { ...quote, dryRun: true, applied: false, request: null as { id: string; status: string } | null };
    const reason = String(body?.reason ?? "").trim().slice(0, 500);
    if (!reason) throw badRequest("Raison de l'annulation obligatoire.", "reason_required");
    if (!hasRole(caller, EDITORS)) throw forbidden("Annulation : gérant (ou demande d'un conseiller).");
    if (isAgentOnly(caller) && agency.cancellationRequiresAdmin) {
      const request = await this.requestApproval("cancel", row, caller, { reason, settlement: quote.settlement, refundAmount: quote.refundAmount, preview: quote });
      return { ...quote, dryRun: false, applied: false, request: { id: request.id, status: request.status } as { id: string; status: string } | null };
    }
    const applied = await this.applyCancel(row, caller, { reason, settlement: quote.settlement, refundAmount: quote.refundAmount }, null);
    return { ...quote, creditNumber: applied.creditNumber, dryRun: false, applied: true, request: null as { id: string; status: string } | null };
  }

  /** Annulation effective (barème recalculé au moment de l'application). */
  async applyCancel(row: Row, caller: Caller, p: { reason: string; settlement: Settlement; refundAmount: number }, request: ApprovalRow | null) {
    const { quote } = await this.cancelPreview(row, p);
    const now = new Date(this.now()).toISOString();
    // Avoir numéroté AV-AAAA-NNNN (compteur continu), utilisable 12 mois.
    const credit = quote.creditAmount > 0 && this.ops
      ? await this.ops.insertCredit({ id: uniqueId(), reservation_id: row.id, client_name: String(row.data.userName ?? "") || null, client_email: String(row.data.userEmail ?? "") || null, amount: quote.creditAmount, expires_at: quote.creditExpiresAt!, created_by: caller.id }, new Date(this.now()).getUTCFullYear())
      : null;
    const cancellation = {
      ...(credit ? { creditNumber: credit.number } : {}),
      at: now, by: caller.id, byName: caller.name ?? null, reason: p.reason, ...quote,
      requestedBy: request?.requested_by ?? null,
      // Remboursement à exécuter par la comptabilité (caisse : lot 4).
      refundStatus: quote.refundAmount > 0 ? "to_pay" : "none",
    };
    // Pré-réservation en cours : l'étape du parcours s'arrête avec le dossier (plus de relance ni d'expiration).
    await this.repo.patch("reservations", row.id, { status: "cancelled", cancelledAt: now, cancellation, ...(row.data.bookingStep ? { bookingStep: null } : {}) });
    await this.audit.record({
      caller, collection: "reservations", documentId: row.id, action: "update", changes: { status: [row.data.status ?? "pending", "cancelled"] },
      message: `Dossier annulé (${p.reason}) : frais ${quote.feePercent} % = ${quote.fee} DH, payé ${quote.paid} DH, ${quote.refundAmount ? `remboursement ${quote.refundAmount} DH` : ""}${quote.refundAmount && quote.creditAmount ? " + " : ""}${quote.creditAmount ? `avoir ${credit ? `${credit.number} ` : ""}${quote.creditAmount} DH jusqu'au ${quote.creditExpiresAt!.split("-").reverse().join("/")}` : ""}${!quote.refundAmount && !quote.creditAmount ? "rien à rembourser" : ""} — places rendues au départ${request ? ` (demande de ${request.requested_by_name ?? "conseiller"} validée)` : ""}`,
    });
    // Email (et WhatsApp selon l'accord du client) « réservation annulée » : logique existante.
    const fresh = await this.repo.findRow("reservations", row.id);
    this.emails?.sendForReservation("reservation_cancelled", toDocument(fresh), {}, caller).catch((e: Error) => this.logger.warn(`email d'annulation ${row.id} : ${e.message}`));
    this.invalidate();
    return { ...quote, creditNumber: credit?.number ?? null };
  }

  /* ── Remise ───────────────────────────────────────────────────────── */

  async discount(id: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.reservation(id);
    const d = row.data as Record<string, any>;
    if (!OPEN.includes(String(d.status ?? "pending"))) throw conflict("not_modifiable", "Remise impossible sur un dossier annulé ou terminé.");
    const dryRun = body?.dryRun === true;
    const reason = String(body?.reason ?? "").trim().slice(0, 300);
    if (!reason && !dryRun) throw badRequest("Motif de la remise obligatoire.", "reason_required");
    const discounts = discountsOf(d);
    const already = round2(discounts.reduce((s, x) => s + Number(x.amount), 0));
    const total = Number(d.totalEstimate) || 0;
    const baseTotal = total + already;
    const amount = body?.percent !== undefined && body?.percent !== null && body?.percent !== ""
      ? round2((baseTotal * Number(body.percent)) / 100)
      : round2(Number(body?.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw badRequest("Montant (amount) ou pourcentage (percent) de remise invalide.", "amount_invalid");
    if (amount > total) throw badRequest("La remise dépasse le montant du dossier.", "amount_invalid");
    const agency = await this.agency.get();
    const decision = discountDecision({ roles: caller.roles, ceilings: agency.discountCeilingPercent, baseTotal, alreadyDiscounted: already, amount });
    if (dryRun) {
      // Aperçu : montant calculé, plafond du rôle et besoin d'une validation du gérant — rien n'est écrit.
      return { dryRun: true, applied: false, amount, percent: decision.percent, cumulativePercent: decision.cumulativePercent, ceiling: decision.ceiling, action: decision.action, requiresApproval: decision.action === "request", totalAfter: round2(total - amount) };
    }
    if (decision.action === "forbidden") throw forbidden("Remise / geste commercial : non autorisé pour votre rôle.");
    if (decision.action === "request") {
      const request = await this.requestApproval("discount", row, caller, { amount, percent: decision.percent, reason, cumulativePercent: decision.cumulativePercent, ceiling: decision.ceiling });
      return { applied: false, amount, percent: decision.percent, ceiling: decision.ceiling, request: { id: request.id, status: request.status } };
    }
    const discount = await this.applyDiscount(row, caller, { amount, percent: decision.percent, reason }, null);
    const fresh = await this.reservation(id);
    return { applied: true, discount, total: Number(fresh.data.totalEstimate) || 0, finance: financeFor(fresh, agency, caller) };
  }

  async applyDiscount(row: Row, caller: Caller, p: { amount: number; percent: number; reason: string }, request: ApprovalRow | null): Promise<Discount> {
    const fresh = await this.reservation(row.id);
    const d = fresh.data as Record<string, any>;
    const total = Number(d.totalEstimate) || 0;
    if (p.amount > total) throw conflict("stale", "Le montant du dossier a changé : la remise dépasse le nouveau total.");
    const discount: Discount = {
      id: uniqueId(), amount: p.amount, percent: p.percent, reason: p.reason,
      by: request?.requested_by ?? caller.id, byName: request?.requested_by_name ?? caller.name ?? null, at: new Date(this.now()).toISOString(),
      approvedBy: request ? caller.id : null,
    };
    await this.repo.patch("reservations", row.id, { discounts: [...discountsOf(d), discount], totalEstimate: round2(total - p.amount) });
    await this.audit.record({
      caller, collection: "reservations", documentId: row.id, action: "update", changes: { totalEstimate: [total, round2(total - p.amount)] },
      message: `Remise de ${p.amount} DH (${p.percent} %) — ${p.reason}${request ? ` (demande de ${request.requested_by_name ?? "conseiller"} validée)` : ""}`,
    });
    this.invalidate();
    return discount;
  }

  /* ── Demandes au gérant ───────────────────────────────────────────── */

  private async requestApproval(kind: "discount" | "cancel", row: Row, caller: Caller, payload: Record<string, unknown>) {
    const request = await this.repo.insertApproval({ id: uniqueId(), kind, reservation_id: row.id, payload, requested_by: caller.id, requested_by_name: caller.name ?? null });
    await this.audit.record({
      caller, collection: "reservations", documentId: row.id, action: "note",
      message: kind === "discount" ? `Demande de remise de ${payload.amount} DH (${payload.percent} %) envoyée au gérant — ${payload.reason}` : `Demande d'annulation envoyée au gérant — ${payload.reason}`,
    });
    void this.push?.notifyStaff("approval_requested", { ...reservationPayload(row.id, row.data), requestKind: kind, actorId: caller.id, dedupeKey: `approval:${request.id}` });
    this.today?.invalidate();
    return request;
  }

  /** Décision du gérant sur une demande (remise, annulation). */
  async decide(requestId: string, caller: Caller, decision: "approve" | "reject", note: string | null) {
    if (!caller.isAdmin) throw forbidden("Validation des demandes : réservée au gérant.");
    const request = await this.repo.approval(requestId);
    if (!request) throw notFound("request_not_found", "Demande introuvable.");
    if (request.status !== "pending") throw conflict("stale", "Cette demande a déjà été traitée.");
    const row = await this.reservation(request.reservation_id);
    if (decision === "approve") {
      // Contrôle avant de marquer la demande : un dossier déjà annulé entre-temps → conflit, la demande reste.
      if (!OPEN.includes(String(row.data.status ?? "pending"))) throw conflict("stale", "Le dossier a changé de statut : demande à rejeter.");
    }
    const decided = await this.repo.decideApproval(requestId, { status: decision === "approve" ? "approved" : "rejected", by: caller.id, byName: caller.name ?? caller.id, note });
    if (!decided) throw conflict("stale", "Cette demande vient d'être traitée par un autre membre.");
    let result: unknown = null;
    if (decision === "approve") {
      const p = request.payload;
      try {
        result = request.kind === "discount"
          ? await this.applyDiscount(row, caller, { amount: Number(p.amount), percent: Number(p.percent), reason: String(p.reason ?? "") }, request)
          : await this.applyCancel(row, caller, { reason: String(p.reason ?? ""), settlement: (p.settlement as Settlement) ?? "refund", refundAmount: Number(p.refundAmount) || 0 }, request);
      } catch (e) {
        // Application impossible (dossier changé entre-temps) : la demande revient en attente.
        await this.repo.reopenApproval(requestId).catch(() => null);
        throw e;
      }
    } else {
      await this.audit.record({ caller, collection: "reservations", documentId: request.reservation_id, action: "note", message: `Demande ${request.kind === "discount" ? "de remise" : "d'annulation"} de ${request.requested_by_name ?? "conseiller"} refusée${note ? ` — ${note}` : ""}` });
    }
    this.today?.invalidate();
    return { id: requestId, kind: request.kind, status: decision === "approve" ? "approved" : "rejected", result };
  }
}
