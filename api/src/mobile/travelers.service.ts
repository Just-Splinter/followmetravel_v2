import { Injectable, Optional } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { toDocument, type Row } from "../collections/documents.service";
import { EDITORS, hasRole, type Caller } from "../collections/policies";
import { badRequest, forbidden, notFound } from "../common/errors";
import { conflict } from "../common/mobile-errors";
import { reservationTravel } from "../finance/schedule";
import { EmailsService } from "../mail/emails.service";
import { PdfService } from "../pdf/pdf.service";
import { assertPassports } from "../reservations/passport";
import { isOmraData } from "../reservations/omra";
import { parseJSON } from "../reservations/pricing";
import { StorageService } from "../storage/storage.service";
import { WhatsappService } from "../whatsapp/whatsapp.service";
import { ATTACH_KEY, attachmentsOf, documentList } from "./documents.core";
import { DossiersService, travelerView } from "./dossiers.service";
import { participantsOf } from "./dossiers.core";
import { MobileRepo } from "./mobile.repo";
import { QuotesService } from "./quotes.service";
import { toE164 } from "./rules";

const TRAVELER_FIELDS = ["fullName", "civility", "birthDate", "nationality", "phone", "email", "passportNumber", "passportExpiry", "type"] as const;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Fiche dossier — voyageurs (passeports masqués, affichage en clair tracé),
 * documents (liste unifiée, pièces jointes), lien sécurisé vers l'espace
 * client, relance de la validation par le client (SPECS M5).
 */
@Injectable()
export class TravelersService {
  now = () => Date.now();

  constructor(
    private readonly repo: MobileRepo,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    private readonly dossiers: DossiersService,
    @Optional() private readonly emails?: EmailsService,
    @Optional() private readonly whatsapp?: WhatsappService,
    @Optional() private readonly quotes?: QuotesService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  private async reservation(id: string): Promise<Row> {
    const row = await this.repo.findRowOrNull("reservations", id);
    if (!row) throw notFound("document_not_found", "Dossier introuvable.");
    return row;
  }

  private traveler(row: Row, travelerId: string) {
    const list = participantsOf(row.data);
    const index = list.findIndex((p, i) => String(p.id ?? i) === travelerId);
    return { list, index };
  }

  /* ── Documents ────────────────────────────────────────────────────── */

  async documents(id: string) {
    const row = await this.reservation(id);
    const pkg = row.data.packageId ? await this.repo.findRowOrNull("products", String(row.data.packageId)) : null;
    return documentList(row.data, { isOmra: isOmraData(parseJSON(pkg?.data.data, {})) });
  }

  /** `{ key, fileId }` : passeport scanné, reçu, billets, visa… (fichier déjà envoyé par POST /v1/storage/files). */
  async attach(id: string, caller: Caller, body: Record<string, unknown>) {
    const key = String(body?.key ?? "");
    const fileId = String(body?.fileId ?? "");
    if (!ATTACH_KEY.test(key)) throw badRequest("Clé de document inconnue (passport:<voyageur>, receipt:<paiement>, tickets, visa:<voyageur>, voucher, insurance, other…).", "document_key_invalid");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(fileId)) throw badRequest("fileId invalide.");
    if (this.storage) await this.storage.stat(fileId).catch(() => { throw notFound("storage_file_not_found", "Fichier introuvable : envoyez-le d'abord (POST /v1/storage/files)."); });
    const row = await this.reservation(id);
    const at = new Date(this.now()).toISOString();
    const patch: Record<string, unknown> = { attachments: [...attachmentsOf(row.data), { key, fileId, at, by: caller.id }].slice(-200) };
    if (key.startsWith("receipt:")) {
      const pid = key.slice(8);
      const list = parseJSON<Record<string, unknown>[]>(row.data.payments, []);
      if (Array.isArray(list) && list.some((p) => String(p.id ?? p.$id) === pid)) {
        const next = list.map((p) => (String(p.id ?? p.$id) === pid ? { ...p, receiptFileId: fileId } : p));
        patch.payments = typeof row.data.payments === "string" ? JSON.stringify(next) : next;
      }
    }
    await this.repo.patch("reservations", id, patch);
    await this.audit.record({ caller, collection: "reservations", documentId: id, action: "document", message: `Document joint (${key}) depuis l'application mobile` });
    this.dossiers.invalidate();
    return this.documents(id);
  }

  /* ── Voyageurs ────────────────────────────────────────────────────── */

  /** Champs du voyageur (passeport compris) ; `travelerId` = nombre de voyageurs → ajout. */
  async updateTraveler(id: string, travelerId: string, caller: Caller, body: Record<string, unknown>) {
    const row = await this.reservation(id);
    if (!["pending", "confirmed", "paid"].includes(String(row.data.status ?? "pending"))) throw conflict("not_modifiable", "Dossier annulé ou terminé : voyageurs non modifiables.");
    const { list, index } = this.traveler(row, travelerId);
    const adding = index < 0 && travelerId === String(list.length);
    if (index < 0 && !adding) throw notFound("traveler_not_found", "Voyageur introuvable.");
    if (adding && Number(row.data.totalPax) > 0 && list.length >= Number(row.data.totalPax)) throw badRequest("Tous les voyageurs du dossier sont déjà saisis (modifier le dossier pour en ajouter).");
    const current = adding ? {} : (list[index] as Record<string, unknown>);
    const next: Record<string, unknown> = { ...current };
    for (const f of TRAVELER_FIELDS) {
      if (body[f] === undefined) continue;
      const v = body[f] === null ? "" : String(body[f]).trim();
      if ((f === "birthDate" || f === "passportExpiry") && v && !ISO.test(v)) throw badRequest(`${f} : date AAAA-MM-JJ attendue.`);
      if (f === "type" && v && v !== "adult" && v !== "child") throw badRequest("type : adult ou child.");
      next[f] = f === "passportNumber" ? v.replace(/\s+/g, "").toUpperCase().slice(0, 20) : f === "phone" ? (toE164(v) ?? v).slice(0, 30) : v.slice(0, 120);
    }
    const updated = adding ? [...list, next] : list.map((p, i) => (i === index ? next : p));
    const agency = await this.agency.get();
    const travel = reservationTravel(row.data, row.created_at);
    assertPassports(updated, row.data.participants, travel?.travelEnd, agency.passportValidityMonths);
    await this.repo.patch("reservations", id, { participants: typeof row.data.participants === "string" ? JSON.stringify(updated) : updated });
    const fields = TRAVELER_FIELDS.filter((f) => body[f] !== undefined && f !== "passportNumber").concat(body.passportNumber !== undefined ? ["passportNumber"] as never[] : []);
    await this.audit.record({
      caller, collection: "reservations", documentId: id, action: "update",
      // Jamais le numéro de passeport dans le journal.
      message: `Voyageur « ${String(next.fullName || `n° ${(adding ? list.length : index) + 1}`)} » ${adding ? "ajouté" : "mis à jour"} (${fields.map((f) => (f === "passportNumber" ? "numéro de passeport" : f)).join(", ")}) depuis l'application mobile`,
    });
    this.dossiers.invalidate();
    return travelerView(next, adding ? list.length : index, travel?.travelStart ?? null, travel?.travelEnd ?? null, agency.passportValidityMonths);
  }

  /** Passeport en clair : gérant et conseillers, chaque affichage est journalisé (qui, quand, quel dossier). */
  async reveal(id: string, travelerId: string, caller: Caller) {
    if (!hasRole(caller, EDITORS)) throw forbidden("Passeport en clair : gérant et conseillers seulement.");
    const row = await this.reservation(id);
    const { list, index } = this.traveler(row, travelerId);
    if (index < 0) throw notFound("traveler_not_found", "Voyageur introuvable.");
    const p = list[index];
    await this.audit.record({
      caller, collection: "reservations", documentId: id, action: "passport_viewed",
      changes: { travelerId, traveler: p.fullName ?? null },
      message: `Passeport de ${p.fullName || `voyageur ${index + 1}`} affiché en clair (dossier ${String(row.data.ref ?? id)})`,
    });
    return { travelerId, fullName: p.fullName ?? null, passportNumber: p.passportNumber ?? null, passportExpiry: p.passportExpiry ?? null };
  }

  /**
   * Lien sécurisé vers l'espace client (le client se connecte à son compte
   * pour compléter passeport et voyageurs) ; `channel` : envoi WhatsApp
   * (modèle « passeports à compléter », selon son accord) ou email.
   */
  async requestLink(id: string, travelerId: string, caller: Caller, body: Record<string, unknown>) {
    if (!hasRole(caller, EDITORS)) throw forbidden("Demande au client : gérant et conseillers.");
    const row = await this.reservation(id);
    const { list, index } = this.traveler(row, travelerId);
    if (index < 0 && travelerId !== String(list.length)) throw notFound("traveler_not_found", "Voyageur introuvable.");
    const url = PdfService.clientSpaceUrl(await this.agency.get());
    const channel = body?.channel === "whatsapp" || body?.channel === "email" ? body.channel : null;
    let sent = false;
    if (channel === "whatsapp") {
      if (!this.whatsapp) throw badRequest("WhatsApp indisponible.");
      const r = await this.whatsapp.enqueueTrigger("passport_missing", toDocument(row), {}, `passport_missing:${id}:manual:${Math.floor(this.now() / 60_000)}`, caller);
      if (!r.queued) throw conflict(r.reason ?? "not_sent", r.reason === "no_utility_opt_in" ? "Le client n'a pas accepté le suivi de dossier sur WhatsApp : envoyez le lien par email ou partagez-le." : "Envoi WhatsApp impossible (modèle « passeports à compléter » désactivé ou contact inconnu).");
      sent = true;
    } else if (channel === "email") {
      const to = String(row.data.userEmail ?? participantsOf(row.data)[0]?.email ?? "").trim();
      if (!to || !this.emails) throw badRequest("Aucune adresse email sur ce dossier.", "no_recipient");
      await this.emails.sendToClient({ to, subject: `Votre dossier ${String(row.data.ref ?? "")} : informations voyageurs à compléter`, kind: "travelers_request", userId: (row.data.userId as string) ?? null, reservationId: id, paragraphs: ["Bonjour,", "Pour finaliser votre voyage, merci de compléter les informations des voyageurs (passeport : numéro et date d'expiration) depuis votre espace client."], link: { url, label: "Compléter mon dossier" } });
      sent = true;
    }
    await this.audit.record({ caller, collection: "reservations", documentId: id, action: channel ? (channel === "email" ? "email" : "whatsapp") : "note", message: `Lien de l'espace client pour compléter les voyageurs ${channel ? `envoyé par ${channel === "email" ? "email" : "WhatsApp"}` : "partagé depuis l'application"}` });
    return { url, channel, sent };
  }

  /** Relance de la validation de la fiche par le client : email (fiche + facture + CGV) ou WhatsApp (fenêtre 24 h). */
  async remindValidation(id: string, caller: Caller, body: Record<string, unknown>) {
    if (!hasRole(caller, EDITORS)) throw forbidden("Relance : gérant et conseillers.");
    const row = await this.reservation(id);
    if (row.data.clientValidatedAt) throw conflict("already_validated", "Le client a déjà validé sa fiche.");
    const channel = body?.channel === "whatsapp" ? "whatsapp" : "email";
    if (channel === "email") {
      if (!this.emails) throw badRequest("Envoi d'emails indisponible.");
      const r = await this.emails.sendReservationDocuments(id, caller);
      this.dossiers.invalidate();
      return { channel, sent: true, to: r.to };
    }
    const phone = toE164(participantsOf(row.data)[0]?.phone);
    if (!phone || !this.quotes) throw badRequest("Aucun numéro WhatsApp sur ce dossier.", "no_recipient");
    const url = PdfService.clientSpaceUrl(await this.agency.get());
    await this.quotes.sendWhatsapp(phone, caller, `Bonjour, votre fiche de réservation ${String(row.data.ref ?? "")} (${String(row.data.packageTitle ?? "")}) vous attend : merci de la vérifier et de la valider depuis votre espace client : ${url}`);
    await this.audit.record({ caller, collection: "reservations", documentId: id, action: "whatsapp", message: "Relance de validation de la fiche envoyée par WhatsApp" });
    return { channel, sent: true, to: phone };
  }
}
