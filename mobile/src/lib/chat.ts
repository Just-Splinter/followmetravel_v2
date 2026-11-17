import type { ConversationSummary, WaTemplate } from '@/api/types';

/**
 * Messages (spec M11). WhatsApp only allows a free message within 24 h of the client's last
 * message (the "customer service window"); outside it, only a template approved by Meta can be
 * sent (U-MSG-01). The site chat has no window. The API keeps the last word (409 wa_window_closed).
 */
const DAY = 24 * 3_600_000;

export type WindowState = { open: boolean; minutesLeft: number | null; closesAt: string | null };

export function windowState(c: { channel: string; windowOpen?: boolean; cswExpiresAt?: string | null; lastInboundAt?: string | null }, now: Date = new Date()): WindowState {
  if (c.channel !== 'whatsapp') return { open: true, minutesLeft: null, closesAt: null };
  const expires = c.cswExpiresAt ? Date.parse(c.cswExpiresAt) : c.lastInboundAt ? Date.parse(c.lastInboundAt) + DAY : NaN;
  if (!Number.isFinite(expires)) return { open: !!c.windowOpen, minutesLeft: null, closesAt: null };
  const left = Math.floor((expires - now.getTime()) / 60_000);
  return { open: left > 0, minutesLeft: left > 0 ? left : 0, closesAt: new Date(expires).toISOString() };
}

/** Templates the person may send: approved by Meta; marketing ones only with the client's consent (U-CONS-01). */
export function allowedTemplates(templates: WaTemplate[], contact: { marketingStatus?: string | null; utilityOptIn?: boolean } | null): WaTemplate[] {
  const marketingOk = contact?.marketingStatus === 'opted_in';
  const utilityOk = contact?.utilityOptIn !== false;
  return templates.filter((t) => t.status === 'APPROVED' && (t.category === 'MARKETING' ? marketingOk : t.category === 'UTILITY' ? utilityOk : false));
}

export type ConversationFilter = 'toAnswer' | 'mine' | 'all';

/** "À répondre": a reply of the assistant waits, a human was asked for, or unread messages. */
export const needsAnswer = (c: ConversationSummary) => c.pendingSuggestions > 0 || c.handoff || c.unread > 0;

export function filterConversations(list: ConversationSummary[], filter: ConversationFilter, userId: string | null): ConversationSummary[] {
  const sorted = [...list].sort((a, b) => String(b.lastMessageAt ?? '').localeCompare(String(a.lastMessageAt ?? '')));
  if (filter === 'toAnswer') return sorted.filter(needsAnswer);
  if (filter === 'mine') return sorted.filter((c) => c.assignedTo === userId);
  return sorted;
}

export type ConversationStatus = 'suggestion' | 'handoff' | 'closedWindow' | 'none';
export function conversationStatus(c: ConversationSummary, now: Date = new Date()): ConversationStatus {
  if (c.pendingSuggestions > 0) return 'suggestion';
  if (c.handoff) return 'handoff';
  if (c.channel === 'whatsapp' && !windowState(c, now).open) return 'closedWindow';
  return 'none';
}
