import { Injectable, Logger, Optional } from "@nestjs/common";
import { Agency, AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import { badRequest, forbidden, notFound, unauthorized } from "../common/errors";
import { DbService } from "../db/db.service";
import { DocumentsService, toDocument } from "../collections/documents.service";
import type { Caller } from "../collections/policies";
import { DocumentType, PdfService } from "../pdf/pdf.service";
import { reservationTravel } from "../finance/schedule";
import { DEFAULT_TEMPLATES, SITE_LAUNCH_TRIGGER, defaultTemplateDocument, defaultTemplateId, rebrandTemplateFields, unwrapLegacyCard } from "./default-templates";
import { MailerService, type OutgoingMail } from "./mailer.service";
import { InboxService } from "./inbox.service";
import { PushService } from "../push/push.service";
import { packagePath } from "../common/slug";
import { escapeHtml } from "../auth/auth.service";
import {
  EMAIL_SETTINGS_KIND,
  EMAIL_TRIGGERS,
  EmailSettings,
  buildReservationParams,
  emailSettingsFromProducts,
  renderTemplate,
  reservationClientEmail,
  splitEmails,
  templateEnvelope,
  triggerConfig,
} from "./templates";

/** Documents joints automatiquement, par étape du dossier. */
const ATTACHMENTS: Record<string, DocumentType[]> = {
  // Fiche de réservation complète + facture (état de paiement) + CGV à part.
  reservation_created_client: ["reservation", "facture", "cgv"],
  // Offre du parcours de réservation : fiche et conditions de vente et d'annulation.
  offer_sent: ["reservation", "cgv"],
  reservation_confirmed: ["reservation", "facture"],
  reservation_paid: ["facture"],
  payment_reminder: ["facture"],
};

/** Documents remis au client par le bouton « Envoyer au client » du dashboard. */
const CLIENT_PACK: DocumentType[] = ["reservation", "facture", "cgv"];

const frDate = (iso?: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

function agencyParams(a: Agency): Record<string, string> {
  const site = a.website ? (a.website.startsWith("http") ? a.website : `https://${a.website}`) : "";
  return {
    company_name: a.tradeName,
    site_url: site,
    agency_name: a.tradeName,
    agency_phone: (a.phones || []).join(" · "),
    agency_whatsapp: a.whatsapp,
    agency_email: a.email,
    agency_rib: a.rib ? `${a.bankName ? `${a.bankName} — ` : ""}${a.rib}` : "",
    // Espace client : valider ou annuler la réservation.
    client_space_url: PdfService.clientSpaceUrl(a),
  };
}

/**
 * Emails de réservation — remplace l'Appwrite Function d'envoi.
 *
 * Les destinataires et les variables sont TOUJOURS calculés ici à partir de
 * la réservation en base, jamais pris du client : un compte connecté ne peut
 * pas se servir de l'API pour envoyer des emails à des adresses arbitraires.
 */
/**
 * Un déclencheur d'email est atteint (même si l'email est désactivé) : les
 * autres canaux (WhatsApp) s'y branchent sans import circulaire.
 */
export type TriggerHook = (triggerKey: string, reservation: Record<string, unknown>, extraParams: Record<string, string>) => Promise<{ queued: boolean } | void>;

/** Trace d'un envoi au client : copie dans sa boîte de réception et entrée au journal, écrites APRÈS la tentative. */
interface DeliveryTrace {
  kind: string;
  reservationId?: string | null;
  userId?: string | null;
  /** Types des PDF joints (re-téléchargeables depuis l'espace client). */
  attachments?: string[];
  /** Email à l'équipe : pas de copie dans la boîte du client. */
  internal?: boolean;
  /** Message du journal (null : pas d'entrée). */
  audit: { caller: Caller | null; collection?: string; documentId: string; message: string } | null;
}

@Injectable()
export class EmailsService {
  private readonly logger = new Logger(EmailsService.name);
  private readonly triggerHooks: { name: string; fn: TriggerHook }[] = [];

  /** Inscrit un canal à prévenir à chaque déclencheur (WhatsApp). */
  onTrigger(name: string, fn: TriggerHook) {
    this.triggerHooks.push({ name, fn });
  }

  /** Prévient les canaux inscrits ; true si l'un d'eux a mis un envoi en file. Jamais bloquant. */
  async fireTriggerHooks(triggerKey: string, reservation: Record<string, unknown>, extraParams: Record<string, string> = {}): Promise<boolean> {
    let queued = false;
    for (const hook of this.triggerHooks) {
      try {
        const r = await hook.fn(triggerKey, reservation, extraParams);
        if (r && r.queued) queued = true;
      } catch (e) {
        this.logger.warn(`canal « ${hook.name} » pour ${triggerKey} en échec : ${(e as Error).message}`);
      }
    }
    return queued;
  }

  constructor(
    private readonly db: DbService,
    private readonly docs: DocumentsService,
    private readonly mailer: MailerService,
    private readonly agency: AgencyService,
    private readonly pdf: PdfService,
    private readonly audit: AuditService,
    private readonly inbox: InboxService,
    @Optional() private readonly push?: PushService,
  ) {}

  /**
   * Envoi tracé : l'email part, puis sa copie (état envoyé / échec, erreur,
   * identifiant du message) est rangée dans la boîte du client et au journal.
   * Un échec est tracé puis relancé à l'appelant.
   */
  private async deliver(mail: OutgoingMail, trace: DeliveryTrace): Promise<{ messageId: string | null }> {
    let messageId: string | null = null;
    let error: Error | null = null;
    // Mise en page commune appliquée avant la copie : la boîte du client montre l'email reçu.
    mail = { ...mail, html: await this.mailer.layout(mail.html) };
    try {
      messageId = (await this.mailer.send(mail))?.messageId ?? null;
    } catch (err) {
      error = err as Error;
    }
    const to = (Array.isArray(mail.to) ? mail.to : [mail.to]).filter(Boolean);
    if (!trace.internal) {
      await this.inbox.record({
        email: to[0] ?? "", userId: trace.userId ?? null, subject: mail.subject, html: mail.html, kind: trace.kind,
        reservationId: trace.reservationId ?? null, attachments: trace.attachments ?? [],
        status: error ? "failed" : "sent", error: error?.message ?? null, messageId,
      });
    }
    if (trace.audit) {
      await this.audit.record({
        caller: trace.audit.caller,
        collection: trace.audit.collection ?? "reservations",
        documentId: trace.audit.documentId,
        action: "email",
        message: `${trace.audit.message}${error ? ` — échec : ${error.message.slice(0, 200)}` : ""}`,
        ...(messageId ? { changes: { messageId } } : {}),
      });
    }
    if (error) throw error;
    return { messageId };
  }

  private async settings(): Promise<EmailSettings | null> {
    const { rows } = await this.db.query<{ data: Record<string, unknown> }>(
      `SELECT data FROM documents WHERE collection = 'products' AND data->>'data' LIKE $1`,
      [`%${EMAIL_SETTINGS_KIND}%`],
    );
    return emailSettingsFromProducts(rows.map((r) => r.data));
  }

  /**
   * Qui peut déclencher quoi :
   *   - équipe (admin, conseiller, comptable) : tout déclencheur, toute réservation ;
   *   - client propriétaire : uniquement "reservation_cancelled" sur sa
   *     réservation déjà annulée (annulation self-service).
   * La création publique (POST /v1/reservations) déclenche elle-même ses emails.
   */
  async trigger(triggerKey: string, reservationId: string, caller: Caller | null) {
    if (!EMAIL_TRIGGERS[triggerKey]) throw badRequest(`Déclencheur inconnu : ${triggerKey}`);
    if (!caller) throw unauthorized();

    const row = await this.docs.findRow("reservations", reservationId).catch(() => null);
    if (!row) throw notFound("document_not_found", "Réservation introuvable.");
    const reservation = toDocument(row);

    if (!caller.isStaff) {
      const isOwner = row.data.userId === caller.id;
      if (!isOwner) throw notFound("document_not_found", "Réservation introuvable.");
      if (triggerKey !== "reservation_cancelled" || row.data.status !== "cancelled") throw forbidden();
    }

    return this.sendForReservation(triggerKey, reservation, {}, caller);
  }

  /** Envoie l'email configuré pour ce déclencheur. `sent: false` si désactivé / sans destinataire. */
  async sendForReservation(
    triggerKey: string,
    reservation: Record<string, unknown>,
    extraParams: Record<string, string> = {},
    caller: Caller | null = null,
  ) {
    // Autres canaux (WhatsApp) : prévenus même si l'email de ce déclencheur est désactivé.
    // Les relances de paiement (payment_reminder) sont prévenues par FinanceService avec leur clé d'échéance.
    if (triggerKey !== "payment_reminder") void this.fireTriggerHooks(triggerKey, reservation, extraParams);
    const settings = await this.settings();
    const cfg = triggerConfig(settings, triggerKey, reservation);
    if (!cfg.enabled || !cfg.templateId) return { sent: false, reason: "trigger_disabled" };

    const agency = await this.agency.get();
    const admin = EMAIL_TRIGGERS[triggerKey].audience === "admin";
    const to = admin ? splitEmails(settings?.adminEmails) : [reservationClientEmail(reservation)].filter(Boolean);
    // Alertes équipe du parcours de réservation : l'adresse de l'agence à défaut de destinataires réglés.
    if (admin && !to.length && DEFAULT_TEMPLATES[triggerKey] && agency.email) to.push(agency.email);
    if (!to.length) return { sent: false, reason: "no_recipient" };

    const template = await this.templateFor(triggerKey, cfg.templateId);
    if (!template) {
      this.logger.error(`template ${cfg.templateId} introuvable pour ${triggerKey}`);
      return { sent: false, reason: "template_not_found" };
    }

    const createdAt = new Date(String(reservation.$createdAt ?? Date.now()));
    const travel = reservationTravel(reservation, createdAt);
    const params = {
      ...buildReservationParams(reservation),
      ...(await this.packageParams(String(reservation.packageId ?? ""))),
      ...agencyParams(agency),
      reservation_travel_start: frDate(travel?.travelStart),
      reservation_travel_end: frDate(travel?.travelEnd),
      ...extraParams,
    };
    const data = template as Record<string, string>;
    const { subject, html } = renderTemplate(data, params);

    // Pièces jointes : un document impossible à produire n'empêche pas l'email de partir.
    const id = String(reservation.$id);
    const attachments = await this.renderPack(id, ATTACHMENTS[triggerKey] ?? []);
    const { messageId } = await this.deliver(
      { to, subject, html, attachments, ...templateEnvelope(data, this.mailer.senderAddress) },
      {
        kind: triggerKey, reservationId: id, userId: (reservation.userId as string) || null, attachments: ATTACHMENTS[triggerKey] ?? [], internal: admin,
        audit: { caller, documentId: id, message: `${triggerKey} → ${to.join(", ")}${attachments.length ? ` (+${attachments.length} PDF)` : ""}` },
      },
    );
    return { sent: true, recipients: to.length, attachments: attachments.length, messageId };
  }

  /** Modèle d'un déclencheur : celui du dashboard, sinon le modèle par défaut du code. */
  private async templateFor(triggerKey: string, templateId: string): Promise<Record<string, unknown> | null> {
    const row = await this.docs.findRow("email_templates", templateId).catch(() => null);
    if (row) return row.data;
    return templateId === defaultTemplateId(triggerKey) ? (DEFAULT_TEMPLATES[triggerKey] as unknown as Record<string, unknown>) ?? null : null;
  }

  /** Modèles par défaut absents de email_templates : créés (modifiables ensuite dans le dashboard), jamais écrasés. */
  async seedDefaultTemplates(senderName: string) {
    for (const trigger of Object.keys(DEFAULT_TEMPLATES)) {
      await this.db.query(
        `INSERT INTO documents (collection, id, data) VALUES ('email_templates', $1, $2::jsonb) ON CONFLICT DO NOTHING`,
        [defaultTemplateId(trigger), JSON.stringify(defaultTemplateDocument(trigger, senderName))],
      );
    }
    await this.upgradeLegacyLayouts();
  }

  /**
   * Modèles enregistrés avec l'ancienne mise en page « carte » : ramenés au
   * contenu seul (texte gardé tel quel, y compris s'il a été modifié). L'ancien
   * HTML reste dans `htmlLegacyCard` pour revenir en arrière.
   */
  async upgradeLegacyLayouts() {
    const { rows } = await this.db.query<{ id: string; data: Record<string, unknown> }>(
      `SELECT id, data FROM documents WHERE collection = 'email_templates' AND data->>'html' LIKE '%overflow:hidden%'`,
    );
    for (const row of rows) {
      const html = String(row.data.html ?? "");
      const next = unwrapLegacyCard(html);
      if (!next) continue;
      await this.db.query(
        `UPDATE documents SET data = data || $2::jsonb, updated_at = now() WHERE collection = 'email_templates' AND id = $1`,
        [row.id, JSON.stringify({ html: next, htmlLegacyCard: html })],
      );
      this.logger.log(`modèle d'e-mail ${row.id} : ancienne mise en page en carte retirée`);
    }
    // Ancien nom (Follow Me Travel, @followmetravel.ma) : remplacé, anciennes valeurs gardées dans brandBackup.
    const branded = await this.db.query<{ id: string; data: Record<string, unknown> }>(
      `SELECT id, data FROM documents WHERE collection = 'email_templates' AND data::text ~* 'follow ?me ?travel|followmetravel'`,
    );
    for (const row of branded.rows) {
      const changed = rebrandTemplateFields(row.data);
      if (!changed) continue;
      const backup = Object.fromEntries(Object.keys(changed).map((k) => [k, row.data[k]]));
      await this.db.query(
        `UPDATE documents SET data = data || $2::jsonb, updated_at = now() WHERE collection = 'email_templates' AND id = $1`,
        [row.id, JSON.stringify({ ...changed, brandBackup: { ...((row.data.brandBackup as object) ?? {}), ...backup } })],
      );
      this.logger.log(`modèle d'e-mail ${row.id} : ancien nom remplacé (${Object.keys(changed).join(", ")})`);
    }
    // Reste éventuel (orthographe inattendue) : à corriger dans l'éditeur.
    const old = await this.db.query<{ id: string; name: string | null }>(
      `SELECT id, data->>'name' AS name FROM documents
        WHERE collection = 'email_templates'
          AND concat_ws(' ', data->>'subject', data->>'preheader', data->>'html', data->>'fromName') ~* 'follow ?me ?travel|followmetravel'`,
    );
    for (const t of old.rows) this.logger.warn(`modèle d'e-mail ${t.id} (« ${t.name ?? ""} ») : mentionne encore Follow Me Travel`);
  }

  private async renderPack(id: string, types: DocumentType[]) {
    const attachments: { filename: string; content: Buffer }[] = [];
    for (const type of types) {
      try {
        const doc = await this.pdf.render(type, id);
        attachments.push({ filename: doc.filename, content: doc.buffer });
      } catch (err) {
        this.logger.warn(`pièce jointe ${type} non générée pour ${id} : ${(err as Error).message}`);
      }
    }
    return attachments;
  }

  /**
   * Envoi au client de son dossier : fiche de réservation, facture (état de
   * paiement) et conditions de vente, avec le lien pour valider ou annuler
   * depuis son espace. Email intégré : ne dépend d'aucun template.
   */
  async sendReservationDocuments(id: string, caller: Caller) {
    const row = await this.docs.findRow("reservations", id);
    const r = { ...row.data, $id: id } as Record<string, any>;
    const to = reservationClientEmail(r);
    if (!to) throw badRequest("Aucune adresse email client sur ce dossier.");
    const agency = await this.agency.get();
    const travel = reservationTravel(r, row.created_at);
    const space = PdfService.clientSpaceUrl(agency);
    const attachments = await this.renderPack(id, CLIENT_PACK);
    const name = escapeHtml(String(r.userName || "").split(" ")[0] || "");
    const line = (k: string, v: string) => `<tr><td style="padding:4px 14px 4px 0;color:#7a6a55">${k}</td><td style="padding:4px 0"><b>${escapeHtml(v)}</b></td></tr>`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f1a14;max-width:560px">
<p>Bonjour ${name},</p>
<p>Vous trouverez ci-joint votre <b>fiche de réservation</b> (détail complet du voyage), votre <b>facture</b> avec l'état de vos paiements et nos <b>conditions de vente et d'annulation</b>.</p>
<table style="border-collapse:collapse;margin:12px 0">${line("Dossier", String(r.ref || ""))}${line("Voyage", String(r.packageTitle || ""))}${line("Dates", `${frDate(travel?.travelStart)} → ${frDate(travel?.travelEnd)}`)}${line("Voyageurs", String(r.totalPax || ""))}</table>
<p><b>Merci de vérifier ces informations puis de valider votre réservation</b> — ou de l'annuler — depuis votre espace client :</p>
<p style="margin:22px 0"><a href="${space}" style="background:#8a6326;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">Valider ou annuler ma réservation</a></p>
<p style="color:#7a6a55;font-size:12px">La validation vaut acceptation de la fiche et des conditions de vente jointes. Une question ? Répondez simplement à cet email ou appelez-nous : ${escapeHtml((agency.phones || []).join(" · "))}.</p>
<p>${escapeHtml(agency.tradeName)}</p></div>`;
    const subject = `Votre réservation ${r.ref || ""} — ${r.packageTitle || ""}`.trim();
    const { messageId } = await this.deliver(
      { to, subject, html, attachments, fromName: agency.tradeName, replyTo: agency.email || undefined },
      { kind: "documents", reservationId: id, userId: r.userId || null, attachments: CLIENT_PACK, audit: { caller, documentId: id, message: `Fiche de réservation, facture et conditions de vente → ${to} (+${attachments.length} PDF)` } },
    );
    await this.docs.patch("reservations", id, { documentsSentAt: new Date().toISOString() });
    // Notification push au client (ses appareils), sans attendre.
    void this.push?.notifyClient(r.userId, "client_documents", { reservationId: id, packageTitle: r.packageTitle, travelStart: travel?.travelStart ?? null });
    return { sent: true, to, attachments: attachments.length, messageId };
  }

  /**
   * Message libre de l'équipe au client d'un dossier : copie dans sa boîte de
   * réception (toujours), email si le SMTP est configuré (au mieux).
   */
  async sendClientMessage(id: string, caller: Caller, subject: string, text: string) {
    const row = await this.docs.findRow("reservations", id);
    const r = row.data as Record<string, any>;
    const to = reservationClientEmail({ ...r, $id: id });
    if (!to && !r.userId) throw badRequest("Aucun client (compte ou email) sur ce dossier.");
    const agency = await this.agency.get();
    const name = escapeHtml(String(r.userName || "").split(" ")[0] || "");
    const paragraphs = text
      .split(/\n{2,}/)
      .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
      .join("");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1f1a14;max-width:560px">
${name ? `<p style="margin:0 0 12px">Bonjour ${name},</p>` : ""}${paragraphs}
<p style="margin:16px 0 0;color:#7a6a55;font-size:12px">Dossier ${escapeHtml(String(r.ref || ""))} — ${escapeHtml(String(r.packageTitle || ""))}</p>
<p style="margin:4px 0 0">${escapeHtml(agency.tradeName)}</p></div>`;
    void this.push?.notifyClient(r.userId, "client_agency_message", { reservationId: id, packageTitle: r.packageTitle });
    let emailed = false;
    if (to && this.mailer.configured) {
      try {
        await this.deliver(
          { to, subject, html, fromName: agency.tradeName, replyTo: agency.email || undefined },
          { kind: "agency_message", reservationId: id, userId: r.userId || null, audit: { caller, documentId: id, message: `Message au client : « ${subject} » → ${to}` } },
        );
        emailed = true;
      } catch (err) {
        this.logger.warn(`message client ${id} : email non envoyé (${(err as Error).message})`);
      }
    } else {
      // Pas d'email possible : le message reste lisible dans l'espace client.
      await this.inbox.record({ email: to || "", userId: r.userId || null, subject, html, kind: "agency_message", reservationId: id, status: "not_sent" });
      await this.audit.record({ caller, collection: "reservations", documentId: id, action: "email", message: `Message au client : « ${subject} » (espace client)` });
    }
    return { sent: true, emailed, to: to || null };
  }

  /**
   * Reçu d'un encaissement par email (application mobile, client sans accord
   * WhatsApp « suivi du dossier ») : PDF « reçu » joint, copie dans l'espace
   * client. Au mieux : un SMTP en panne ne remet pas en cause l'encaissement.
   */
  async sendPaymentReceipt(id: string, paymentId: string, caller: Caller): Promise<{ sent: boolean; reason?: string; to?: string }> {
    const row = await this.docs.findRow("reservations", id);
    const r = { ...row.data, $id: id } as Record<string, any>;
    const to = reservationClientEmail(r);
    if (!to) return { sent: false, reason: "no_recipient" };
    if (!this.mailer.configured) return { sent: false, reason: "smtp_not_configured" };
    const agency = await this.agency.get();
    const doc = await this.pdf.render("recu", id, { paymentId });
    const subject = `Reçu de paiement — dossier ${r.ref || ""}`.trim();
    const name = escapeHtml(String(r.userName || "").split(" ")[0] || "");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f1a14;max-width:560px"><p>Bonjour ${name},</p><p>Nous avons bien reçu votre paiement pour le dossier <b>${escapeHtml(String(r.ref || ""))}</b> (${escapeHtml(String(r.packageTitle || ""))}). Vous trouverez votre reçu ci-joint.</p><p>${escapeHtml(agency.tradeName)}</p></div>`;
    await this.deliver(
      { to, subject, html, attachments: [{ filename: doc.filename, content: doc.buffer }], fromName: agency.tradeName, replyTo: agency.email || undefined },
      { kind: "receipt", reservationId: id, userId: r.userId || null, audit: { caller, documentId: id, message: `Reçu de paiement → ${to}` } },
    );
    return { sent: true, to };
  }

  /** Email simple au client avec pièces jointes (devis, relance de validation, lien passeport — app mobile). */
  async sendToClient(o: { to: string; subject: string; paragraphs: string[]; link?: { url: string; label: string }; attachments?: { filename: string; content: Buffer }[]; userId?: string | null; reservationId?: string | null; kind: string }) {
    if (!this.mailer.configured) throw badRequest("Envoi d'emails non configuré.", "smtp_not_configured");
    const agency = await this.agency.get();
    const body = o.paragraphs.map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).split("\n").join("<br>")}</p>`).join("");
    const button = o.link ? `<p style="margin:22px 0"><a href="${escapeHtml(o.link.url)}" style="background:#8a6326;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${escapeHtml(o.link.label)}</a></p>` : "";
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1f1a14;max-width:560px">${body}${button}<p>${escapeHtml(agency.tradeName)}</p></div>`;
    const { messageId } = await this.deliver(
      { to: o.to, subject: o.subject, html, attachments: o.attachments, fromName: agency.tradeName, replyTo: agency.email || undefined },
      { kind: o.kind, reservationId: o.reservationId ?? null, userId: o.userId ?? null, audit: null },
    );
    return { sent: true, to: o.to, messageId };
  }

  /**
   * E-mail « Le site est en ligne » (déclencheur site_launch, hors dossier) : modèle choisi dans
   * Paramètres → Notifications, sinon le modèle par défaut (modifiable dans Modèles d'e-mails).
   * `extra` : site_url, unsubscribe_url… Sert à l'aperçu de la Console et à l'envoi.
   */
  async renderSiteLaunch(extra: Record<string, string> = {}) {
    const cfg = triggerConfig(await this.settings(), SITE_LAUNCH_TRIGGER);
    // Activé sans template choisi (« Modèle par défaut » dans Notifications) : le modèle par défaut.
    const templateId = cfg.templateId || (cfg.enabled ? defaultTemplateId(SITE_LAUNCH_TRIGGER) : "");
    const template = templateId ? await this.templateFor(SITE_LAUNCH_TRIGGER, templateId) : null;
    const agency = await this.agency.get();
    const data = (template ?? {}) as Record<string, string>;
    const { subject, html } = renderTemplate(data, { ...agencyParams(agency), ...extra });
    const { fromName, replyTo } = templateEnvelope(data, this.mailer.senderAddress);
    return {
      enabled: !!cfg.enabled && !!template,
      templateId,
      templateName: String(data.name ?? ""),
      subject,
      html,
      // Expéditeur : nom choisi dans le modèle, sinon le nom commercial de l'agence.
      fromName: fromName || agency.tradeName || undefined,
      replyTo: replyTo || agency.email || undefined,
    };
  }

  /**
   * Envoi de l'e-mail « Le site est en ligne » à un inscrit, tracé comme les autres (copie dans sa
   * boîte, statut, identifiant du message). Sans Cc/Cci du modèle : un envoi de masse ne copie
   * personne. Le lien de désinscription est ajouté si le modèle modifié l'a retiré.
   */
  async sendSiteLaunch(to: string, extra: Record<string, string> & { unsubscribe_url: string }) {
    const r = await this.renderSiteLaunch(extra);
    if (!r.enabled) throw badRequest("L'e-mail « Le site est en ligne » est désactivé (Paramètres → Notifications).", "launch_notice_disabled");
    const unsubscribe = escapeHtml(extra.unsubscribe_url);
    const html = r.html.includes(unsubscribe)
      ? r.html
      : `${r.html}<p style="font-family:Arial,sans-serif;font-size:12px;color:#8c7d68;text-align:center"><a href="${unsubscribe}" style="color:#8c7d68">Ne plus recevoir nos e-mails</a></p>`;
    const headers = { "List-Unsubscribe": `<${extra.unsubscribe_url}>` };
    return this.deliver(
      { to, subject: r.subject, html, fromName: r.fromName, replyTo: r.replyTo, headers },
      { kind: SITE_LAUNCH_TRIGGER, audit: null },
    );
  }

  /** Alerte à l'agence : le client a validé sa fiche (au mieux, sans bloquer). */
  async notifyClientValidation(id: string) {
    if (!this.mailer.configured) return;
    const row = await this.docs.findRow("reservations", id);
    const r = row.data as Record<string, any>;
    const settings = await this.settings();
    const agency = await this.agency.get();
    const to = splitEmails(settings?.adminEmails);
    if (!to.length && agency.email) to.push(agency.email);
    if (!to.length) return;
    await this.mailer.send({
      to,
      fromName: agency.tradeName,
      subject: `Réservation ${r.ref || ""} validée par le client`,
      html: `<p>Le client <b>${escapeHtml(String(r.userName || r.userEmail || ""))}</b> a validé sa fiche de réservation <b>${escapeHtml(String(r.ref || ""))}</b> (${escapeHtml(String(r.packageTitle || ""))}) et accepté les conditions de vente.</p>`,
    });
  }

  /** Variables package_* du catalogue (emailVariables.js), lues sur le package réservé. */
  private async packageParams(packageId: string): Promise<Record<string, string>> {
    if (!packageId) return {};
    const row = await this.docs.findRow("products", packageId).catch(() => null);
    if (!row) return {};
    let blob: Record<string, any> = {};
    try {
      blob = typeof row.data.data === "string" ? JSON.parse(row.data.data) : ((row.data.data as Record<string, any>) ?? {});
    } catch {
      blob = {};
    }
    const nf = new Intl.NumberFormat("fr-FR");
    return {
      package_destination: `${blob.destination ?? ""}${blob.destinationAccent ?? ""}`.trim() || String(row.data.title ?? ""),
      package_country: String(row.data.country ?? blob.country ?? ""),
      package_duration: String(blob.durationLabel ?? ""),
      package_price: row.data.basePrice ? nf.format(Number(row.data.basePrice)).replace(/ /g, " ") : "",
      package_phone: String(blob.phone1 ?? ""),
      package_website: String(blob.website ?? ""),
    };
  }

  /**
   * Relance d'un client qui a abandonné sa réservation (événement analytics
   * « abandon »), envoyée à la main depuis le dashboard.
   */
  async abandonFollowup(userId: string, packageId: string, caller: Caller) {
    const settings = await this.settings();
    const cfg = triggerConfig(settings, "booking_abandoned");
    if (!cfg.templateId) throw badRequest("Choisissez un template pour « Réservation abandonnée » dans Paramètres → Notifications.");
    const { rows } = await this.db.query<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = $1", [userId]);
    if (!rows[0]) throw notFound("user_not_found", "Compte introuvable.");
    // Accord « offres par email » retiré (fiche client, app mobile) : plus de relance marketing.
    const optOut = await this.db.query("SELECT 1 FROM documents WHERE collection = 'clients' AND lower(data->>'email') = lower($1) AND data ? 'emailOptOutAt' LIMIT 1", [rows[0].email]);
    if (optOut.rowCount) throw badRequest("Le client a retiré son accord pour recevoir des offres par email.", "email_consent_withdrawn");
    const pkg = await this.docs.findRow("products", packageId).catch(() => null);
    const template = await this.docs.findRow("email_templates", cfg.templateId);
    const agency = await this.agency.get();
    const site = agency.website.startsWith("http") ? agency.website : `https://${agency.website}`;
    const { subject, html } = renderTemplate(template.data as Record<string, string>, {
      ...agencyParams(agency),
      client_name: rows[0].name || "",
      client_email: rows[0].email,
      package_title: String(pkg?.data.title ?? ""),
      package_url: `${site.replace(/\/$/, "")}${packagePath(packageId, String(pkg?.data.title ?? ""))}`,
    });
    await this.deliver(
      { to: rows[0].email, subject, html, ...templateEnvelope(template.data, this.mailer.senderAddress) },
      { kind: "booking_abandoned", userId, audit: { caller, collection: "users", documentId: userId, message: `booking_abandoned (${packageId})` } },
    );
    return { sent: true };
  }

  /**
   * Relance d'une pré-réservation commencée mais non envoyée (parcours sans compte) : un unique
   * e-mail avec un lien pour reprendre. Déclencheur `prereservation_abandoned`, actif d'office,
   * modifiable dans le dashboard. `sent: false` si le déclencheur est désactivé ou sans modèle.
   */
  async sendPrereservationAbandoned(o: { to: string; name: string; packageId: string; packageTitle: string; recoverUrl: string }) {
    if (!this.mailer.configured) return { sent: false, reason: "smtp_not_configured" };
    const cfg = triggerConfig(await this.settings(), "prereservation_abandoned");
    if (!cfg.enabled || !cfg.templateId) return { sent: false, reason: "trigger_disabled" };
    const template = await this.templateFor("prereservation_abandoned", cfg.templateId);
    if (!template) return { sent: false, reason: "template_not_found" };
    const agency = await this.agency.get();
    const data = template as Record<string, string>;
    const { subject, html } = renderTemplate(data, {
      ...agencyParams(agency),
      client_name: o.name || "",
      package_title: o.packageTitle,
      recover_url: o.recoverUrl,
    });
    const { messageId } = await this.deliver(
      { to: o.to, subject, html, ...templateEnvelope(data, this.mailer.senderAddress) },
      { kind: "prereservation_abandoned", audit: null },
    );
    return { sent: true, messageId };
  }

  /** Bouton « envoyer un test » de l'éditeur de templates (admin). */
  async test(templateId: string, to: string) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw badRequest("Adresse email invalide.");
    const template = await this.docs.findRow("email_templates", templateId).catch(() => null);
    if (!template) throw notFound("document_not_found", "Template introuvable.");
    const data = template.data as Record<string, unknown>;

    // Variables remplacées par leurs valeurs par défaut (champ `variables` du template,
    // [{ key, default }] — cf. applyVariables dans Emailmanager.jsx).
    let previews: { key?: string; default?: string }[] = [];
    try {
      previews = typeof data.variables === "string" ? JSON.parse(data.variables) : (data.variables as typeof previews) || [];
    } catch {
      previews = [];
    }
    const params = Object.fromEntries(
      (Array.isArray(previews) ? previews : [])
        .filter((v) => v?.key)
        .map((v) => [v.key!, String(v.default ?? "")]),
    );

    const { subject, html } = renderTemplate(data as Record<string, string>, params);
    // Expéditeur et réponse comme en vrai, mais sans Cc/Cci : un test ne
    // doit pas atterrir chez les destinataires en copie du template.
    const { fromName, replyTo } = templateEnvelope(data, this.mailer.senderAddress);
    await this.mailer.send({ to, subject: `[TEST] ${subject}`, html, fromName, replyTo });
    return { sent: true };
  }
}
