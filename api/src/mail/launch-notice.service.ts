import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { AgencyService } from "../agency/agency";
import { AuditService } from "../audit/audit.service";
import type { Caller } from "../collections/policies";
import { ApiError, badRequest } from "../common/errors";
import { CONFIG, Config } from "../config";
import { SITE_LAUNCH_TRIGGER, defaultTemplateId } from "./default-templates";
import { EmailsService } from "./emails.service";
import { LAUNCH_NOTICE_INTERVAL_MS, launchAudience, maskEmail, normalizeEmail, unsubscribePage, unsubscribeUrl, validUnsubscribeToken } from "./launch-notice.core";
import { LaunchNoticeStore } from "./launch-notice.store";
import { MailerService, isLogOnlySmtp } from "./mailer.service";

const LOCK = "launch-notice:send";

/**
 * Recette : les comptes de test (« [TEST] », @test.followmetravel.ma) sont prévenus aussi.
 * La recette se reconnaît à E2E_SEED=1 (données E2E autorisées, infra/k8s/recette/api.yaml)
 * ou à SMTP_URL=log: (aucun e-mail ne part réellement).
 */
export const launchIncludesTestAccounts = (config: Config, env: NodeJS.ProcessEnv = process.env) =>
  env.E2E_SEED === "1" || isLogOnlySmtp(config.smtp.url);

/** Reprise automatique au démarrage, sauf pendant les tests. */
const resumeEnabled = (env: NodeJS.ProcessEnv = process.env) => !env.VITEST && env.NODE_ENV !== "test" && env.LAUNCH_NOTICE_RESUME !== "off";

/**
 * « Prévenir les inscrits » (Console › Agence › Lancement) : e-mail « Le site est en ligne » aux
 * visiteurs inscrits sur la page « Bientôt en ligne ». Envoi en tâche de fond, un e-mail toutes
 * les LAUNCH_NOTICE_INTERVAL_MS ; l'état vit sur les fiches clients (launch-notice.store.ts),
 * l'envoi reprend donc après un redémarrage sans rien envoyer deux fois.
 */
@Injectable()
export class LaunchNoticeService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(LaunchNoticeService.name);
  private draining: Promise<void> | null = null;
  private starting = false;
  private stopped = false;
  private startedBy: Caller | null = null;
  intervalMs = LAUNCH_NOTICE_INTERVAL_MS;
  includeTests: boolean;
  now = () => new Date();

  constructor(
    private readonly store: LaunchNoticeStore,
    private readonly emails: EmailsService,
    private readonly mailer: MailerService,
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: Config,
  ) {
    this.includeTests = launchIncludesTestAccounts(config);
  }

  onApplicationBootstrap() {
    if (resumeEnabled()) void this.drain();
  }

  beforeApplicationShutdown() {
    this.stopped = true;
  }

  private async siteUrl() {
    const website = String((await this.agency.get()).website ?? "").trim();
    const site = website ? (website.startsWith("http") ? website : `https://${website}`) : this.config.seo.siteUrl;
    return site.replace(/\/$/, "");
  }

  private unsubscribeLink(email: string) {
    return unsubscribeUrl(this.config.apiPublicUrl, email, this.config.dossierLinkSecret);
  }

  private async audience() {
    return launchAudience(await this.store.clients(), { includeTests: this.includeTests });
  }

  /** Aperçu de la Console : combien, qui (masqué), quel e-mail, où en est l'envoi. */
  async preview() {
    const a = await this.audience();
    const agency = await this.agency.get();
    const site = await this.siteUrl();
    const tpl = await this.emails.renderSiteLaunch({ site_url: site, unsubscribe_url: this.unsubscribeLink("exemple@exemple.ma") });
    const running = !!this.draining || a.pending.length > 0;
    return {
      recipients: a.eligible.length,
      alreadyNotified: a.alreadyNotified,
      pending: a.pending.length,
      errors: a.failed.length,
      running,
      sample: a.eligible.slice(0, 5).map((r) => maskEmail(r.email)),
      errorSample: a.failed.slice(0, 5).map((r) => ({ email: maskEmail(r.email), message: r.error })),
      comingSoon: (agency as unknown as { comingSoon?: unknown }).comingSoon === true,
      smtpConfigured: this.mailer.configured,
      includesTestAccounts: this.includeTests,
      intervalSeconds: Math.round(this.intervalMs / 1000),
      siteUrl: site,
      subject: tpl.subject,
      template: {
        trigger: SITE_LAUNCH_TRIGGER,
        templateId: tpl.templateId,
        name: tpl.templateName,
        enabled: tpl.enabled,
        isDefault: tpl.templateId === defaultTemplateId(SITE_LAUNCH_TRIGGER),
        fromName: tpl.fromName ?? "",
        editPath: `/console/emails?trigger=${SITE_LAUNCH_TRIGGER}`,
      },
    };
  }

  /** Lance l'envoi à tous les inscrits pas encore prévenus. 409 si un envoi est en cours. */
  async send(caller: Caller, confirm: boolean) {
    if (!confirm) throw badRequest("Confirmation requise (confirm: true).");
    if (!this.mailer.configured) throw badRequest("Envoi d'emails non configuré.", "smtp_not_configured");
    if (this.starting || this.draining) throw new ApiError(409, "launch_notice_running", "Un envoi aux inscrits est déjà en cours.");
    this.starting = true;
    try {
      const a = await this.audience();
      if (a.pending.length) throw new ApiError(409, "launch_notice_running", "Un envoi aux inscrits est déjà en cours.");
      const tpl = await this.emails.renderSiteLaunch({ site_url: await this.siteUrl(), unsubscribe_url: "" });
      if (!tpl.enabled) throw new ApiError(409, "launch_notice_disabled", "L'e-mail « Le site est en ligne » est désactivé (Paramètres → Notifications).");
      const ids = a.eligible.map((r) => r.id);
      if (!ids.length) return { queued: 0 };
      await this.store.markQueued(ids, this.now().toISOString());
      this.startedBy = caller;
      await this.audit.record({
        caller, collection: "clients", documentId: "launch-notice", action: "launch_notice",
        message: `Prévenir les inscrits : envoi lancé vers ${ids.length} adresse(s)${a.failed.length ? ` dont ${a.failed.length} relance(s) après échec` : ""}`,
        changes: { queued: ids.length, retried: a.failed.length },
      });
      void this.drain();
      return { queued: ids.length };
    } finally {
      this.starting = false;
    }
  }

  /** Envoie la file (une adresse à la fois, espacées) ; une seule boucle à la fois. */
  drain(): Promise<void> {
    if (!this.draining) {
      this.draining = this.store
        .tryLock(LOCK, () => this.loop())
        .catch((e: Error) => this.logger.warn(`envoi aux inscrits interrompu : ${e.message}`))
        .then(() => undefined)
        .finally(() => {
          this.draining = null;
        });
    }
    return this.draining;
  }

  private async loop() {
    let sent = 0;
    let failed = 0;
    const site = await this.siteUrl();
    try {
      for (let first = true; !this.stopped; first = false) {
        if (!first) await this.wait(this.intervalMs);
        if (this.stopped) break;
        // Relu à chaque tour : une désinscription pendant l'envoi est respectée.
        const next = (await this.audience()).pending[0];
        if (!next) break;
        try {
          await this.emails.sendSiteLaunch(next.email, { site_url: site, unsubscribe_url: this.unsubscribeLink(next.email), client_name: next.name, client_email: next.email });
          await this.store.markSent(next.email, this.now().toISOString());
          sent += 1;
        } catch (e) {
          failed += 1;
          const message = (e as Error).message || "échec d'envoi";
          this.logger.warn(`e-mail de lancement non envoyé à ${maskEmail(next.email)} : ${message}`);
          await this.store.markFailed(next.email, this.now().toISOString(), message);
        }
      }
    } finally {
      if (sent || failed) {
        await this.audit.record({
          caller: this.startedBy, collection: "clients", documentId: "launch-notice", action: "launch_notice",
          message: `Prévenir les inscrits : ${sent} e-mail(s) envoyé(s), ${failed} échec(s)${this.stopped ? " (interrompu, reprise au redémarrage)" : ""}`,
          changes: { sent, failed },
        });
      }
    }
  }

  private wait(ms: number) {
    return new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      t.unref?.();
    });
  }

  /** Lien « Ne plus recevoir nos e-mails » : jeton HMAC de l'adresse, vérifié en temps constant. */
  async unsubscribe(email: unknown, token: unknown): Promise<{ ok: boolean; html: string }> {
    const agency = await this.agency.get();
    const page = { agencyName: agency.tradeName, siteUrl: await this.siteUrl() };
    if (!validUnsubscribeToken(email, token, this.config.dossierLinkSecret)) return { ok: false, html: unsubscribePage(false, page) };
    const e = normalizeEmail(email);
    const at = this.now().toISOString();
    const n = await this.store.unsubscribe(e, at, `[newsletter — ${at.slice(0, 10)}] Désinscription par le lien de l'e-mail`);
    if (n) await this.audit.record({ caller: null, collection: "clients", documentId: "launch-notice", action: "unsubscribe", message: `Désinscription de la newsletter (${maskEmail(e)}) par le lien de l'e-mail` });
    return { ok: true, html: unsubscribePage(true, page) };
  }
}
