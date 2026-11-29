/**
 * Notifications natives de l'app de l'équipe (« Follow Me Agence ») via l'API Expo Push
 * (APNs / FCM) — fonctions pures, testées dans api/test/mobile-push.test.ts.
 * Documentation : https://docs.expo.dev/push-notifications/sending-notifications/
 */

export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Messages par requête d'envoi (limite Expo). */
export const EXPO_BATCH = 100;
/** Identifiants de tickets par requête de reçus (limite Expo). */
export const EXPO_RECEIPT_BATCH = 1000;
export const DEEP_LINK_SCHEME = "fmtagence://";

/** ExponentPushToken[xxx] ou ExpoPushToken[xxx]. */
export const isExpoToken = (v: unknown): v is string => typeof v === "string" && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/.test(v);

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Lien profond de l'app à partir du lien du dashboard d'une notification
 * (même événement, même dossier) :
 *   /dashboard/reservations?open=ID → dossier/ID
 *   /dashboard/clients?open=ID      → prospect/ID
 *   /dashboard/whatsapp?c=ID        → messages/ID
 *   /dashboard/reseaux, posts, réponses de l'agent → approvals
 *   le reste                         → today
 */
export function deepLinkFor(type: string, webUrl: string | null | undefined): string {
  let u: URL | null = null;
  try {
    u = new URL(String(webUrl ?? ""), "https://dashboard.local");
  } catch {
    u = null;
  }
  const path = u?.pathname ?? "";
  const q = (k: string) => u?.searchParams.get(k) ?? "";
  const id = (v: string) => encodeURIComponent(v);
  if (type === "approval_requested") return `${DEEP_LINK_SCHEME}approvals`;
  if (path.startsWith("/dashboard/reservations") && q("open")) return `${DEEP_LINK_SCHEME}dossier/${id(q("open"))}`;
  if (path.startsWith("/dashboard/clients") && q("open")) return `${DEEP_LINK_SCHEME}prospect/${id(q("open"))}`;
  if (path.startsWith("/dashboard/whatsapp") && q("c")) return `${DEEP_LINK_SCHEME}messages/${id(q("c"))}`;
  if (path.startsWith("/dashboard/reseaux") || type.startsWith("social_")) return `${DEEP_LINK_SCHEME}approvals`;
  // Incident en voyage : le groupe sur place (départ précis), sinon le départ.
  if (path.startsWith("/dashboard/departures") && q("packageId") && q("from") && type === "trip_incident") return `${DEEP_LINK_SCHEME}trips/${id(q("packageId"))}/${id(q("from"))}`;
  if (path.startsWith("/dashboard/departures") && q("packageId")) return `${DEEP_LINK_SCHEME}departures/${id(q("packageId"))}`;
  return `${DEEP_LINK_SCHEME}today`;
}

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data: { type: string; url: string; messageId: string };
  sound: "default";
  priority: "default" | "normal" | "high";
  ttl: number;
  channelId: string;
}

export function expoMessage(token: string, n: { type: string; title: string; body: string; url: string; messageId: string; urgency?: string; ttl?: number }): ExpoMessage {
  return {
    to: token,
    title: n.title,
    body: n.body,
    data: { type: n.type, url: n.url, messageId: n.messageId },
    sound: "default",
    priority: n.urgency === "high" ? "high" : "default",
    ttl: Math.max(0, Math.floor(n.ttl ?? 86_400)),
    channelId: "default",
  };
}

export interface ExpoTicket {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** Ticket d'envoi (réponse immédiate) ou reçu (plus tard) → suite à donner pour le jeton. */
export function classifyExpo(t: ExpoTicket | null | undefined): "ok" | "gone" | "fail" {
  if (t?.status === "ok") return "ok";
  if (t?.details?.error === "DeviceNotRegistered") return "gone";
  return "fail";
}
