import { Injectable, NestMiddleware, Optional } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { AuthService, SESSION_COOKIE } from "./auth.service";
import { MobileSessionsService, SESSION_MESSAGES, bearerToken } from "./mobile-sessions";

/** Connexion de l'app : un ancien jeton éventuellement envoyé avec n'est pas vérifié. */
const BEARER_EXEMPT = ["/v1/account/sessions/token"];

/**
 * Résout l'appelant pour toutes les routes (req.user) :
 *  - application mobile : `Authorization: Bearer <jeton>` — jeton invalide →
 *    401 immédiat `session_expired` / `session_revoked` (l'app se déconnecte
 *    et purge ses données) ;
 *  - site et dashboard : cookie de session (inchangé).
 */
@Injectable()
export class SessionMiddleware implements NestMiddleware {
  constructor(
    private readonly auth: AuthService,
    @Optional() private readonly mobile?: MobileSessionsService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction) {
    try {
      const token = bearerToken(req.get?.("authorization") ?? req.headers?.authorization);
      const path = (req.originalUrl || req.url || "").split("?")[0];
      if (token !== null && this.mobile && !BEARER_EXEMPT.includes(path)) {
        const r = await this.mobile.resolve(token);
        if ("error" in r) {
          res.status(401).json({ statusCode: 401, message: SESSION_MESSAGES[r.error], type: r.error, code: r.error });
          return;
        }
        req.user = r.user;
        req.mobileSession = r.session;
        return next();
      }
      req.user = await this.auth.userForToken(req.cookies?.[SESSION_COOKIE]);
      next();
    } catch (err) {
      next(err);
    }
  }
}

/**
 * Anti-CSRF : toute requête qui modifie quelque chose doit porter l'en-tête
 * X-Fmt-Client. Un formulaire d'un autre site ne peut pas l'ajouter, et un
 * fetch() cross-origin qui l'ajoute déclenche un preflight CORS, refusé hors
 * des origines autorisées. L'app mobile l'envoie aussi (X-Fmt-Client: mobile).
 */
/** Webhooks de serveur à serveur (signature HMAC vérifiée, sans cookie) : pas d'en-tête X-Fmt-Client. */
export const SIGNED_WEBHOOKS = ["/v1/whatsapp/webhook", "/v1/whatsapp/wweb/inbound"];

export function requireClientHeader(req: Request, res: Response, next: NextFunction) {
  const safe = req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS";
  const path = (req.originalUrl || req.url || "").split("?")[0];
  if (safe || req.get("x-fmt-client") || (req.method === "POST" && SIGNED_WEBHOOKS.includes(path))) return next();
  res.status(403).json({ message: "En-tête X-Fmt-Client manquant.", code: 403, type: "general_access_forbidden" });
}
