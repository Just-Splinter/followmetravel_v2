import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { createTransport, Transporter } from "nodemailer";
import { CONFIG, Config } from "../config";
import { ApiError } from "../common/errors";
import { AgencyService } from "../agency/agency";
import { unifyEmailHtml } from "./email-layout";
import { addressOf, validEmails } from "./templates";

export interface OutgoingMail {
  to: string | string[];
  subject: string;
  html: string;
  /** Nom affiché de l'expéditeur ; l'adresse reste celle de MAIL_FROM. */
  fromName?: string;
  replyTo?: string;
  cc?: string[];
  bcc?: string[];
  attachments?: { filename: string; content: Buffer }[];
  /** En-têtes supplémentaires (List-Unsubscribe des envois aux inscrits). */
  headers?: Record<string, string>;
}

/**
 * `SMTP_URL=log:` : rien ne part, l'email est seulement journalisé (destinataires masqués, sujet,
 * pièces jointes). Pour la recette : les parcours E2E (carnet de voyage, devis par email)
 * passent par tout le chemin d'envoi sans écrire à personne.
 */
export const LOG_ONLY_SMTP = "log:";
export const isLogOnlySmtp = (url: string | undefined) => String(url ?? "").trim().toLowerCase() === LOG_ONLY_SMTP;

/** Envoi SMTP (boîte noreply du cPanel) — remplace Appwrite Messaging. */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transport: Transporter | null;
  private readonly logOnly: boolean;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly agency?: AgencyService,
  ) {
    this.logOnly = isLogOnlySmtp(config.smtp.url);
    this.transport = this.logOnly ? createTransport({ jsonTransport: true }) : config.smtp.url ? createTransport(config.smtp.url) : null;
    if (!this.transport) this.logger.warn("SMTP_URL absent : aucun email ne sera envoyé.");
    else if (this.logOnly) this.logger.warn("SMTP_URL=log: : emails journalisés, aucun envoi.");
    else if (config.smtp.redirectTo) this.logger.warn(`MAIL_REDIRECT_TO actif : tous les emails partent vers ${config.smtp.redirectTo}.`);
  }

  get configured() {
    return this.transport !== null;
  }

  /** Adresse de la boîte d'envoi (MAIL_FROM). */
  get senderAddress() {
    return addressOf(this.config.smtp.from);
  }

  /** Envoie l'email ; `messageId` : identifiant SMTP du message (traçabilité du dossier). */
  async send({ fromName, ...message }: OutgoingMail): Promise<{ messageId: string | null }> {
    if (!this.transport) {
      throw new ApiError(503, "general_smtp_disabled", "Envoi d'emails non configuré sur le serveur (SMTP_URL).");
    }
    // Adresses revalidées ici : une adresse saisie par un client (participant)
    // ne doit jamais atteindre le parseur d'adresses SMTP telle quelle.
    const to = validEmails((Array.isArray(message.to) ? message.to : [message.to]).join(","));
    if (!to.length) throw new ApiError(400, "general_argument_invalid", "Aucune adresse de destination valide.");
    const from = fromName ? { name: fromName, address: this.senderAddress } : this.config.smtp.from;
    // Mise en page commune à tous les emails : logo, texte noir, pied de page.
    message = { ...message, html: await this.layout(message.html) };
    const cc = validEmails((message.cc ?? []).join(","));
    const bcc = validEmails((message.bcc ?? []).join(","));
    // Phase de test : aucun email ne part chez un vrai client ; tout va à
    // MAIL_REDIRECT_TO, avec les destinataires d'origine dans le sujet.
    const redirect = validEmails(this.config.smtp.redirectTo)[0];
    if (redirect) {
      const original = [...to, ...cc.map((c) => `cc:${c}`), ...bcc.map((b) => `cci:${b}`)].join(", ");
      const info = await this.transport.sendMail({ ...message, from, to: [redirect], cc: [], bcc: [], subject: `[TEST → ${original}] ${message.subject}` });
      return { messageId: info?.messageId ?? null };
    }
    if (this.logOnly) {
      const masked = [...to, ...cc, ...bcc].map((a) => a.replace(/^(.).*(@.*)$/, "$1…$2"));
      this.logger.log(`email non envoyé (SMTP_URL=log:) : « ${message.subject} » → ${masked.join(", ")}${message.attachments?.length ? ` · ${message.attachments.length} pièce(s) jointe(s)` : ""}`);
    }
    const info = await this.transport.sendMail({ ...message, from, to, cc, bcc });
    return { messageId: info?.messageId ?? null };
  }

  /** Corps de l'email dans la mise en page commune ; nom, téléphone et email de la Fiche agence au pied. */
  async layout(html: string): Promise<string> {
    let agency: { tradeName?: string; phones?: string[]; email?: string } | null = null;
    try {
      agency = (await this.agency?.get()) ?? null;
    } catch {
      agency = null;
    }
    return unifyEmailHtml(html, {
      siteUrl: this.config.seo?.siteUrl || "https://www.asfari.ma",
      agencyName: agency?.tradeName,
      footer: [agency?.phones?.[0] ?? "", agency?.email ?? ""],
    });
  }
}
