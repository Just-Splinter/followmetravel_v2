import { Injectable, Logger, Optional } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { normalizePhone } from "../chat/chat.core";
import { ChatStore } from "../chat/chat.store";
import { DocumentsService } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { badRequest } from "../common/errors";
import { uniqueId } from "../common/ids";
import { financeOf } from "../finance/schedule";
import { EmailsService } from "../mail/emails.service";
import { parseJSON } from "../reservations/pricing";
import { ReservationsService } from "../reservations/reservations.service";
import { todayIso, addDays } from "../reservations/travel-dates";
import { parseTriggers } from "../whatsapp/whatsapp.core";
import { conflict } from "../common/mobile-errors";
import { DossiersService, financeFor } from "./dossiers.service";
import { participantsOf } from "./dossiers.core";
import { MobileRepo, type PaymentRef } from "./mobile.repo";
import { TodayService } from "./overview.service";
import { OpsRepo } from "./ops.repo";

/** Modes de paiement du contrat ; le chèque est rangé « check » comme dans le dashboard. */
const METHODS: Record<string, string> = { cash: "cash", transfer: "transfer", card: "card", cheque: "check", check: "check" };
const toContract = (m: string) => (m === "check" ? "cheque" : m);
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,80}$/;

export interface PaymentInput {
  amount: number;
  method: string;
  date: string;
  receiptFileId: string | null;
  note: string;
  confirmOverpay: boolean;
}

/** Corps de POST /v1/reservations/:id/payments → paiement validé (400 sinon). */
export function parsePaymentInput(body: Record<string, unknown>, today = todayIso(), allowCredit = false): PaymentInput {
  const amount = Number(body?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100 || amount > 10_000_000) throw badRequest("Montant invalide (DH, 2 décimales au plus).", "amount_invalid");
  // « credit » (avoir) : seulement par POST /v1/mobile/credits/:id/apply, jamais saisi à la main.
  const method = allowCredit && body?.method === "credit" ? "credit" : METHODS[String(body?.method ?? "")];
  if (!method) throw badRequest("Mode de paiement : cash, transfer, card ou cheque.", "method_invalid");
  const date = body?.date === undefined || body?.date === null || body?.date === "" ? today : String(body.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || date > addDays(today, 1)) throw badRequest("Date invalide (AAAA-MM-JJ, pas dans le futur).", "date_invalid");
  const receipt = body?.receiptFileId;
  if (receipt !== undefined && receipt !== null && receipt !== "" && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(String(receipt))) throw badRequest("receiptFileId invalide.", "receipt_invalid");
  return {
    amount,
    method,
    date,
    receiptFileId: receipt ? String(receipt) : null,
    note: String(body?.note ?? "").trim().slice(0, 500),
    confirmOverpay: body?.confirmOverpay === true,
  };
}

/**
 * Encaissement idempotent depuis l'app (file hors ligne, réseau instable) :
 * la clé X-Idempotency-Key (clientRef) est unique en base — rejouée, elle
 * renvoie le même paiement, même si les deux requêtes arrivent sur deux pods.
 * Le dossier est verrouillé pendant le contrôle du reste dû.
 *
 * Suites (mêmes que le dashboard) : journal, push « payment_recorded » à
 * l'équipe et WhatsApp « paiement enregistré » si le client a donné son
 * accord (DocumentsService.afterUpdate), sinon reçu par email, facture
 * émise quand le dossier est soldé.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly repo: MobileRepo,
    private readonly docs: DocumentsService,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    private readonly reservations: ReservationsService,
    private readonly dossiers: DossiersService,
    @Optional() private readonly today?: TodayService,
    @Optional() private readonly emails?: EmailsService,
    @Optional() private readonly chat?: ChatStore,
    @Optional() private readonly ops?: OpsRepo,
  ) {}

  private paymentView(p: Record<string, unknown> | undefined, ref: PaymentRef) {
    return {
      id: String(p?.id ?? ref.payment_id),
      amount: Number(p?.amount ?? ref.amount),
      method: toContract(String(p?.method ?? ref.method)),
      date: String(p?.date ?? (ref.paid_on instanceof Date ? ref.paid_on.toISOString().slice(0, 10) : String(ref.paid_on).slice(0, 10))),
      by: String(p?.byName ?? p?.by ?? ref.created_by ?? ""),
      clientRef: ref.client_ref,
      receiptFileId: (p?.receiptFileId as string | undefined) ?? ref.receipt_file_id ?? null,
    };
  }

  private async replay(id: string, ref: PaymentRef, caller: Caller) {
    if (ref.reservation_id !== id) throw conflict("idempotency_conflict", "Cette clé d'idempotence a déjà servi pour un autre dossier.");
    const row = await this.repo.findRow("reservations", id);
    const p = parseJSON<Record<string, unknown>[]>(row.data.payments, []).find((x) => String(x.id ?? x.$id) === ref.payment_id);
    return { status: 200 as const, body: { payment: this.paymentView(p, ref), finance: financeFor(row, await this.agency.get(), caller), receipt: null as "whatsapp" | "email" | null, replayed: true } };
  }

  /** `opts.creditNumber` : règlement par avoir (AccountingService.applyCredit), pas une entrée de caisse. */
  async record(id: string, caller: Caller, key: unknown, body: Record<string, unknown>, opts: { creditNumber?: string } = {}) {
    const clientRef = String(key ?? "").trim();
    if (!IDEMPOTENCY_KEY.test(clientRef)) throw badRequest("En-tête X-Idempotency-Key obligatoire (clientRef, uuid v4).", "idempotency_key_required");
    const known = await this.repo.paymentByRef(clientRef);
    if (known) return this.replay(id, known, caller);
    const input = parsePaymentInput(body, todayIso(), !!opts.creditNumber);
    const byCredit = input.method === "credit";
    const agency = await this.agency.get();
    if (input.method === "transfer" && input.amount > agency.transferReceiptRequiredAbove && !input.receiptFileId) {
      throw badRequest(`Photo du reçu obligatoire pour un virement de plus de ${agency.transferReceiptRequiredAbove} DH.`, "receipt_required");
    }
    // Caisse clôturée pour ce jour (la sienne ou celle de l'agence) : réouverture par le gérant d'abord.
    if (!byCredit && this.ops && (await this.ops.closings(input.date)).some((c) => !c.reopened_at && (c.user_id === "" || c.user_id === caller.id))) {
      throw conflict("cash_closed", "Caisse clôturée pour ce jour : réouverture par le gérant nécessaire.");
    }
    const outcome = await this.repo.withReservationLock(id, async (tx) => {
      const again = await tx.paymentByRef(clientRef);
      if (again) return { replay: again };
      const r = tx.reservation;
      if (r.data.status === "cancelled") throw conflict("reservation_cancelled", "Dossier annulé : encaissement impossible.");
      const f = financeOf(r.data, r.created_at, agency, todayIso());
      if (input.amount > f.remaining + 0.005 && !input.confirmOverpay) {
        throw conflict("overpay", `Montant supérieur au reste dû (${f.remaining} DH) : confirmez l'encaissement.`, { remaining: f.remaining });
      }
      const paymentId = uniqueId();
      const payment = {
        id: paymentId, $id: paymentId, amount: input.amount, method: input.method, date: input.date, reference: "", note: input.note,
        receiptFileId: input.receiptFileId, ...(opts.creditNumber ? { creditNumber: opts.creditNumber } : {}), by: caller.id, byName: caller.name ?? null, clientRef, createdAt: new Date().toISOString(), source: "mobile",
      };
      const inserted = await tx.insertRef({ client_ref: clientRef, reservation_id: id, payment_id: paymentId, amount: input.amount, method: input.method, paid_on: input.date, receipt_file_id: input.receiptFileId, created_by: caller.id });
      if (!inserted) return { replay: (await tx.paymentByRef(clientRef))! };
      const before = parseJSON<Record<string, unknown>[]>(r.data.payments, []);
      const list = Array.isArray(before) ? before : [];
      const patch = { payments: JSON.stringify([...list, payment]) };
      await tx.patchReservation(patch);
      return { payment, before: r.data, patch, total: f.total, paidAfter: f.paid + input.amount };
    });
    if ("replay" in outcome) return this.replay(id, outcome.replay as PaymentRef, caller);

    const { payment, before, patch } = outcome;
    this.dossiers.invalidate();
    this.today?.invalidate();
    await this.audit.record({
      caller, collection: "reservations", documentId: id, action: "update",
      changes: { paiement: [null, `${payment.amount} DH (${toContract(payment.method)}) du ${payment.date}`] },
      message: byCredit ? `Règlement de ${payment.amount} DH par l'avoir ${opts.creditNumber}` : `Encaissement de ${payment.amount} DH (${toContract(payment.method)}) depuis l'application mobile`,
    });
    // Push « paiement enregistré » à l'équipe, WhatsApp au client (accord « suivi du dossier ») : logique du dashboard.
    this.docs.afterUpdate("reservations", id, before, patch, caller);
    const receipt = byCredit ? null : await this.receipt(id, before, payment.id, caller);
    if (outcome.total > 0 && outcome.paidAfter >= outcome.total - 0.005) {
      const inv = await this.reservations.issueInvoice(id).catch((e: Error) => {
        this.logger.warn(`facture du dossier ${id} non émise : ${e.message}`);
        return null;
      });
      if (inv?.created) await this.audit.record({ caller, collection: "reservations", documentId: id, action: "document", message: `Facture ${inv.invoiceNumber} émise (dossier soldé)` });
    }
    const row = await this.repo.findRow("reservations", id);
    return {
      status: 201 as const,
      body: {
        payment: this.paymentView(payment, { client_ref: clientRef, reservation_id: id, payment_id: payment.id, amount: payment.amount, method: payment.method, paid_on: payment.date, receipt_file_id: payment.receiptFileId, created_by: caller.id, created_at: new Date() }),
        finance: financeFor(row, agency, caller),
        receipt,
        replayed: false,
      },
    };
  }

  /** WhatsApp si le déclencheur est actif et que le client a donné son accord ; sinon reçu par email. */
  private async receipt(id: string, data: Record<string, unknown>, paymentId: string, caller: Caller): Promise<"whatsapp" | "email" | null> {
    try {
      if (await this.whatsappReceipt(data)) return "whatsapp";
      const r = await this.emails?.sendPaymentReceipt(id, paymentId, caller);
      return r?.sent ? "email" : null;
    } catch (e) {
      this.logger.warn(`reçu du paiement ${paymentId} non envoyé : ${(e as Error).message}`);
      return null;
    }
  }

  private async whatsappReceipt(data: Record<string, unknown>): Promise<boolean> {
    if (!this.chat) return false;
    const cfg = parseTriggers((await this.chat.settings()).triggers).payment_recorded;
    if (!cfg?.enabled || !cfg.template) return false;
    const phone = normalizePhone(participantsOf(data)[0]?.phone);
    const contact = (phone ? await this.chat.contactByPhone(phone) : null) ?? (typeof data.userId === "string" && data.userId ? await this.chat.contactByUser(data.userId) : null);
    return !!contact && !contact.blocked && !!contact.utility_opt_in_at && !contact.utility_opt_out_at;
  }
}
