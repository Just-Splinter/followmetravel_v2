import { createHmac, timingSafeEqual } from "node:crypto";

// « Prévenir les inscrits » : qui reçoit l'e-mail « Le site est en ligne », et le lien signé de
// désinscription. Fonctions pures (testées sans base) ; l'envoi est dans launch-notice.service.ts.

/** Délai entre deux e-mails (ms) : un envoi de masse étalé ménage la réputation de la boîte SMTP. */
export const LAUNCH_NOTICE_INTERVAL_MS = 3_000;

/** Comptes de test de la recette (api/src/cli/seed-e2e.ts : TEST_EMAIL_DOMAIN, TEST_PREFIX). */
export const TEST_EMAIL_DOMAIN = "test.followmetravel.ma";
export const TEST_PREFIX = "[TEST]";

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** Fiche `clients` réduite aux champs utiles (launch-notice.store.ts). */
export interface LaunchClientRow {
  id: string;
  email: string;
  name: string;
  newsletter: boolean;
  /** Accord « offres par email » retiré (fiche client, app mobile). */
  optOut: boolean;
  notifiedAt: string | null;
  queuedAt: string | null;
  error: string | null;
}

export interface LaunchRecipient {
  /** Fiche qui porte l'envoi (la première inscrite pour cette adresse). */
  id: string;
  email: string;
  name: string;
  queued: boolean;
  error: string | null;
}

export interface LaunchAudience {
  /** Inscrits pas encore prévenus (en file ou non), une entrée par adresse. */
  eligible: LaunchRecipient[];
  /** En file : envoi en cours. */
  pending: LaunchRecipient[];
  /** Dernier envoi en échec, à relancer par un nouvel envoi. */
  failed: LaunchRecipient[];
  /** Adresses déjà prévenues. */
  alreadyNotified: number;
}

export const normalizeEmail = (v: unknown) => String(v ?? "").trim().toLowerCase();

export function isTestAccount(email: string, name = ""): boolean {
  const domain = normalizeEmail(email).split("@")[1] ?? "";
  return domain === TEST_EMAIL_DOMAIN || domain.endsWith(`.${TEST_EMAIL_DOMAIN}`) || String(name).trim().startsWith(TEST_PREFIX);
}

/**
 * Destinataires, dédoublonnés par adresse (minuscules). Une adresse reçoit l'e-mail si une de ses
 * fiches est inscrite (newsletter: true), qu'aucune n'a retiré son accord et qu'aucune n'a déjà été
 * prévenue. Comptes de test exclus, sauf en recette (`includeTests`).
 */
export function launchAudience(rows: LaunchClientRow[], o: { includeTests?: boolean } = {}): LaunchAudience {
  const groups = new Map<string, LaunchClientRow[]>();
  for (const r of rows) {
    const email = normalizeEmail(r.email);
    if (!EMAIL.test(email) || email.length > 200) continue;
    const g = groups.get(email);
    if (g) g.push(r);
    else groups.set(email, [r]);
  }
  const eligible: LaunchRecipient[] = [];
  let alreadyNotified = 0;
  for (const [email, g] of groups) {
    if (!o.includeTests && g.some((r) => isTestAccount(email, r.name))) continue;
    if (g.some((r) => r.notifiedAt)) {
      alreadyNotified += 1;
      continue;
    }
    const first = g.find((r) => r.newsletter === true);
    if (!first || g.some((r) => r.optOut)) continue;
    eligible.push({
      id: first.id,
      email,
      name: g.map((r) => r.name).find(Boolean) ?? "",
      queued: g.some((r) => r.queuedAt),
      error: g.map((r) => r.error).find(Boolean) ?? null,
    });
  }
  return {
    eligible,
    pending: eligible.filter((r) => r.queued),
    failed: eligible.filter((r) => !r.queued && r.error),
    alreadyNotified,
  };
}

/** « sh•••@gmail.com » : assez pour reconnaître une adresse, pas pour la recopier. */
export function maskEmail(email: string): string {
  const [local, domain] = normalizeEmail(email).split("@");
  if (!domain) return "•••";
  return `${local.slice(0, local.length > 3 ? 2 : 1)}•••@${domain}`;
}

/* ── Désinscription : jeton HMAC de l'adresse (rien n'est stocké) ─────────────── */

const TOKEN_LENGTH = 32;

export function unsubscribeToken(email: string, secret: string): string {
  return createHmac("sha256", secret).update(`newsletter-unsubscribe:${normalizeEmail(email)}`).digest("base64url").slice(0, TOKEN_LENGTH);
}

/** Comparaison en temps constant ; adresse ou jeton malformé : refusé. */
export function validUnsubscribeToken(email: unknown, token: unknown, secret: string): boolean {
  if (typeof email !== "string") return false;
  const e = normalizeEmail(email);
  if (!EMAIL.test(e) || e.length > 200 || typeof token !== "string" || token.length !== TOKEN_LENGTH) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(unsubscribeToken(e, secret)));
}

export function unsubscribeUrl(apiPublicUrl: string, email: string, secret: string): string {
  const e = normalizeEmail(email);
  return `${apiPublicUrl.replace(/\/$/, "")}/v1/leads/unsubscribe?e=${encodeURIComponent(e)}&t=${unsubscribeToken(e, secret)}`;
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Petite page de confirmation (GET /v1/leads/unsubscribe). */
export function unsubscribePage(ok: boolean, o: { agencyName: string; siteUrl: string }): string {
  const title = ok ? "Vous êtes désinscrit" : "Lien invalide";
  const text = ok
    ? "Votre adresse ne recevra plus nos e-mails d'information. Vous pouvez vous réinscrire à tout moment depuis notre site."
    : "Ce lien de désinscription n'est pas valide ou est incomplet. Copiez l'adresse complète depuis l'e-mail reçu, ou contactez-nous.";
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} — ${esc(o.agencyName)}</title></head>
<body style="margin:0;background:#faf6f0;font-family:'Segoe UI',Arial,sans-serif;color:#2d261d">
<main style="max-width:480px;margin:12vh auto 0;padding:28px 24px;background:#fff;border:1px solid #e7dfd3;border-radius:12px">
<p style="margin:0;font-size:13px;color:#8c7d68">${esc(o.agencyName)}</p>
<h1 style="margin:6px 0 12px;font-size:21px">${esc(title)}</h1>
<p style="margin:0 0 20px;line-height:1.6">${esc(text)}</p>
${o.siteUrl ? `<a href="${esc(o.siteUrl)}" style="color:#8a6326;font-weight:600">Retour au site</a>` : ""}
</main></body></html>`;
}
