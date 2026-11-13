import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Chiffrement au repos des clés saisies dans le dashboard (table app_secrets).
 *
 * AES-256-GCM, IV aléatoire de 12 octets par valeur, tag de 16 octets, nom
 * de la clé en données authentifiées (AAD) : une valeur recopiée sous un
 * autre nom, ou altérée d'un seul bit, ne se déchiffre pas.
 * Format stocké : « v1:<iv>:<tag>:<chiffré> » (base64).
 */

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
/** Libellés HKDF propres à cet usage : la clé dérivée ne sert qu'à app_secrets. */
const HKDF_SALT = "followmetravel/app_secrets";
const HKDF_INFO = "app_secrets aes-256-gcm v1";

/**
 * Clé de chiffrement : SECRETS_ENCRYPTION_KEY (32 octets, hex ou base64) si
 * elle est fournie, sinon dérivée de SESSION_SECRET par HKDF-SHA256.
 * Une SECRETS_ENCRYPTION_KEY mal formée fait échouer le démarrage plutôt que
 * de chiffrer silencieusement avec autre chose.
 */
export function deriveEncryptionKey(explicitKey: string, sessionSecret: string): Buffer {
  if (explicitKey) {
    if (/^[0-9a-f]{64}$/i.test(explicitKey)) return Buffer.from(explicitKey, "hex");
    if (/^[A-Za-z0-9+/]{43}=?$/.test(explicitKey)) return Buffer.from(explicitKey, "base64");
    throw new Error("SECRETS_ENCRYPTION_KEY invalide : 32 octets attendus, en hex (openssl rand -hex 32) ou en base64.");
  }
  if (!sessionSecret) throw new Error("SESSION_SECRET requis pour dériver la clé de chiffrement des secrets.");
  return Buffer.from(hkdfSync("sha256", sessionSecret, HKDF_SALT, HKDF_INFO, KEY_BYTES));
}

export function encryptSecret(key: Buffer, name: string, plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(name, "utf8"));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/** Lève une erreur (sans la valeur) si le format, la clé, le nom ou le contenu ne correspondent pas. */
export function decryptSecret(key: Buffer, name: string, payload: string): string {
  const parts = String(payload).split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("format chiffré inconnu");
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const data = Buffer.from(parts[3], "base64");
  // Tag tronqué refusé explicitement (GCM accepterait un tag plus court).
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error("format chiffré invalide");
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(name, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export const SECRET_MIN_LENGTH = 20;
export const SECRET_MAX_LENGTH = 256;

/**
 * Valeur saisie → clé nettoyée, ou message d'erreur (qui ne recopie jamais
 * la valeur). Les blancs autour (copier-coller) sont retirés ; à l'intérieur,
 * seuls les caractères ASCII imprimables sans espace sont acceptés.
 */
export function checkSecretValue(raw: unknown): { value: string } | { error: string } {
  if (typeof raw !== "string") return { error: "Clé manquante." };
  const value = raw.trim();
  if (!value) return { error: "Clé manquante." };
  if (!/^[\x21-\x7E]+$/.test(value)) return { error: "Clé invalide : espaces, retours à la ligne et caractères spéciaux non acceptés." };
  if (value.length < SECRET_MIN_LENGTH || value.length > SECRET_MAX_LENGTH) {
    return { error: `Clé invalide : ${SECRET_MIN_LENGTH} à ${SECRET_MAX_LENGTH} caractères attendus.` };
  }
  return { value };
}
