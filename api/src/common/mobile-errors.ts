import { ArgumentsHost, Catch, HttpException, Logger } from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import type { Request, Response } from "express";
import { ApiError } from "./errors";

/**
 * Erreurs de l'application mobile (contrat docs/mobile/API_CONTRACT.md) :
 *   { statusCode, message, type, code, ...détails }
 *   type = catégorie lue par l'app : session_expired | session_revoked |
 *          unauthorized | forbidden | validation | not_found |
 *          rate_limited | server_error ; pour un 409, la raison précise
 *          (overpay, stale, departure_full…, « conflict » par défaut)
 *   code = raison précise (ex. overpay, passport_expiry, document_not_found)
 * Le site et le dashboard gardent le format existant ({ message, code, type }) :
 * ce filtre ne change que les réponses aux requêtes de l'app (jeton porteur
 * ou X-Fmt-Client: mobile).
 */

export const isMobileRequest = (req: Pick<Request, "headers"> | undefined) => {
  const h = req?.headers ?? {};
  return String(h["x-fmt-client"] ?? "").toLowerCase() === "mobile" || /^Bearer\s/i.test(String(h.authorization ?? ""));
};

export function mobileCategory(status: number, type: string | undefined): string {
  if (status === 401) return type === "session_expired" || type === "session_revoked" ? type : "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return type && /^[a-z_]{2,40}$/.test(type) ? type : "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "validation";
}

/** Corps d'erreur mobile à partir d'une exception HTTP de l'API. */
export function mobileErrorBody(status: number, response: unknown): Record<string, unknown> {
  const r = (typeof response === "object" && response !== null ? response : { message: String(response ?? "") }) as Record<string, unknown>;
  const original = typeof r.type === "string" ? r.type : typeof r.error === "string" ? r.error : undefined;
  const type = mobileCategory(status, original);
  const message = status >= 500 ? "Erreur du serveur, réessayez." : Array.isArray(r.message) ? r.message.join(" ; ") : String(r.message ?? "Erreur.");
  const { message: _m, type: _t, code: _c, statusCode: _s, error: _e, ...extra } = r;
  return { statusCode: status, message, type, code: original ?? type, ...extra };
}

/** 409 avec des détails pour l'app (ex. { code: "overpay", remaining }). */
export class ConflictError extends HttpException {
  constructor(code: string, message: string, extra: Record<string, unknown> = {}) {
    super({ message, code: 409, type: code, ...extra }, 409);
  }
}

export const conflict = (code: string, message: string, extra: Record<string, unknown> = {}) => new ConflictError(code, message, extra);
export const validation = (message: string, code = "validation") => new ApiError(400, code, message);

@Catch()
export class MobileErrorFilter extends BaseExceptionFilter {
  private readonly logger = new Logger("MobileErrorFilter");

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    if (host.getType() !== "http" || !isMobileRequest(req)) return super.catch(exception, host);
    const res = http.getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status >= 500) this.logger.error(`${req.method} ${req.originalUrl} : ${exception.message}`);
      res.status(status).json(mobileErrorBody(status, exception.getResponse()));
      return;
    }
    this.logger.error(`${req.method} ${req.originalUrl} : ${(exception as Error)?.stack ?? String(exception)}`);
    res.status(500).json(mobileErrorBody(500, {}));
  }
}
