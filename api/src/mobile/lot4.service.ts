import { Injectable, Optional } from "@nestjs/common";
import ExcelJS from "exceljs";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import type { Row } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest, forbidden, notFound } from "../common/errors";
import { uniqueId } from "../common/ids";
import { conflict } from "../common/mobile-errors";
import { FinanceService, isPackageRow } from "../finance/finance.service";
import { financeOf } from "../finance/schedule";
import { reservationPayload, type StaffEventPayload } from "../push/push.core";
import { PushService } from "../push/push.service";
import { parseJSON, type PackageData } from "../reservations/pricing";
import { addDays, daysBetween, todayIso } from "../reservations/travel-dates";
import { isAgentOnly } from "./access";
import { DossiersService } from "./dossiers.service";
import { participantsOf } from "./dossiers.core";
import { MobileRepo } from "./mobile.repo";
import { breakEvenSeats, cashTotals, contractMethod, creditStatus, median, splitCosts, supplierCostsOf, supplierDues } from "./ops.core";
import { isoDay, OpsRepo, type CreditRow, type ExpenseRow } from "./ops.repo";
import { KpisService, TodayService } from "./overview.service";
import { IDEMPOTENCY_KEY, PaymentsService } from "./payments.service";
import { phoneKey } from "./rules";
import { departureForStart } from "./today";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const METHODS: Record<string, string> = { cash: "cash", transfer: "transfer", card: "card", cheque: "check", check: "check" };
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => Number(v) || 0;

interface PaymentLine {
  id: string;
  dossierId: string;
  ref: string | null;
  client: string;
  amount: number;
  method: string;
  date: string;
  by: string | null;
  byId: string | null;
  at: string | null;
}

/** Encaissements de tous les dossiers (format du dashboard), avec leur dossier. */
export function paymentLines(rows: Row[]): PaymentLine[] {
  return rows.flatMap((r) =>
    parseJSON<Record<string, unknown>[]>(r.data.payments, [])
      .filter((p) => p && Number(p.amount) && typeof p.date === "string")
      .map((p) => ({
        id: String(p.id ?? p.$id ?? ""), dossierId: r.id, ref: (r.data.ref as string) ?? null,
        client: String(r.data.userName ?? participantsOf(r.data)[0]?.fullName ?? ""), amount: Number(p.amount), method: contractMethod(p.method),
        date: String(p.date).slice(0, 10), by: (p.byName as string) ?? null, byId: (p.by as string) ?? null, at: (p.createdAt as string) ?? null,
      })),
  );
}

/**
 * Caisse du jour (lot 4) : encaissements par mode (= somme des paiements du
 * jour), dépenses avec justificatif (idempotentes), remboursements exécutés,
 * clôture avec écart (la journée est alors verrouillée ; réouverture par le
 * gérant, journalisée).
 */
@Injectable()
export class CashService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly ops: OpsRepo,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    @Optional() private readonly today?: TodayService,
  ) {}

  private day(v: unknown) {
    const d = typeof v === "string" && ISO.test(v) ? v : new Date(this.now()).toISOString().slice(0, 10);
    return d;
  }

  /** Caisse d'un membre (agent : la sienne) ou de l'agence (user = null). */
  private scope(caller: Caller, userId: unknown): string | null {
    if (isAgentOnly(caller)) return caller.id;
    return typeof userId === "string" && userId ? userId : null;
  }

  /** Journée close pour ce membre ou pour toute l'agence ? */
  async closedFor(day: string, userId: string): Promise<boolean> {
    const rows = await this.ops.closings(day);
    return rows.some((c) => !c.reopened_at && (c.user_id === "" || c.user_id === userId));
  }

  async view(caller: Caller, q: Record<string, unknown>) {
    const day = this.day(q.date);
    const user = this.scope(caller, q.userId);
    const rows = await this.repo.reservations();
    const payments = paymentLines(rows).filter((p) => p.date === day && (!user || p.byId === user));
    const expenses = await this.ops.expenses(day, day, user);
    const totals = cashTotals(payments, expenses.map((e) => ({ amount: num(e.amount), method: e.method })));
    const closing = (await this.ops.closings(day)).find((c) => c.user_id === (user ?? "") && !c.reopened_at) ?? null;
    const refundsDue = isAgentOnly(caller) ? [] : await this.refundsDue();
    return {
      date: day,
      userId: user,
      byMethod: totals.byMethod,
      collected: totals.collected,
      creditsApplied: totals.creditsApplied,
      payments: payments.map(({ byId: _b, ...p }) => p),
      expenses: expenses.map((e) => ({ id: e.id, kind: e.kind, label: e.label, amount: num(e.amount), method: contractMethod(e.method), receiptFileId: e.receipt_file_id, dossierId: e.reservation_id, by: e.created_by_name, at: e.created_at.toISOString() })),
      expectedCash: totals.expectedCash,
      countedCash: closing ? num(closing.counted_cash) : null,
      gap: closing ? num(closing.gap) : null,
      closedAt: closing?.closed_at.toISOString() ?? null,
      closedBy: closing?.closed_by ?? null,
      refundsDue,
    };
  }

  /** Remboursements d'annulation à exécuter (dossiers annulés, refundStatus « to_pay »). */
  async refundsDue() {
    const rows = (await this.repo.reservations()).filter((r) => r.data.status === "cancelled");
    const full = await Promise.all(rows.map((r) => this.repo.findRowOrNull("reservations", r.id)));
    return full.flatMap((r) => {
      const c = r?.data.cancellation as Record<string, unknown> | undefined;
      return r && c?.refundStatus === "to_pay" ? [{ dossierId: r.id, ref: (r.data.ref as string) ?? null, client: String(r.data.userName ?? ""), amount: num(c.refundAmount), cancelledAt: (c.at as string) ?? null }] : [];
    });
  }

  private expenseView(e: ExpenseRow) {
    return { id: e.id, kind: e.kind, label: e.label, amount: num(e.amount), method: contractMethod(e.method), receiptFileId: e.receipt_file_id, dossierId: e.reservation_id, date: isoDay(e.day), by: e.created_by_name, at: e.created_at.toISOString(), clientRef: e.client_ref };
  }

  /** Dépense : `X-Idempotency-Key` obligatoire ; rejouée → 200, même dépense. */
  async addExpense(caller: Caller, key: unknown, body: Record<string, unknown>): Promise<{ status: 200 | 201; body: ReturnType<CashService["expenseView"]> & { replayed: boolean } }> {
    const ref = String(key ?? "").trim();
    if (!IDEMPOTENCY_KEY.test(ref)) throw badRequest("En-tête X-Idempotency-Key obligatoire.", "idempotency_key_required");
    const known = await this.ops.expenseByRef(ref);
    if (known) return { status: 200, body: { ...this.expenseView(known), replayed: true } };
    const label = String(body?.label ?? "").trim().slice(0, 200);
    const amount = Number(body?.amount);
    const method = METHODS[String(body?.method ?? "cash")];
    const day = this.day(body?.date);
    if (!label) throw badRequest("Libellé de la dépense obligatoire.");
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) throw badRequest("Montant invalide.", "amount_invalid");
    if (!method) throw badRequest("Mode : cash, transfer, card ou cheque.", "method_invalid");
    if (day > addDays(new Date(this.now()).toISOString().slice(0, 10), 1)) throw badRequest("Date dans le futur.", "date_invalid");
    const receipt = typeof body?.receiptFileId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(body.receiptFileId) ? body.receiptFileId : null;
    if (await this.closedFor(day, caller.id)) throw conflict("cash_closed", "Caisse clôturée pour ce jour : réouverture par le gérant nécessaire.");
    const id = uniqueId();
    const inserted = await this.ops.insertExpense({ id, client_ref: ref, day, kind: "expense", label, amount, method, receipt_file_id: receipt, reservation_id: null, created_by: caller.id, created_by_name: caller.name ?? null });
    const row = await this.ops.expenseByRef(ref);
    if (!inserted) return { status: 200, body: { ...this.expenseView(row!), replayed: true } };
    await this.audit.record({ caller, collection: "cash", documentId: id, action: "create", message: `Dépense de ${amount} DH (${contractMethod(method)}) : ${label}${receipt ? " — justificatif joint" : ""}` });
    this.today?.invalidate();
    return { status: 201, body: { ...this.expenseView(row!), replayed: false } };
  }

  /** Clôture : agent → sa caisse ; gérant / comptable → caisse de l'agence (ou d'un membre). */
  async close(caller: Caller, body: Record<string, unknown>) {
    const day = this.day(body?.date);
    const counted = Number(body?.countedCash);
    if (!Number.isFinite(counted) || counted < 0) throw badRequest("countedCash : montant compté en espèces attendu.");
    const user = this.scope(caller, body?.userId);
    const v = await this.view(caller, { date: day, userId: user ?? undefined });
    const gap = round2(counted - v.expectedCash);
    const row = await this.ops.close({ day, user_id: user ?? "", expected_cash: v.expectedCash, counted_cash: counted, gap, totals: v.byMethod, note: String(body?.note ?? "").trim().slice(0, 500) || null, closed_by: caller.name ?? caller.id });
    await this.audit.record({ caller, collection: "cash", documentId: `${day}:${user ?? "agence"}`, action: "close", changes: { attendu: v.expectedCash, compté: counted, écart: gap }, message: `Caisse du ${day.split("-").reverse().join("/")} clôturée${user ? "" : " (agence)"} : attendu ${v.expectedCash} DH, compté ${counted} DH, écart ${gap} DH` });
    return { ...(await this.view(caller, { date: day, userId: user ?? undefined })), closedAt: row.closed_at.toISOString() };
  }

  /** Gérant : réouverture d'une journée close (motif journalisé). */
  async reopen(caller: Caller, body: Record<string, unknown>) {
    if (!caller.isAdmin) throw forbidden("Réouverture de caisse : réservée au gérant.");
    const day = this.day(body?.date);
    const user = typeof body?.userId === "string" ? body.userId : "";
    const note = String(body?.note ?? "").trim().slice(0, 500);
    if (!note) throw badRequest("Motif de la réouverture obligatoire.", "reason_required");
    const row = await this.ops.reopen(day, user, caller.name ?? caller.id, note);
    if (!row) throw notFound("closing_not_found", "Aucune clôture active pour ce jour.");
    await this.audit.record({ caller, collection: "cash", documentId: `${day}:${user || "agence"}`, action: "reopen", message: `Caisse du ${day.split("-").reverse().join("/")} rouverte — ${note}` });
    return { date: day, userId: user || null, reopenedAt: row.reopened_at?.toISOString() ?? null };
  }

  /** Comptable / gérant : exécution d'un remboursement d'annulation (« to_pay » → payé), sortie de caisse. */
  async executeRefund(reservationId: string, caller: Caller, key: unknown, body: Record<string, unknown>) {
    if (!caller.isAdmin && !caller.roles.includes("accounting")) throw forbidden("Remboursement : gérant ou comptabilité.");
    const ref = String(key ?? "").trim();
    if (!IDEMPOTENCY_KEY.test(ref)) throw badRequest("En-tête X-Idempotency-Key obligatoire.", "idempotency_key_required");
    const known = await this.ops.expenseByRef(ref);
    if (known) return { status: 200 as const, body: { ...this.expenseView(known), replayed: true } };
    const row = await this.repo.findRowOrNull("reservations", reservationId);
    if (!row) throw notFound("document_not_found", "Dossier introuvable.");
    const c = row.data.cancellation as Record<string, unknown> | undefined;
    if (!c || c.refundStatus !== "to_pay") throw conflict("no_refund_due", "Aucun remboursement à exécuter sur ce dossier.");
    const method = METHODS[String(body?.method ?? "transfer")];
    if (!method) throw badRequest("Mode : cash, transfer, card ou cheque.", "method_invalid");
    const day = this.day(body?.date);
    if (await this.closedFor(day, caller.id)) throw conflict("cash_closed", "Caisse clôturée pour ce jour.");
    const amount = num(c.refundAmount);
    const id = uniqueId();
    const inserted = await this.ops.insertExpense({ id, client_ref: ref, day, kind: "refund", label: `Remboursement dossier ${String(row.data.ref ?? reservationId)}`, amount, method, receipt_file_id: null, reservation_id: reservationId, created_by: caller.id, created_by_name: caller.name ?? null });
    const exp = (await this.ops.expenseByRef(ref))!;
    if (!inserted) return { status: 200 as const, body: { ...this.expenseView(exp), replayed: true } };
    await this.repo.patch("reservations", reservationId, { cancellation: { ...c, refundStatus: "paid", refundPaidAt: new Date(this.now()).toISOString(), refundMethod: contractMethod(method), refundPaidBy: caller.id } });
    await this.audit.record({ caller, collection: "reservations", documentId: reservationId, action: "update", changes: { remboursement: ["à payer", "payé"] }, message: `Remboursement de ${amount} DH exécuté (${contractMethod(method)})` });
    this.dossiers.invalidate();
    return { status: 201 as const, body: { ...this.expenseView(exp), replayed: false } };
  }
}

/** Même client : compte, email ou téléphone du voyageur principal en commun. */
export function sameClient(a: Record<string, unknown>, b: Record<string, unknown>, creditEmail?: string | null): boolean {
  const user = (d: Record<string, unknown>) => (typeof d.userId === "string" && d.userId ? d.userId : null);
  const email = (d: Record<string, unknown>) => String(d.userEmail ?? "").trim().toLowerCase() || null;
  const phone = (d: Record<string, unknown>) => phoneKey(participantsOf(d)[0]?.phone);
  if (user(a) && user(a) === user(b)) return true;
  const emails = new Set([email(a), creditEmail?.trim().toLowerCase() || null].filter(Boolean));
  if (email(b) && emails.has(email(b))) return true;
  return !!phone(a) && phone(a) === phone(b);
}

/** Avoirs et export comptable (lot 4). */
@Injectable()
export class AccountingService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly ops: OpsRepo,
    private readonly audit: AuditService,
    @Optional() private readonly payments?: PaymentsService,
    @Optional() private readonly agency?: AgencyService,
  ) {}

  private creditView(c: CreditRow, today: string) {
    const used = num(c.used_amount);
    return { id: c.id, number: c.number, dossierId: c.reservation_id, client: c.client_name, email: c.client_email, amount: num(c.amount), used, remaining: round2(num(c.amount) - used), expiresAt: isoDay(c.expires_at), status: creditStatus(c, today), usedAt: c.used_at?.toISOString() ?? null, createdAt: c.created_at.toISOString() };
  }

  /**
   * Utilisation d'un avoir sur un dossier du même client : paiement « credit »
   * (même chemin que les encaissements, X-Idempotency-Key), montant = min(reste
   * de l'avoir, reste dû). Utilisation partielle : le reste de l'avoir reste ouvert.
   */
  async applyCredit(creditId: string, caller: Caller, key: unknown, body: Record<string, unknown>) {
    if (!caller.isAdmin && !caller.roles.includes("accounting")) throw forbidden("Utilisation d'un avoir : gérant ou comptabilité.");
    if (!this.payments) throw badRequest("Encaissements indisponibles.");
    const ref = String(key ?? "").trim();
    if (!IDEMPOTENCY_KEY.test(ref)) throw badRequest("En-tête X-Idempotency-Key obligatoire.", "idempotency_key_required");
    const reservationId = String(body?.reservationId ?? "");
    const credit = await this.ops.credit(creditId);
    if (!credit) throw notFound("credit_not_found", "Avoir introuvable.");
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const known = await this.repo.paymentByRef(ref);
    if (!known) {
      const status = creditStatus(credit, today);
      if (status === "expired") throw conflict("credit_expired", `Avoir ${credit.number} expiré le ${isoDay(credit.expires_at).split("-").reverse().join("/")}.`);
      if (status === "used") throw conflict("credit_used", `Avoir ${credit.number} déjà utilisé en totalité.`);
    }
    const target = await this.repo.findRowOrNull("reservations", reservationId);
    if (!target) throw notFound("document_not_found", "Dossier introuvable.");
    const source = await this.repo.findRowOrNull("reservations", credit.reservation_id);
    if (!sameClient(source?.data ?? {}, target.data, credit.client_email)) throw conflict("credit_other_client", "Cet avoir appartient à un autre client.");
    if (target.data.status === "cancelled") throw conflict("reservation_cancelled", "Dossier annulé.");
    if (known) {
      const replay = await this.payments.record(reservationId, caller, ref, { amount: 1, method: "credit" }, { creditNumber: credit.number });
      return { status: replay.status, body: { ...replay.body, credit: this.creditView((await this.ops.credit(credit.id))!, today) } };
    }
    const agency = this.agency ? await this.agency.get() : null;
    const due = agency ? financeOf(target.data, target.created_at, agency, today).remaining : num(target.data.totalEstimate);
    const used = await this.ops.useCredit(credit.id, ref, reservationId, due, caller.id);
    if ("error" in used) throw used.error === "credit_used" ? conflict("credit_used", `Avoir ${credit.number} déjà utilisé en totalité.`) : conflict("nothing_due", "Rien à régler sur ce dossier.");
    let out;
    try {
      out = await this.payments.record(reservationId, caller, ref, { amount: num(used.use.amount), method: "credit", date: today, note: `Avoir ${credit.number}` }, { creditNumber: credit.number });
    } catch (e) {
      // Paiement refusé (dossier modifié entre-temps…) : l'avoir retrouve son reste.
      if (used.created) await this.ops.revertCreditUse(ref);
      throw e;
    }
    const fresh = (await this.ops.credit(credit.id))!;
    if (used.created) {
      await this.audit.record({ caller, collection: "credits", documentId: credit.id, action: "update", changes: { utilisé: [num(credit.used_amount), num(fresh.used_amount)] }, message: `Avoir ${credit.number} utilisé : ${num(used.use.amount)} DH sur le dossier ${String(target.data.ref ?? reservationId)} (reste ${round2(num(fresh.amount) - num(fresh.used_amount))} DH)` });
    }
    return { status: out.status, body: { ...out.body, credit: this.creditView(fresh, today) } };
  }

  async credits(status: unknown) {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const all = (await this.ops.credits()).map((c) => this.creditView(c, today));
    return ["open", "used", "expired"].includes(String(status)) ? all.filter((c) => c.status === status) : all;
  }

  /** Données du mois : factures, avoirs, encaissements, dépenses et remboursements, synthèse par mode. */
  async month(month: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest("month : AAAA-MM attendu.");
    const from = `${month}-01`;
    const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const to = addDays(next, -1);
    const reservations = await this.repo.reservations();
    const full = await Promise.all(reservations.map((r) => this.repo.findRowOrNull("reservations", r.id)));
    const invoices = full
      .filter((r): r is Row => !!r && typeof r.data.invoiceNumber === "string" && String(r.data.invoiceDate ?? "") >= from && String(r.data.invoiceDate ?? "") <= to)
      .map((r) => ({ number: String(r.data.invoiceNumber), date: String(r.data.invoiceDate), dossier: String(r.data.ref ?? r.id), client: String(r.data.userName ?? ""), total: num(r.data.totalEstimate) }))
      .sort((a, b) => a.number.localeCompare(b.number));
    const credits = (await this.ops.creditsCreated(from, to)).map((c) => ({ number: c.number, date: c.created_at.toISOString().slice(0, 10), dossier: c.reservation_id, client: c.client_name ?? "", amount: num(c.amount), expiresAt: isoDay(c.expires_at) }));
    const payments = paymentLines(full.filter((r): r is Row => !!r)).filter((p) => p.date >= from && p.date <= to).sort((a, b) => a.date.localeCompare(b.date));
    const expenses = (await this.ops.expenses(from, to, null)).map((e) => ({ date: isoDay(e.day), kind: e.kind, label: e.label, method: contractMethod(e.method), amount: num(e.amount), by: e.created_by_name ?? "", dossier: e.reservation_id ?? "" }));
    const totals = cashTotals(payments, expenses);
    return { month, from, to, invoices, credits, payments, expenses, summary: { byMethod: totals.byMethod, collected: totals.collected, creditsApplied: totals.creditsApplied, expenses: round2(expenses.filter((e) => e.kind === "expense").reduce((s, e) => s + e.amount, 0)), refunds: round2(expenses.filter((e) => e.kind === "refund").reduce((s, e) => s + e.amount, 0)), invoiced: round2(invoices.reduce((s, i) => s + i.total, 0)), credited: round2(credits.reduce((s, c) => s + c.amount, 0)) } };
  }

  /** Export mensuel pour le comptable (xlsx ou csv) — gérant et comptabilité, journalisé. */
  async export(caller: Caller, month: string, format: "xlsx" | "csv") {
    if (!caller.isAdmin && !caller.roles.includes("accounting")) throw forbidden("Export comptable : gérant ou comptabilité.");
    const m = await this.month(month);
    await this.audit.record({ caller, collection: "accounting", documentId: month, action: "export", message: `Export comptable ${month} (${format}) : ${m.invoices.length} facture(s), ${m.credits.length} avoir(s), ${m.payments.length} encaissement(s), ${m.expenses.length} dépense(s)` });
    const filename = `export-comptable-${month}.${format}`;
    if (format === "csv") {
      const esc = (v: unknown) => {
        const s = String(v ?? "");
        return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [["type", "date", "numero", "dossier", "client", "libelle", "mode", "montant"].join(";")];
      for (const i of m.invoices) lines.push(["facture", i.date, i.number, i.dossier, i.client, "", "", i.total.toFixed(2)].map(esc).join(";"));
      for (const c of m.credits) lines.push(["avoir", c.date, c.number, c.dossier, c.client, `valable jusqu'au ${c.expiresAt}`, "", (-c.amount).toFixed(2)].map(esc).join(";"));
      for (const p of m.payments) lines.push(["encaissement", p.date, p.id, p.ref ?? p.dossierId, p.client, "", p.method, p.amount.toFixed(2)].map(esc).join(";"));
      for (const e of m.expenses) lines.push([e.kind === "refund" ? "remboursement" : "depense", e.date, "", e.dossier, "", e.label, e.method, (-e.amount).toFixed(2)].map(esc).join(";"));
      return { buffer: Buffer.from(`﻿${lines.join("\r\n")}\r\n`, "utf8"), filename, contentType: "text/csv; charset=utf-8" };
    }
    const wb = new ExcelJS.Workbook();
    const sheet = (name: string, cols: [string, string, number][], rows: object[]) => {
      const ws = wb.addWorksheet(name);
      ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
      for (const r of rows) ws.addRow(r);
      ws.getRow(1).font = { bold: true };
    };
    sheet("Synthèse", [["Poste", "k", 34], ["Montant (DH)", "v", 16]], [
      ...Object.entries(m.summary.byMethod).map(([k, v]) => ({ k: `Encaissements — ${k}`, v })),
      { k: "Total encaissé", v: m.summary.collected },
      { k: "Dépenses", v: m.summary.expenses },
      { k: "Remboursements", v: m.summary.refunds },
      { k: "Facturé", v: m.summary.invoiced },
      { k: "Avoirs émis", v: m.summary.credited },
      // Régime de TVA de l'agence à confirmer (marge des agences de voyage ?) : non calculée.
      { k: "TVA (à confirmer avec le comptable)", v: null },
    ]);
    sheet("Factures", [["Numéro", "number", 14], ["Date", "date", 12], ["Dossier", "dossier", 22], ["Client", "client", 28], ["Total", "total", 14]], m.invoices);
    sheet("Avoirs", [["Numéro", "number", 14], ["Date", "date", 12], ["Dossier", "dossier", 22], ["Client", "client", 28], ["Montant", "amount", 14], ["Valable jusqu'au", "expiresAt", 16]], m.credits);
    sheet("Encaissements", [["Date", "date", 12], ["Dossier", "ref", 22], ["Client", "client", 28], ["Mode", "method", 12], ["Montant", "amount", 14], ["Par", "by", 18]], m.payments);
    sheet("Dépenses", [["Date", "date", 12], ["Type", "kind", 14], ["Libellé", "label", 34], ["Mode", "method", 12], ["Montant", "amount", 14], ["Par", "by", 18], ["Dossier", "dossier", 22]], m.expenses);
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), filename, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
}

/** Rentabilité (gérant) : chiffres du planning des départs, point mort, trésorerie à 30 jours. */
@Injectable()
export class ProfitabilityService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly finance: FinanceService,
    private readonly agency: AgencyService,
  ) {}

  async view(fromRaw: unknown, toRaw: unknown) {
    const today = todayIso();
    const from = typeof fromRaw === "string" && ISO.test(fromRaw) ? fromRaw : addDays(today, -30);
    const to = typeof toRaw === "string" && ISO.test(toRaw) ? toRaw : addDays(today, 180);
    if (to < from) throw badRequest("Période invalide.");
    const planning = await this.finance.planning(from, to);
    const products = new Map((await this.repo.products()).filter(isPackageRow).map((p) => [p.id, p]));
    const costsByDeparture = new Map<string, ReturnType<typeof supplierCostsOf>>();
    const departures = planning.departures.map((d) => {
      const blob = parseJSON<PackageData & Record<string, unknown>>(products.get(d.packageId)?.data.data, {});
      const dep = departureForStart(blob, d.start) as (Record<string, unknown> | null);
      const costs = supplierCostsOf(dep?.supplierCosts);
      costsByDeparture.set(d.key, costs);
      const split = splitCosts(costs);
      // Prix moyen : chiffre d'affaires ÷ voyageurs vendus, sinon prix « dès » + supplément du départ.
      const avg = d.pax > 0 ? d.revenue / d.pax : num(products.get(d.packageId)?.data.basePrice) + d.supplement;
      // Sans coûts fournisseurs saisis : les coûts du dossier (planning) servent de coûts fixes.
      const fixed = costs.length ? split.fixed : d.costs;
      return {
        packageId: d.packageId, title: d.packageTitle, from: d.start, sold: d.pax, capacity: d.capacity,
        revenue: d.revenue, costs: d.costs, margin: d.margin, marginPct: d.revenue > 0 ? round2((d.margin / d.revenue) * 100) : null,
        breakEvenSeats: breakEvenSeats(fixed, avg, split.perPax), daysLeft: daysBetween(today, d.start),
      };
    });
    const totals = departures.reduce((t, d) => ({ revenue: t.revenue + d.revenue, costs: t.costs + d.costs, margin: t.margin + d.margin }), { revenue: 0, costs: 0, margin: 0 });
    // Trésorerie à 30 jours : échéances clients à encaisser, échéances fournisseurs non réglées.
    const agency = await this.agency.get();
    const until = addDays(today, 30);
    const toCollect = (await this.repo.reservations())
      .filter((r) => ["pending", "confirmed", "paid"].includes(String(r.data.status ?? "pending")))
      .flatMap((r) => financeOf(r.data, r.created_at, agency, today).installments)
      .filter((i) => i.remaining > 0 && i.dueDate <= until)
      .reduce((s, i) => s + i.remaining, 0);
    const suppliers = supplierDues(planning.departures.map((d) => ({ title: d.packageTitle, start: d.start, pax: d.pax, costs: costsByDeparture.get(d.key) ?? [] })), today);
    return {
      from, to,
      totals: { ...totals, marginPct: totals.revenue > 0 ? round2((totals.margin / totals.revenue) * 100) : null },
      departures,
      cashflow30d: { toCollect: round2(toCollect), toPay: round2(suppliers.reduce((s, x) => s + x.amount, 0)), suppliers },
    };
  }
}

/** Équipe (gérant) : chiffres par membre, assistant, conversations en attente, réaffectation. */
@Injectable()
export class TeamService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly ops: OpsRepo,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    private readonly kpis: KpisService,
    @Optional() private readonly push?: PushService,
  ) {}

  async view(periodRaw: unknown) {
    const idx = await this.dossiers.index();
    const from = KpisService.periodStart(periodRaw === "week" || periodRaw === "year" ? String(periodRaw) : "month", idx.today);
    const to = idx.today;
    const inPeriod = (d: string) => d >= from && d <= to;
    const [staff, convs, waiting, actions] = await Promise.all([this.ops.staff(), this.ops.conversationStats(new Date(`${from}T00:00:00Z`), new Date(`${addDays(to, 1)}T00:00:00Z`)), this.ops.waiting(), this.ops.recentActions()]);
    const res = idx.items.filter((i) => i.summary.kind === "reservation");
    const minutes = (a: Date | null, b: Date) => (a ? (new Date(a).getTime() - new Date(b).getTime()) / 60_000 : NaN);
    const members = staff.map((u) => {
      const mine = res.filter((i) => i.summary.assignedTo === u.id);
      const sold = mine.filter((i) => inPeriod(i.createdAt.slice(0, 10)) && i.summary.status !== "cancelled");
      const prospects = idx.items.filter((i) => i.summary.kind === "prospect" && i.summary.assignedTo === u.id && inPeriod(i.createdAt.slice(0, 10)));
      const role = u.labels.includes("admin") ? "admin" : u.labels.includes("agent") ? "agent" : "accounting";
      const fr = median(convs.filter((c) => c.assigned_to === u.id).map((c) => minutes(c.first_human_response_at, c.created_at)));
      return {
        userId: u.id, name: u.name || u.email, role, dossiers: mine.filter((i) => ["pending", "confirmed", "paid"].includes(i.summary.status)).length,
        revenue: round2(sold.reduce((s, i) => s + i.summary.total, 0)),
        firstResponseMedianMin: fr === null ? null : Math.round(fr),
        prospectsWonPct: sold.length + prospects.length ? Math.round((sold.length / (sold.length + prospects.length)) * 100) : null,
        objective: idx.agency.monthlyTargets?.users?.[u.id] ?? null,
        achieved: round2(mine.flatMap((i) => i.payments).filter((p) => inPeriod(p.date) && p.method !== "credit").reduce((s, p) => s + p.amount, 0)),
      };
    });
    const seconds = median(convs.map((c) => (c.first_agent_response_at ? (new Date(c.first_agent_response_at).getTime() - new Date(c.created_at).getTime()) / 1000 : NaN)));
    return {
      period: { from, to },
      members,
      agent: {
        conversations: convs.length,
        firstResponseMedianSec: seconds === null ? null : Math.round(seconds),
        resolvedWithoutHumanPct: convs.length ? Math.round((convs.filter((c) => c.human_messages === 0).length / convs.length) * 100) : null,
        revenueAttributed: round2(res.filter((i) => (i.summary.source === "chat" || i.summary.source === "whatsapp") && inPeriod(i.createdAt.slice(0, 10)) && i.summary.status !== "cancelled").reduce((s, i) => s + i.summary.total, 0)),
      },
      waiting: waiting.map((w) => ({ conversationId: w.id, client: w.client, sinceMin: Math.max(0, Math.round((this.now() - new Date(w.last_inbound_at).getTime()) / 60_000)), assignedTo: w.assigned_to })),
      recentActions: actions.map((a) => ({ at: a.at.toISOString(), who: a.user_name, message: a.message || `${a.action} ${a.collection}` })),
    };
  }

  /** `{ kind: "conversation" | "dossier", id, toUserId }` — journalisé, push au nouveau responsable. */
  async reassign(caller: Caller, body: Record<string, unknown>) {
    const kind = body?.kind === "conversation" ? "conversation" : body?.kind === "dossier" ? "dossier" : null;
    if (!kind) throw badRequest("kind : conversation ou dossier.");
    const id = String(body?.id ?? "");
    const to = String(body?.toUserId ?? "");
    const member = (await this.ops.staff()).find((u) => u.id === to);
    if (!member) throw badRequest("Membre de l'équipe inconnu.");
    let previous: string | null = null;
    let payload: StaffEventPayload = {};
    if (kind === "conversation") {
      const conv = await this.ops.conversation(id);
      if (!conv) throw notFound("conversation_not_found", "Conversation introuvable.");
      previous = conv.assigned_to;
      await this.ops.assignConversation(id, to);
      payload = { conversationId: id, reservationId: conv.reservation_id };
      await this.audit.record({ caller, collection: "chat_conversations", documentId: id, action: "update", changes: { assignedTo: [previous, to] }, message: `Conversation confiée à ${member.name || member.email}` });
    } else {
      const row = (await this.repo.findRowOrNull("reservations", id)) ?? (await this.repo.findRowOrNull("clients", id));
      if (!row) throw notFound("document_not_found", "Dossier introuvable.");
      previous = (row.data.assignedTo as string) || null;
      await this.repo.patch(row.collection, id, { assignedTo: to });
      payload = row.collection === "reservations" ? reservationPayload(id, row.data) : {};
      await this.audit.record({ caller, collection: row.collection, documentId: id, action: "update", changes: { assignedTo: [previous, to] }, message: `${row.collection === "clients" ? "Prospect" : "Dossier"} confié à ${member.name || member.email}` });
      this.dossiers.invalidate();
    }
    void this.push?.notifyStaff("dossier_assigned", { ...payload, assignKind: kind, recipients: [to], actorId: caller.id, dedupeKey: `assigned:${kind}:${id}:${to}:${Math.floor(this.now() / 60_000)}` });
    return { kind, id, from: previous, to };
  }

  /** Ses propres chiffres (tout membre ; le conseiller ne voit jamais ceux des autres). */
  me(caller: Caller, period: unknown) {
    return this.kpis.kpis({ ...caller, isAdmin: false, roles: ["agent"] }, period);
  }
}
