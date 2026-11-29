import { Body, Controller, Get, HttpCode, Logger, Optional, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { AgencyService } from "../agency/agency";
import { escapeHtml } from "../auth/auth.service";
import { verifiedEmail } from "../auth/users";
import { ApiError, badRequest, unauthorized } from "../common/errors";
import { uniqueId } from "../common/ids";
import { DbService } from "../db/db.service";
import { MailerService } from "../mail/mailer.service";
import { PushService } from "../push/push.service";
import { DocumentsService } from "./documents.service";
import { AuditService } from "../audit/audit.service";
import { ChatStore } from "../chat/chat.store";
import { LaunchNoticeService } from "../mail/launch-notice.service";

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const SOURCES = ["newsletter", "contact", "quote"];
/** Champs structurés d'une demande de devis (formulaire « voyage sur mesure »). */
const QUOTE_FIELDS: [string, string][] = [
  ["destination", "Destination"],
  ["period", "Période"],
  ["travelers", "Voyageurs"],
  ["budget", "Budget"],
];

/**
 * Prospects du site (inscription newsletter, demande de contact / de devis) :
 * un document `clients` créé côté serveur — la collection reste fermée aux
 * visiteurs. Un email déjà connu est complété, pas dupliqué. Les demandes de
 * contact et de devis sont aussi envoyées par email à l'agence.
 */
@Controller("v1/leads")
export class LeadsController {
  private readonly logger = new Logger(LeadsController.name);

  constructor(
    private readonly db: DbService,
    private readonly docs: DocumentsService,
    private readonly mailer: MailerService,
    private readonly agency: AgencyService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly chat?: ChatStore,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly launch?: LaunchNoticeService,
  ) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async create(@Body() body: Record<string, unknown>) {
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) throw badRequest("Adresse email invalide.");
    const source = SOURCES.includes(String(body.source)) ? String(body.source) : "newsletter";
    const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
    const details = QUOTE_FIELDS.map(([k, label]) => [label, clip(body[k], 120)]).filter(([, v]) => v);
    const message = [details.map(([l, v]) => `${l} : ${v}`).join(" · "), clip(body.message, 1500)].filter(Boolean).join("\n");
    const note = `[${source} — ${new Date().toISOString().slice(0, 10)}] ${message}`.trim();

    const { rows } = await this.db.query<{ id: string; data: Record<string, unknown> }>(
      "SELECT id, data FROM documents WHERE collection = 'clients' AND lower(data->>'email') = $1 LIMIT 1",
      [email],
    );
    // Demande structurée (fiche prospect de l'app mobile).
    const request = source === "newsletter" ? null : { destination: clip(body.destination, 120), dates: clip(body.period, 120), pax: clip(body.travelers, 20), budget: clip(body.budget, 120), message: clip(body.message, 1500), at: new Date().toISOString() };
    let clientId: string;
    if (rows[0]) {
      clientId = rows[0].id;
      const notes = [String(rows[0].data.notes ?? ""), note].filter(Boolean).join("\n");
      await this.docs.patch("clients", rows[0].id, { notes: notes.slice(-4000), ...(request ? { request, lastRequestAt: request.at } : { newsletter: true }) });
      // Nouvelle demande d'un client connu : de nouveau « nouveau » pour l'équipe (app mobile).
      if (request) await this.db.query("UPDATE documents SET data = data - 'openedAt' - 'openedBy' - 'lost' WHERE collection = 'clients' AND id = $1", [clientId]);
    } else {
      clientId = uniqueId();
      await this.docs.insert("clients", clientId, {
        ...(request ? { request, lastRequestAt: request.at } : {}),
        name: clip(body.name, 120),
        email,
        phone: clip(body.phone, 40),
        notes: note,
        source,
        newsletter: source === "newsletter",
      });
    }
    // Consentements WhatsApp (formulaire de contact), sur le numéro saisi.
    const wa = body.whatsappConsent as Record<string, unknown> | undefined;
    if (this.chat && wa && typeof wa === "object" && (wa.utility === true || wa.marketing === true)) {
      const c = await this.chat
        .recordConsent(body.phone, { utility: wa.utility === true, marketing: wa.marketing === true }, `${source}_form`, { utility: clip(wa.textUtility, 500), marketing: clip(wa.textMarketing, 500) }, { name: clip(body.name, 120), email })
        .catch((e: Error) => {
          this.logger.warn(`consentement WhatsApp non enregistré : ${e.message}`);
          return null;
        });
      if (c) await this.audit?.record({ caller: null, collection: "chat_contacts", documentId: c.id, action: "consent", message: `Consentement WhatsApp (formulaire ${source}) : ${[wa.utility === true && "suivi du dossier", wa.marketing === true && "offres"].filter(Boolean).join(" + ")}` });
    }
    if (source !== "newsletter") {
      await this.notifyAgency(source, { name: clip(body.name, 120), email, phone: clip(body.phone, 40), subject: clip(body.subject, 120) }, details, clip(body.message, 1500));
      // Push à l'équipe : destination et voyageurs seulement (ni nom, ni email, ni message).
      void this.push?.notifyStaff("lead_new", { leadKind: source === "quote" ? "quote" : "contact", destination: clip(body.destination, 60), travelers: clip(body.travelers, 20), clientId });
    }
    // Même réponse que l'email soit nouveau ou connu.
    return { success: true };
  }

  /** Client connecté : est-il inscrit à la newsletter (fiche `clients` de son email) ? */
  @Get("newsletter")
  async newsletterStatus(@Req() req: Request) {
    if (!req.user) throw unauthorized();
    // Email non confirmé : la fiche de cette adresse n'est ni lue ni modifiée.
    const email = verifiedEmail(req.user);
    const row = email ? await this.clientByEmail(email) : null;
    return { subscribed: row?.data.newsletter === true, ...(email ? {} : { emailUnverified: true }) };
  }

  /**
   * Client connecté : inscription / désinscription en un clic, sur l'email du
   * compte (pas de saisie). Désinscription = `newsletter: false` sur sa fiche,
   * la fiche et ses notes restent (historique pour l'agence).
   */
  @Put("newsletter")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async newsletterSet(@Req() req: Request, @Body() body: Record<string, unknown>) {
    if (!req.user) throw unauthorized();
    const subscribed = body.subscribed === true;
    const email = verifiedEmail(req.user);
    if (!email) throw new ApiError(403, "user_email_not_verified", "Confirmez d'abord votre adresse email (lien reçu à l'inscription).");
    if (!EMAIL.test(email)) throw badRequest("Adresse email invalide.");
    const note = `[newsletter — ${new Date().toISOString().slice(0, 10)}] ${subscribed ? "Inscription depuis l'espace client" : "Désinscription depuis l'espace client"}`;
    const row = await this.clientByEmail(email);
    if (row) {
      const notes = [String(row.data.notes ?? ""), note].filter(Boolean).join("\n");
      await this.docs.patch("clients", row.id, { newsletter: subscribed, notes: notes.slice(-4000) });
    } else if (subscribed) {
      await this.docs.insert("clients", uniqueId(), {
        name: String(req.user.name ?? "").slice(0, 120),
        email,
        phone: "",
        notes: note,
        source: "newsletter",
        newsletter: true,
      });
    }
    return { subscribed };
  }

  /**
   * Lien « Ne plus recevoir nos e-mails » des envois aux inscrits : ?e=<email>&t=<jeton HMAC>.
   * Jeton valide → newsletter: false sur les fiches de l'adresse ; petite page de confirmation.
   */
  @Get("unsubscribe")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async unsubscribe(@Query("e") email: unknown, @Query("t") token: unknown, @Res() res: Response) {
    if (!this.launch) throw badRequest("Désinscription indisponible.");
    const { ok, html } = await this.launch.unsubscribe(email, token);
    res.status(ok ? 200 : 400).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }).send(html);
  }

  private async clientByEmail(email: string) {
    const { rows } = await this.db.query<{ id: string; data: Record<string, unknown> }>(
      "SELECT id, data FROM documents WHERE collection = 'clients' AND lower(data->>'email') = $1 LIMIT 1",
      [String(email ?? "").trim().toLowerCase()],
    );
    return rows[0] ?? null;
  }

  /** Email à l'agence — au mieux : un SMTP en panne ne doit pas perdre la demande (déjà enregistrée). */
  private async notifyAgency(source: string, who: Record<string, string>, details: string[][], message: string) {
    if (!this.mailer.configured) return;
    try {
      const agency = await this.agency.get();
      const to = agency.email || this.mailer.senderAddress;
      const rows = [["Nom", who.name], ["Email", who.email], ["Téléphone", who.phone], ["Objet", who.subject], ...details]
        .filter(([, v]) => v)
        .map(([l, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b">${escapeHtml(l)}</td><td style="padding:4px 0"><b>${escapeHtml(v)}</b></td></tr>`)
        .join("");
      const kind = source === "quote" ? "Demande de devis" : "Message de contact";
      await this.mailer.send({
        to,
        replyTo: who.email,
        fromName: agency.tradeName || undefined,
        subject: `${kind} — ${who.name || who.email}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a"><h2 style="font-size:17px">${kind} depuis le site</h2><table>${rows}</table>${message ? `<p style="white-space:pre-wrap;border-left:3px solid #f9871d;padding-left:12px">${escapeHtml(message)}</p>` : ""}<p style="color:#64748b;font-size:12px">Répondez directement à cet email pour écrire au client. La demande est aussi enregistrée dans Clients.</p></div>`,
      });
    } catch (e) {
      this.logger.warn(`Notification de demande ${source} non envoyée : ${(e as Error).message}`);
    }
  }
}
