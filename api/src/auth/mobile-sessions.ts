import { Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { ApiError } from "../common/errors";
import { DbService } from "../db/db.service";
import { USER_COLUMNS, UserRow, rolesOf } from "./users";

/**
 * Sessions de l'application mobile de l'équipe (« Follow Me Agence », nom en cours de changement) : jeton porteur
 * (`Authorization: Bearer …`) sur la même table `sessions` que le site
 * (provider = 'mobile', jeton gardé en SHA-256), avec l'appareil, une
 * expiration glissante de 30 jours, la rotation (ancien jeton valable 60 s)
 * et la révocation par appareil. La session du site (cookie) n'est pas
 * concernée. Détection de réutilisation : un jeton déjà remplacé, présenté
 * après ses 60 s de grâce (jeton volé et rejoué), ferme toute la famille
 * de sessions issue de la même connexion.
 *
 * Les dates sont calculées ici (this.now) et passées en paramètres : la
 * logique se teste avec une base en mémoire (test/mobile-auth.test.ts).
 */

export const MOBILE_PROVIDER = "mobile";
export const MOBILE_SESSION_DAYS = 30;
export const REFRESH_GRACE_MS = 60_000;
/** La dernière utilisation (et l'expiration glissante) n'est réécrite qu'une fois toutes les 5 minutes. */
export const SLIDE_EVERY_MS = 5 * 60_000;
const DAY = 86_400_000;

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export interface DeviceInfo {
  id: string;
  name: string;
  platform: "ios" | "android";
  model: string;
  appVersion: string;
}

/** Session mobile résolue (req.mobileSession). */
export interface MobileSession {
  tokenHash: string;
  userId: string;
  deviceId: string;
  expiresAt: Date;
}

export type SessionError = "session_expired" | "session_revoked";
export type BearerResult = { user: UserRow; session: MobileSession } | { error: SessionError };

export interface DeviceView {
  id: string;
  name: string;
  platform: string | null;
  model: string | null;
  appVersion: string | null;
  lastSeenAt: string | null;
  current: boolean;
}

interface LookupRow extends UserRow {
  token_hash: string;
  family_id: string | null;
  device_id: string | null;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_at: Date | null;
  last_seen_at: Date | null;
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);

/** `device` du corps de POST /v1/account/sessions/token → appareil validé, ou message d'erreur. */
export function parseDevice(raw: unknown): DeviceInfo | { error: string } {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const id = String(d.id ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{8,64}$/.test(id)) return { error: "Appareil invalide : device.id manquant ou mal formé." };
  const platform = d.platform === "ios" || d.platform === "android" ? d.platform : null;
  if (!platform) return { error: "Appareil invalide : device.platform doit valoir « ios » ou « android »." };
  return { id, platform, name: clip(d.name, 80) || (platform === "ios" ? "iPhone" : "Android"), model: clip(d.model, 60), appVersion: clip(d.appVersion, 20) };
}

/** Jeton de l'en-tête `Authorization: Bearer …` (null : pas de jeton porteur). */
export function bearerToken(header: unknown): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(header ?? ""));
  return m ? m[1] : null;
}

export const SESSION_MESSAGES: Record<SessionError, string> = {
  session_expired: "Session expirée : reconnectez-vous.",
  session_revoked: "Session fermée sur cet appareil : reconnectez-vous.",
};

@Injectable()
export class MobileSessionsService {
  now = () => Date.now();

  constructor(private readonly db: DbService) {}

  /** Nouvelle session sur cet appareil : les sessions précédentes du même appareil sont révoquées. */
  async create(user: UserRow, device: DeviceInfo, meta: { ip?: string }) {
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expiresAt = new Date(now + MOBILE_SESSION_DAYS * DAY);
    await this.db.query(
      `/* auth:revoke-device */ UPDATE sessions SET revoked_at = $3
       WHERE user_id = $1 AND device_id = $2 AND provider = 'mobile' AND revoked_at IS NULL RETURNING device_name`,
      [user.id, device.id, new Date(now)],
    );
    const label = `${device.name} (${device.platform}${device.appVersion ? ` · app ${device.appVersion}` : ""})`;
    await this.insert(sha256(token), user.id, { label, ip: meta.ip ?? null, expiresAt, deviceId: device.id, name: device.name, platform: device.platform, model: device.model || null, appVersion: device.appVersion || null, now, family: randomBytes(12).toString("hex") });
    // Ménage : sessions mobiles révoquées ou expirées depuis plus de 90 jours.
    await this.db.query(
      `/* auth:purge */ DELETE FROM sessions WHERE user_id = $1 AND provider = 'mobile' AND (revoked_at < $2 OR expires_at < $2)`,
      [user.id, new Date(now - 90 * DAY)],
    );
    await this.db.query(`/* auth:accessed */ UPDATE users SET accessed_at = now() WHERE id = $1`, [user.id]);
    return { token, expiresAt };
  }

  private async insert(hash: string, userId: string, s: { label: string | null; ip: string | null; expiresAt: Date; deviceId: string; name: string | null; platform: string | null; model: string | null; appVersion: string | null; now: number; family: string }) {
    await this.db.query(
      `/* auth:insert */ INSERT INTO sessions (token_hash, user_id, provider, user_agent, ip, expires_at, device_id, device_name, platform, device_model, app_version, last_seen_at, family_id)
       VALUES ($1, $2, 'mobile', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [hash, userId, s.label?.slice(0, 500) ?? null, s.ip, s.expiresAt, s.deviceId, s.name, s.platform, s.model, s.appVersion, new Date(s.now), s.family],
    );
  }

  /** Jeton remplacé rejoué après sa grâce : toute la famille (même connexion) est révoquée. */
  private async revokeFamily(family: string, userId: string, deviceId: string | null) {
    await this.db.query(`/* auth:revoke-family */ UPDATE sessions SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL`, [family, new Date(this.now())]);
    if (deviceId) await this.db.query(`/* push:device-remove */ DELETE FROM push_devices WHERE user_id = $1 AND device_id = $2`, [userId, deviceId]);
  }

  /**
   * Jeton porteur → compte et session. Jeton inconnu ou révoqué, compte
   * désactivé ou sans rôle de l'équipe : session_revoked ; expiré :
   * session_expired. Expiration glissante (30 jours après la dernière
   * utilisation), sauf pour un jeton déjà remplacé (rotation).
   */
  async resolve(token: string): Promise<BearerResult> {
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) return { error: "session_revoked" };
    const hash = sha256(token);
    const { rows } = await this.db.query<LookupRow>(
      `/* auth:lookup */ SELECT s.token_hash, s.family_id, s.device_id, s.expires_at, s.revoked_at, s.replaced_at, s.last_seen_at, ${USER_COLUMNS.split(", ").map((c) => `u.${c}`).join(", ")}
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.provider = 'mobile'`,
      [hash],
    );
    const row = rows[0];
    const now = this.now();
    if (!row || row.revoked_at || !row.status || !rolesOf(row.labels ?? []).length) return { error: "session_revoked" };
    if (row.replaced_at && new Date(row.expires_at).getTime() <= now) {
      // Réutilisation d'un jeton remplacé : quelqu'un d'autre l'a peut-être (vol) → famille révoquée.
      await this.revokeFamily(row.family_id ?? row.token_hash, row.id, row.device_id);
      return { error: "session_revoked" };
    }
    if (new Date(row.expires_at).getTime() <= now) return { error: "session_expired" };
    let expiresAt = new Date(row.expires_at);
    if (!row.replaced_at && (!row.last_seen_at || now - new Date(row.last_seen_at).getTime() >= SLIDE_EVERY_MS)) {
      expiresAt = new Date(now + MOBILE_SESSION_DAYS * DAY);
      await this.db.query(
        `/* auth:slide */ UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE token_hash = $1 AND replaced_at IS NULL AND revoked_at IS NULL`,
        [hash, new Date(now), expiresAt],
      );
    }
    const { token_hash: _h, family_id: _f, device_id, expires_at: _e, revoked_at: _r, replaced_at: _p, last_seen_at: _l, ...user } = row;
    return { user: user as UserRow, session: { tokenHash: hash, userId: row.id, deviceId: device_id ?? "", expiresAt } };
  }

  /** Rotation : nouveau jeton pour le même appareil ; l'ancien reste valable REFRESH_GRACE_MS puis expire. */
  async refresh(current: MobileSession, meta: { ip?: string }) {
    const { rows } = await this.db.query<{ device_id: string; device_name: string | null; platform: string | null; device_model: string | null; app_version: string | null; user_agent: string | null; revoked_at: Date | null; replaced_at: Date | null; family_id: string | null }>(
      `/* auth:device-of */ SELECT device_id, device_name, platform, device_model, app_version, user_agent, revoked_at, replaced_at, family_id FROM sessions WHERE token_hash = $1`,
      [current.tokenHash],
    );
    const d = rows[0];
    if (!d || d.revoked_at) throw new ApiError(401, "session_revoked", SESSION_MESSAGES.session_revoked);
    if (d.replaced_at && this.now() - new Date(d.replaced_at).getTime() > REFRESH_GRACE_MS) {
      await this.revokeFamily(d.family_id ?? current.tokenHash, current.userId, d.device_id);
      throw new ApiError(401, "session_revoked", SESSION_MESSAGES.session_revoked);
    }
    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expiresAt = new Date(now + MOBILE_SESSION_DAYS * DAY);
    await this.insert(sha256(token), current.userId, { label: d.user_agent, ip: meta.ip ?? null, expiresAt, deviceId: d.device_id, name: d.device_name, platform: d.platform, model: d.device_model, appVersion: d.app_version, now, family: d.family_id ?? current.tokenHash });
    await this.db.query(
      `/* auth:replace */ UPDATE sessions SET replaced_at = coalesce(replaced_at, $2), expires_at = LEAST(expires_at, $3) WHERE token_hash = $1`,
      [current.tokenHash, new Date(now), new Date(now + REFRESH_GRACE_MS)],
    );
    return { token, expiresAt };
  }

  /** Déconnexion : session révoquée (gardée pour répondre session_revoked), jeton push de l'appareil retiré. */
  async revoke(session: MobileSession) {
    await this.db.query(`/* auth:revoke */ UPDATE sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL`, [session.tokenHash, new Date(this.now())]);
    if (session.deviceId) {
      await this.db.query(`/* push:device-remove */ DELETE FROM push_devices WHERE user_id = $1 AND device_id = $2`, [session.userId, session.deviceId]);
    }
  }

  /** Appareils où l'app est connectée (sessions actives), le plus récent d'abord. */
  async devices(userId: string, current?: MobileSession | null): Promise<DeviceView[]> {
    const { rows } = await this.db.query<{ device_id: string; device_name: string | null; platform: string | null; device_model: string | null; app_version: string | null; last_seen_at: Date | null; token_hash: string; expires_at: Date }>(
      `/* auth:devices */ SELECT device_id, device_name, platform, device_model, app_version, last_seen_at, token_hash, expires_at
       FROM sessions WHERE user_id = $1 AND provider = 'mobile' AND revoked_at IS NULL AND device_id IS NOT NULL
       ORDER BY last_seen_at DESC NULLS LAST`,
      [userId],
    );
    const now = this.now();
    const out = new Map<string, DeviceView>();
    for (const r of rows) {
      if (new Date(r.expires_at).getTime() <= now) continue;
      const isCurrent = !!current && current.tokenHash === r.token_hash;
      const seen = out.get(r.device_id);
      if (seen) {
        if (isCurrent) seen.current = true;
        continue;
      }
      out.set(r.device_id, {
        id: r.device_id,
        name: r.device_name || "Appareil",
        platform: r.platform,
        model: r.device_model,
        appVersion: r.app_version,
        lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
        current: isCurrent,
      });
    }
    return [...out.values()];
  }

  /** Révoque les sessions d'un appareil et son jeton push. null : appareil inconnu de ce compte. */
  async revokeDevice(userId: string, deviceId: string): Promise<{ name: string } | null> {
    const { rows } = await this.db.query<{ device_name: string | null }>(
      `/* auth:revoke-device */ UPDATE sessions SET revoked_at = $3
       WHERE user_id = $1 AND device_id = $2 AND provider = 'mobile' AND revoked_at IS NULL RETURNING device_name`,
      [userId, deviceId, new Date(this.now())],
    );
    const removed = await this.db.query(`/* push:device-remove */ DELETE FROM push_devices WHERE user_id = $1 AND device_id = $2`, [userId, deviceId]);
    if (!rows.length && !removed.rowCount) return null;
    return { name: rows[0]?.device_name || "Appareil" };
  }
}
