import { createCipheriv, createECDH, createPrivateKey, createPublicKey, hkdfSync, randomBytes, sign, verify } from "node:crypto";

/**
 * Web Push sans dépendance : chiffrement du message (RFC 8291, « aes128gcm »
 * de la RFC 8188) et authentification VAPID (RFC 8292), avec node:crypto.
 *
 * Pourquoi pas le paquet npm `web-push` : il tire 5 dépendances (asn1.js,
 * http_ece, jws, https-proxy-agent, minimist) pour ~120 lignes de
 * cryptographie que Node fait nativement (ECDH P-256, HKDF, AES-GCM, ES256).
 * Vérifié contre le vecteur de test de la RFC 8291 (annexe A) et contre un
 * vrai navigateur (voir api/test/push.test.ts).
 */

export const b64url = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString("base64url");
export const fromB64url = (s: string) => Buffer.from(String(s), "base64url");

export interface VapidKeys {
  /** Clé publique P-256 non compressée (65 octets), base64url : applicationServerKey du navigateur. */
  publicKey: string;
  /** Clé privée (32 octets), base64url. Jamais renvoyée ni journalisée. */
  privateKey: string;
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(padKey(ecdh.getPrivateKey())) };
}

/** Clé privée sur 32 octets (getPrivateKey peut en renvoyer moins si elle commence par 0). */
function padKey(key: Buffer): Buffer {
  return key.length >= 32 ? key : Buffer.concat([Buffer.alloc(32 - key.length), key]);
}

/** Clé publique P-256 non compressée (0x04 || x || y) valide ? */
export function isP256PublicKey(raw: Buffer): boolean {
  if (raw.length !== 65 || raw[0] !== 0x04) return false;
  try {
    createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33)) }, format: "jwk" });
    return true;
  } catch {
    return false;
  }
}

function privateKeyObject(keys: VapidKeys) {
  const pub = fromB64url(keys.publicKey);
  return createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) },
    format: "jwk",
  });
}

/** La clé privée correspond-elle à la clé publique ? (contrôle après déchiffrement) */
export function vapidKeysMatch(keys: VapidKeys): boolean {
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(fromB64url(keys.privateKey));
    return b64url(ecdh.getPublicKey()) === keys.publicKey;
  } catch {
    return false;
  }
}

/** Durée de validité du jeton VAPID (la RFC 8292 plafonne à 24 h). */
export const VAPID_TTL_SECONDS = 12 * 3600;

/**
 * En-tête Authorization VAPID pour un endpoint : JWT ES256 signé, audience
 * = origine du service push, `sub` = contact de l'agence.
 */
export function vapidAuthorization(endpoint: string, subject: string, keys: VapidKeys, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const aud = new URL(endpoint).origin;
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(Buffer.from(JSON.stringify({ aud, exp: nowSeconds + VAPID_TTL_SECONDS, sub: subject })));
  const input = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(input), { key: privateKeyObject(keys), dsaEncoding: "ieee-p1363" });
  return `vapid t=${input}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** Vérifie un en-tête VAPID (tests, diagnostic) : renvoie les claims, ou null. */
export function verifyVapidAuthorization(header: string, publicKey: string): Record<string, unknown> | null {
  const m = /^vapid t=([^,\s]+),\s*k=([A-Za-z0-9_-]+)$/.exec(header);
  if (!m || m[2] !== publicKey) return null;
  const [h, c, s] = m[1].split(".");
  if (!h || !c || !s) return null;
  const pub = fromB64url(publicKey);
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) }, format: "jwk" });
  const ok = verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, fromB64url(s));
  return ok ? (JSON.parse(fromB64url(c).toString("utf8")) as Record<string, unknown>) : null;
}

/** Taille d'enregistrement annoncée (un seul enregistrement par message). */
const RECORD_SIZE = 4096;
/** En-tête aes128gcm : sel (16) + rs (4) + idlen (1) + clé publique (65). */
const HEADER_BYTES = 16 + 4 + 1 + 65;
/** Texte clair maximal : 4096 - en-tête... côté service push, 4096 octets de corps chiffré au plus. */
export const MAX_PLAINTEXT_BYTES = RECORD_SIZE - HEADER_BYTES - 16 - 1;

export interface EncryptOptions {
  /** Tests uniquement (vecteur RFC 8291) : sel et clé éphémère imposés. */
  salt?: Buffer;
  localPrivateKey?: Buffer;
}

/**
 * Chiffre le message pour un abonnement (RFC 8291) : clé éphémère ECDH,
 * secret d'authentification du navigateur, HKDF-SHA256, AES-128-GCM, un seul
 * enregistrement terminé par le délimiteur 0x02. Renvoie le corps complet
 * (en-tête aes128gcm compris), à poster tel quel.
 */
export function encryptPayload(plaintext: Buffer | string, p256dh: string, auth: string, opts: EncryptOptions = {}): Buffer {
  const data = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext, "utf8");
  if (data.length > MAX_PLAINTEXT_BYTES) throw new Error(`message trop long (${data.length} octets, ${MAX_PLAINTEXT_BYTES} au plus)`);
  const uaPublic = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  if (!isP256PublicKey(uaPublic)) throw new Error("clé p256dh invalide");
  if (authSecret.length < 16) throw new Error("secret auth invalide");

  const ecdh = createECDH("prime256v1");
  if (opts.localPrivateKey) ecdh.setPrivateKey(opts.localPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const salt = opts.salt ?? randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12));

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([0x02])])), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, encrypted]);
}
