import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import * as argon2 from "argon2";
import { createHash, randomBytes } from "node:crypto";
import { AgencyService } from "../agency/agency";
import { CONFIG, Config } from "../config";
import { ApiError, badRequest, unauthorized } from "../common/errors";
import { uniqueId } from "../common/ids";
import { DbService } from "../db/db.service";
import { MailerService } from "../mail/mailer.service";
import { recoveryEmail, verificationEmail, type AuthLocale } from "./auth-emails";
import { USER_COLUMNS, UserRow } from "./users";

export const SESSION_COOKIE = "fmt_session";
const RECOVERY_TTL_MS = 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 48 * 60 * 60 * 1000;
/** Sans « Se souvenir de moi » : cookie de session du navigateur, et 24 h au plus côté serveur. */
export const SHORT_SESSION_MS = 24 * 60 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 8;
/** Au-delà, refusé avant tout hachage (argon2 sur un corps énorme). */
export const MAX_PASSWORD_LENGTH = 256;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly db: DbService,
    private readonly mailer: MailerService,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly agency?: AgencyService,
  ) {}

  // ── Sessions ─────────────────────────────────────────────────────

  /** `remember` : session longue (SESSION_DAYS) ; sinon 24 h. */
  async createSession(userId: string, provider: string, meta: { userAgent?: string; ip?: string }, remember = true) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + (remember ? this.config.cookie.sessionDays * 86_400_000 : SHORT_SESSION_MS));
    await this.db.query(
      `INSERT INTO sessions (token_hash, user_id, provider, user_agent, ip, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [sha256(token), userId, provider, meta.userAgent?.slice(0, 500) ?? null, meta.ip ?? null, expiresAt],
    );
    await this.db.query("UPDATE users SET accessed_at = now() WHERE id = $1", [userId]);
    return { token, expiresAt };
  }

  async userForToken(token: string | undefined): Promise<UserRow | null> {
    if (!token) return null;
    const { rows } = await this.db.query<UserRow>(
      `SELECT ${USER_COLUMNS.split(", ").map((c) => `u.${c}`).join(", ")}
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now() AND s.revoked_at IS NULL AND u.status`,
      [sha256(token)],
    );
    return rows[0] ?? null;
  }

  async deleteSession(token: string | undefined) {
    if (token) await this.db.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
  }

  // ── Email / mot de passe ─────────────────────────────────────────

  async verifyPassword(email: string, password: string): Promise<UserRow> {
    if (password.length > MAX_PASSWORD_LENGTH) throw new ApiError(401, "user_invalid_credentials", "Email ou mot de passe incorrect.");
    const user = await this.findByEmail(email);
    // Hash factice si l'utilisateur n'existe pas : même temps de réponse,
    // pas d'énumération des comptes par chronométrage.
    const hash = user?.password_hash ?? (await this.dummyHash());
    const ok = await argon2.verify(hash, password).catch(() => false);
    if (!user || !user.password_hash || !ok || !user.status) {
      throw new ApiError(401, "user_invalid_credentials", "Email ou mot de passe incorrect.");
    }
    return user;
  }

  private dummy?: string;
  private async dummyHash() {
    this.dummy ??= await argon2.hash(randomBytes(16).toString("hex"));
    return this.dummy;
  }

  async findByEmail(email: string): Promise<UserRow | null> {
    const { rows } = await this.db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1)`, [
      email.trim(),
    ]);
    return rows[0] ?? null;
  }

  /**
   * `emailVerified` : adresse jugée sûre (Google, compte créé par l'équipe).
   * Un compte créé depuis le site part non vérifié jusqu'au lien de confirmation.
   */
  async createUser(input: { email: string; password?: string; name?: string; labels?: string[]; googleSub?: string; emailVerified?: boolean }) {
    const passwordHash = input.password ? await argon2.hash(input.password) : null;
    const { rows } = await this.db.query<UserRow>(
      `INSERT INTO users (id, email, name, password_hash, google_sub, labels, email_verification, password_updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $4::text IS NULL THEN NULL ELSE now() END)
       RETURNING ${USER_COLUMNS}`,
      [uniqueId(), input.email.trim(), input.name ?? "", passwordHash, input.googleSub ?? null, input.labels ?? [], input.emailVerified ?? !!input.googleSub],
    );
    return rows[0];
  }

  async setPassword(userId: string, password: string) {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw badRequest(`Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`, "password_invalid");
    }
    await this.db.query(
      "UPDATE users SET password_hash = $2, password_updated_at = now(), updated_at = now() WHERE id = $1",
      [userId, await argon2.hash(password)],
    );
    // Un changement de mot de passe ferme toutes les sessions ouvertes.
    await this.db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
  }

  async updatePrefs(userId: string, prefs: Record<string, unknown>) {
    const { rows } = await this.db.query<UserRow>(
      `UPDATE users SET prefs = $2::jsonb, updated_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [userId, JSON.stringify(prefs)],
    );
    return rows[0];
  }

  // ── Récupération de mot de passe ─────────────────────────────────

  /** Origine du front autorisée ? (redirections, liens dans les emails) */
  isAllowedRedirect(url: string): boolean {
    try {
      return this.config.frontOrigins.includes(new URL(url).origin);
    } catch {
      return false;
    }
  }

  async requestRecovery(email: string, redirectUrl: string, locale: AuthLocale = "fr") {
    if (!this.isAllowedRedirect(redirectUrl)) throw badRequest("URL de redirection non autorisée.", "general_argument_invalid");
    const user = await this.findByEmail(email);
    // Réponse identique que le compte existe ou non (pas d'énumération).
    if (!user || !user.status) return;

    const secret = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + RECOVERY_TTL_MS);
    await this.db.query(
      "INSERT INTO password_recoveries (secret_hash, user_id, expires_at) VALUES ($1, $2, $3)",
      [sha256(secret), user.id, expiresAt],
    );

    // Mêmes paramètres que le lien Appwrite : AuthRecovery.jsx lit userId/secret.
    const link = new URL(redirectUrl);
    link.searchParams.set("userId", user.id);
    link.searchParams.set("secret", secret);
    link.searchParams.set("expire", expiresAt.toISOString());

    // Un échec d'envoi est journalisé, pas renvoyé : une erreur seulement pour
    // les comptes existants révélerait quels emails sont inscrits.
    await this.mailer
      .send({ to: user.email, ...recoveryEmail(locale, user.name, link.toString(), await this.agencyName()) })
      .catch((err: Error) => this.logger.error(`email de récupération non envoyé à ${user.id} : ${err.message}`));
  }

  async confirmRecovery(userId: string, secret: string, password: string) {
    const ok = await this.db.transaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE password_recoveries SET used_at = now()
         WHERE secret_hash = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [sha256(secret), userId],
      );
      return rows.length > 0;
    });
    if (!ok) throw unauthorized("Lien de réinitialisation invalide ou expiré.");
    await this.setPassword(userId, password);
    // Le lien est arrivé dans cette boîte : l'adresse est confirmée du même coup.
    await this.db.query("UPDATE users SET email_verification = true, updated_at = now() WHERE id = $1 AND NOT email_verification", [userId]);
  }

  /** Nom commercial de la Fiche agence pour les emails du compte (repli dans auth-emails). */
  private async agencyName(): Promise<string | null> {
    try {
      return (await this.agency?.get())?.tradeName ?? null;
    } catch {
      return null;
    }
  }

  // ── Confirmation de l'adresse email ──────────────────────────────

  /** Envoie le lien de confirmation (compte non vérifié). Un échec d'envoi est journalisé et renvoyé à false. */
  async requestVerification(user: UserRow, redirectUrl: string, locale: AuthLocale = "fr"): Promise<boolean> {
    if (!this.isAllowedRedirect(redirectUrl)) throw badRequest("URL de redirection non autorisée.", "general_argument_invalid");
    if (user.email_verification) return true;
    const secret = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
    await this.db.query("INSERT INTO email_verifications (secret_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
      sha256(secret),
      user.id,
      expiresAt,
    ]);
    // Mêmes paramètres qu'Appwrite (createVerification) : la page lit userId/secret.
    const link = new URL(redirectUrl);
    link.searchParams.set("userId", user.id);
    link.searchParams.set("secret", secret);
    link.searchParams.set("expire", expiresAt.toISOString());
    try {
      await this.mailer.send({ to: user.email, ...verificationEmail(locale, user.name, link.toString(), await this.agencyName()) });
      return true;
    } catch (err) {
      this.logger.error(`email de confirmation non envoyé à ${user.id} : ${(err as Error).message}`);
      return false;
    }
  }

  /** Lien de confirmation : valable sans être connecté (ouvert sur un autre appareil). */
  async confirmVerification(userId: string, secret: string) {
    const ok = await this.db.transaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE email_verifications SET used_at = now()
         WHERE secret_hash = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [sha256(secret), userId],
      );
      if (!rows.length) return false;
      await client.query("UPDATE users SET email_verification = true, updated_at = now() WHERE id = $1", [userId]);
      return true;
    });
    if (!ok) throw unauthorized("Lien de confirmation invalide ou expiré.");
  }

  // ── Google ───────────────────────────────────────────────────────

  /** Compte lié au `sub` Google, sinon rattaché par email vérifié, sinon créé. */
  async upsertGoogleUser(profile: { sub: string; email: string; name: string }): Promise<UserRow> {
    const bySub = await this.db.query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE google_sub = $1`, [profile.sub]);
    if (bySub.rows[0]) return bySub.rows[0];

    const byEmail = await this.findByEmail(profile.email);
    if (byEmail) {
      // Compte créé sur le site sans confirmer l'email : Google prouve que
      // l'adresse est à cette personne, pas forcément au créateur du compte.
      // Son mot de passe et ses sessions sont donc retirés (prise de compte anticipée).
      const untrusted = !byEmail.email_verification;
      const { rows } = await this.db.query<UserRow>(
        `UPDATE users SET google_sub = $2, email_verification = true,
           name = CASE WHEN name = '' OR $4 THEN $3 ELSE name END,
           password_hash = CASE WHEN $4 THEN NULL ELSE password_hash END,
           password_updated_at = CASE WHEN $4 THEN NULL ELSE password_updated_at END,
           updated_at = now()
         WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [byEmail.id, profile.sub, profile.name, untrusted],
      );
      if (untrusted) {
        await this.db.query("DELETE FROM sessions WHERE user_id = $1", [byEmail.id]);
        this.logger.warn(`compte ${byEmail.id} non vérifié repris par Google : mot de passe et sessions retirés`);
      }
      return rows[0];
    }
    return this.createUser({ email: profile.email, name: profile.name, googleSub: profile.sub });
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
