import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { AuditService } from "../audit/audit.service";
import { ApiError, badRequest, notFound } from "../common/errors";
import { DbService } from "../db/db.service";
import { admin, caller } from "../mobile/access";
import { AuthService } from "./auth.service";
import { MobileSessionsService, SESSION_MESSAGES, parseDevice } from "./mobile-sessions";
import { rolesOf, type UserRow } from "./users";

const PRIVATE = "private, no-store";

const userView = (u: UserRow) => ({ id: u.id, name: u.name || u.email, email: u.email, roles: rolesOf(u.labels) });

/**
 * Authentification de l'application mobile (jeton porteur) et appareils
 * connectés. Le site garde sa session par cookie (AuthController).
 */
@Controller("v1")
export class MobileAuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: MobileSessionsService,
    private readonly audit: AuditService,
    private readonly db: DbService,
  ) {}

  /** `{ email, password, device: { id, name, platform, model, appVersion } }` → jeton opaque. */
  @Post("account/sessions/token")
  @HttpCode(201)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || !password) throw badRequest("Email et mot de passe requis.");
    const device = parseDevice(body?.device);
    if ("error" in device) throw badRequest(device.error, "device_invalid");
    // Mauvais identifiants : même message que le site, sans dire si le compte existe.
    const user = await this.auth.verifyPassword(email, password);
    if (!rolesOf(user.labels).length) throw new ApiError(403, "forbidden", "L'application de l'équipe Asfari Voyage est réservée aux conseillers de l'agence.");
    const { token, expiresAt } = await this.sessions.create(user, device, { ip: req.ip });
    await this.audit.record({
      caller: { id: user.id, name: user.name || user.email, roles: rolesOf(user.labels), isAdmin: user.labels.includes("admin"), isStaff: true },
      collection: "users", documentId: user.id, action: "session",
      message: `Connexion à l'application mobile (${device.name}, ${device.platform}${device.appVersion ? `, version ${device.appVersion}` : ""})`,
    });
    return { token, expiresAt: expiresAt.toISOString(), user: userView(user) };
  }

  /** Nouveau jeton pour cet appareil ; l'ancien reste valable 60 s. */
  @Post("account/sessions/token/refresh")
  @HttpCode(201)
  @Header("Cache-Control", PRIVATE)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(@Req() req: Request) {
    if (!req.mobileSession || !req.user) throw new ApiError(401, "session_revoked", SESSION_MESSAGES.session_revoked);
    const { token, expiresAt } = await this.sessions.refresh(req.mobileSession, { ip: req.ip });
    return { token, expiresAt: expiresAt.toISOString(), user: userView(req.user) };
  }

  /** Mes appareils connectés à l'app (`current` : celui qui fait la requête). */
  @Get("account/devices")
  @Header("Cache-Control", PRIVATE)
  async devices(@Req() req: Request) {
    const c = caller(req);
    return this.sessions.devices(c.id, req.mobileSession);
  }

  /** Déconnecte un de mes appareils (sessions et jeton push). */
  @Delete("account/devices/:id")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async revokeMine(@Req() req: Request, @Param("id") id: string) {
    const c = caller(req);
    const r = await this.sessions.revokeDevice(c.id, id);
    if (!r) throw notFound("device_not_found", "Appareil introuvable.");
    await this.audit.record({ caller: c, collection: "users", documentId: c.id, action: "session", message: `Appareil « ${r.name} » déconnecté de l'application` });
    return { revoked: true };
  }

  /** Admin : appareils d'un membre. */
  @Get("users/:userId/devices")
  @Header("Cache-Control", PRIVATE)
  async memberDevices(@Req() req: Request, @Param("userId") userId: string) {
    admin(req);
    return this.sessions.devices(userId, null);
  }

  /** Admin : déconnexion à distance d'un appareil d'un membre (téléphone perdu, départ). */
  @Delete("users/:userId/devices/:id")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async revokeMember(@Req() req: Request, @Param("userId") userId: string, @Param("id") id: string) {
    const c = admin(req);
    const { rows } = await this.db.query<{ name: string; email: string }>("SELECT name, email FROM users WHERE id = $1", [userId]);
    if (!rows[0]) throw notFound("user_not_found", "Compte introuvable.");
    const r = await this.sessions.revokeDevice(userId, id);
    if (!r) throw notFound("device_not_found", "Appareil introuvable.");
    await this.audit.record({ caller: c, collection: "users", documentId: userId, action: "session", message: `Appareil « ${r.name} » de ${rows[0].name || rows[0].email} déconnecté à distance` });
    return { revoked: true };
  }
}
