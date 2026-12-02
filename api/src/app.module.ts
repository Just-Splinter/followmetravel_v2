import { Controller, Get, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { MobileAuthController } from "./auth/mobile-auth.controller";
import { MobileSessionsService } from "./auth/mobile-sessions";
import { MobileErrorFilter } from "./common/mobile-errors";
import { ExpoPushService, ExpoTransport } from "./push/expo.service";
import { ApprovalsService } from "./mobile/approvals.service";
import { ChangesService } from "./mobile/changes.service";
import { ClientsService } from "./mobile/clients.service";
import { DossiersService } from "./mobile/dossiers.service";
import { MobileController, MobileReservationsController, QuotesController, SearchController } from "./mobile/mobile.controller";
import { MobileRepo } from "./mobile/mobile.repo";
import { CatalogueService } from "./mobile/catalogue.service";
import { MobileJobsController, MobileLot3Controller } from "./mobile/lot3.controller";
import { OmraOpsService } from "./mobile/omra.service";
import { OpsRepo } from "./mobile/ops.repo";
import { MobileLot4Controller } from "./mobile/lot4.controller";
import { AccountingService, CashService, ProfitabilityService, TeamService } from "./mobile/lot4.service";
import { TripsService } from "./mobile/trips.service";
import { DeparturesService, KpisService, TodayService } from "./mobile/overview.service";
import { PaymentsService } from "./mobile/payments.service";
import { QuotesService } from "./mobile/quotes.service";
import { TravelersService } from "./mobile/travelers.service";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AgencyService } from "./agency/agency";
import { AiSettingsController } from "./ai/ai-settings.controller";
import { AiSettingsService } from "./ai/ai-settings.service";
import { AiController } from "./ai/ai.controller";
import { AiService } from "./ai/ai.service";
import { AnalyticsController } from "./analytics/analytics.controller";
import { AnalyticsService } from "./analytics/analytics.service";
import { AuditController } from "./audit/audit.controller";
import { AuditService } from "./audit/audit.service";
import { AuthController } from "./auth/auth.controller";
import { UsersController } from "./auth/users.controller";
import { FinanceService } from "./finance/finance.service";
import { OperationsController } from "./finance/operations.controller";
import { PlanningExportService } from "./finance/planning-export";
import { PdfService } from "./pdf/pdf.service";
import { PushCampaignService } from "./push/push.campaigns";
import { PushController } from "./push/push.controller";
import { PushSender, PushTransport } from "./push/push.sender";
import { PushService } from "./push/push.service";
import { AuthService } from "./auth/auth.service";
import { SessionMiddleware } from "./auth/session.middleware";
import { DocumentsController } from "./collections/documents.controller";
import { LeadsController } from "./collections/leads.controller";
import { DocumentsService } from "./collections/documents.service";
import { CatalogCleanupService } from "./collections/catalog-cleanup.service";
import { CONFIG, loadConfig } from "./config";
import { DbService } from "./db/db.service";
import { EmailsController } from "./mail/emails.controller";
import { EmailsService } from "./mail/emails.service";
import { InboxController } from "./mail/inbox.controller";
import { InboxService } from "./mail/inbox.service";
import { MailerService } from "./mail/mailer.service";
import { LaunchNoticeController } from "./mail/launch-notice.controller";
import { LaunchNoticeService } from "./mail/launch-notice.service";
import { LaunchNoticeStore } from "./mail/launch-notice.store";
import { ReservationsController } from "./reservations/reservations.controller";
import { GoogleReviewsService } from "./reviews/google-reviews.service";
import { ReviewsController } from "./reviews/reviews.controller";
import { ReservationsService } from "./reservations/reservations.service";
import { SeoAgentService } from "./seo/seo.agent";
import { SeoController } from "./seo/seo.controller";
import { SeoService } from "./seo/seo.service";
import { IntegrationsController } from "./secrets/integrations.controller";
import { SecretsService } from "./secrets/secrets.service";
import { MetaGraphClient } from "./social/meta.graph";
import { PostizClient } from "./social/postiz.client";
import { SocialAgentService } from "./social/social.agent";
import { SocialAgentController } from "./social/social.agent.controller";
import { SocialController } from "./social/social.controller";
import { SocialPublisher } from "./social/social.publisher";
import { SocialService } from "./social/social.service";
import { TikTokClient } from "./social/tiktok.client";
import { VideoController } from "./social/video/video.controller";
import { VideoRenderer } from "./social/video/video.renderer";
import { VideoService } from "./social/video/video.service";
import { StorageController } from "./storage/storage.controller";
import { PrivateFilesController, PrivateFilesService } from "./storage/private-files";
import { StorageService } from "./storage/storage.service";
import { AgentTools } from "./chat/agent.tools";
import { ChatAgentService } from "./chat/agent.service";
import { ChatController } from "./chat/chat.controller";
import { ChatService } from "./chat/chat.service";
import { ChatStatsService } from "./chat/chat.stats";
import { ChatStore } from "./chat/chat.store";
import { WebchatController } from "./chat/webchat.controller";
import { KapsoClient } from "./whatsapp/kapso.client";
import { WhatsappController } from "./whatsapp/whatsapp.controller";
import { WhatsappSender } from "./whatsapp/whatsapp.sender";
import { WhatsappService } from "./whatsapp/whatsapp.service";
import { ProgrammeFiles } from "./whatsapp/programme-files";
import { WwebAdminController } from "./whatsapp/wweb.controller";
import { WwebTransport } from "./whatsapp/wweb.transport";
import { BookingController } from "./booking/booking.controller";
import { TravellerController } from "./traveller/traveller.controller";
import { TravellerService } from "./traveller/traveller.service";
import { SuppliersController } from "./suppliers/suppliers.controller";
import { SuppliersService } from "./suppliers/suppliers.service";
import { BookingRepo } from "./booking/booking.repo";
import { BookingService } from "./booking/booking.service";

@Controller("health")
class HealthController {
  constructor(private readonly db: DbService) {}

  // Sonde readiness/liveness Kubernetes : l'API sans base ne sert à rien.
  @Get()
  async health() {
    await this.db.query("SELECT 1");
    return { status: "ok" };
  }
}

@Module({
  imports: [
    // Limite globale par IP ; les routes sensibles (login, réservation,
    // récupération) ont leur propre @Throttle plus strict.
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 300 }]),
  ],
  controllers: [
    HealthController,
    AuthController,
    MobileAuthController,
    DocumentsController,
    StorageController,
    PrivateFilesController,
    ReservationsController,
    BookingController,
    EmailsController,
    UsersController,
    AuditController,
    OperationsController,
    LeadsController,
    LaunchNoticeController,
    AnalyticsController,
    InboxController,
    ReviewsController,
    AiController,
    AiSettingsController,
    IntegrationsController,
    SeoController,
    SocialController,
    SocialAgentController,
    VideoController,
    PushController,
    WhatsappController,
    WwebAdminController,
    ChatController,
    WebchatController,
    MobileController,
    MobileReservationsController,
    QuotesController,
    SearchController,
    MobileLot3Controller,
    MobileJobsController,
    MobileLot4Controller,
    TravellerController,
    SuppliersController,
  ],
  providers: [
    { provide: CONFIG, useFactory: loadConfig },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Format d'erreur de l'app mobile (jeton porteur / X-Fmt-Client: mobile) ; le site garde le sien.
    { provide: APP_FILTER, useClass: MobileErrorFilter },
    MobileSessionsService,
    ExpoTransport,
    ExpoPushService,
    MobileRepo,
    OpsRepo,
    OmraOpsService,
    TripsService,
    CatalogueService,
    CashService,
    AccountingService,
    ProfitabilityService,
    TeamService,
    DossiersService,
    TodayService,
    DeparturesService,
    KpisService,
    PaymentsService,
    ChangesService,
    QuotesService,
    ApprovalsService,
    TravelersService,
    ClientsService,
    DbService,
    MailerService,
    AuthService,
    DocumentsService,
    CatalogCleanupService,
    StorageService,
    PrivateFilesService,
    EmailsService,
    LaunchNoticeStore,
    LaunchNoticeService,
    InboxService,
    ReservationsService,
    BookingRepo,
    BookingService,
    TravellerService,
    SuppliersService,
    AuditService,
    AgencyService,
    PdfService,
    FinanceService,
    PlanningExportService,
    AnalyticsService,
    SecretsService,
    GoogleReviewsService,
    AiSettingsService,
    AiService,
    SeoService,
    SeoAgentService,
    MetaGraphClient,
    TikTokClient,
    PostizClient,
    SocialService,
    SocialPublisher,
    VideoRenderer,
    VideoService,
    SocialAgentService,
    PushTransport,
    PushSender,
    PushService,
    PushCampaignService,
    ChatStore,
    KapsoClient,
    WwebTransport,
    WhatsappSender,
    AgentTools,
    ChatAgentService,
    ChatService,
    ChatStatsService,
    WhatsappService,
    ProgrammeFiles,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SessionMiddleware).forRoutes("*path");
  }
}
