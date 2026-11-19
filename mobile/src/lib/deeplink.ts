import type { DossierFilter, Stage, TodoTarget } from '@/api/types';
import { can, type TabName } from './permissions';
import { isStage } from './stages';

/**
 * Links `fmtagence://<route>` (API contract › Notifications natives): `dossier/<id>`,
 * `prospect/<id>`, `messages/<conversationId>`, `approvals`, `departures/<packageId>`, `today`.
 * The app also opens `departures/<packageId>/<from>`, `departures`, `notifications`, `search`
 * and `pilotage`. A route a role may not open falls back to Aujourd'hui (E-17: a deep link never
 * opens Pilotage for an agent).
 */
export const SCHEME = 'fmtagence';

export type SoonFeature = 'catalogue' | 'cash' | 'profitability';
export type ApprovalTabParam = 'replies' | 'posts' | 'campaigns' | 'requests';
const isApprovalTab = (v: unknown): v is ApprovalTabParam => v === 'replies' || v === 'posts' || v === 'campaigns' || v === 'requests';

export type DossiersParams = { stage?: Stage; filter?: DossierFilter; q?: string };

export type AppRoute =
  | { name: 'Tabs'; params: { screen: TabName; params?: DossiersParams } }
  | { name: 'Dossier'; params: { id: string } }
  | { name: 'Prospect'; params: { id: string } }
  | { name: 'Departure'; params: { packageId: string; from?: string } }
  | { name: 'Departures'; params?: undefined }
  | { name: 'Notifications'; params?: undefined }
  | { name: 'Search'; params?: undefined }
  | { name: 'Conversation'; params: { id: string } }
  | { name: 'Approvals'; params?: { tab?: ApprovalTabParam } }
  | { name: 'Client'; params: { id: string } }
  | { name: 'Analytics'; params?: undefined }
  | { name: 'Omra'; params: { id: string } }
  | { name: 'Trips'; params?: undefined }
  | { name: 'Trip'; params: { packageId: string; from: string } }
  | { name: 'Rooming'; params: { packageId: string; from: string } }
  | { name: 'Catalogue'; params?: undefined }
  | { name: 'Cash'; params?: undefined }
  | { name: 'Profitability'; params?: undefined }
  | { name: 'Team'; params?: undefined }
  | { name: 'Soon'; params: { feature: SoonFeature } };

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const TODAY: AppRoute = { name: 'Tabs', params: { screen: 'Today' } };

/** The path of a link: "fmtagence://dossier/abc?x=1" → ["dossier", "abc"]. */
export function linkSegments(url: string): string[] | null {
  const m = /^([a-z][a-z0-9+.-]*):\/\/\/?(.*)$/i.exec(url.trim());
  if (!m || m[1].toLowerCase() !== SCHEME) return null;
  const path = m[2].split(/[?#]/)[0];
  return path.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
}

/** The screen a link opens for these roles, or null when the link is not one of ours. */
export function parseDeepLink(url: string | null | undefined, roles: readonly string[] | null | undefined): AppRoute | null {
  if (!url) return null;
  const seg = linkSegments(url);
  if (!seg || !seg.length) return seg ? TODAY : null;
  const [head, a, b] = seg;
  switch (head) {
    case 'today':
      return TODAY;
    case 'dossier':
      return a && ID.test(a) ? { name: 'Dossier', params: { id: a } } : null;
    case 'prospect':
      return a && ID.test(a) ? { name: 'Prospect', params: { id: a } } : null;
    case 'dossiers': {
      const params: DossiersParams = {};
      if (isStage(a)) params.stage = a;
      return { name: 'Tabs', params: { screen: 'Dossiers', params } };
    }
    case 'messages':
      if (!can(roles, 'useMessages')) return TODAY;
      return a && ID.test(a) ? { name: 'Conversation', params: { id: a } } : { name: 'Tabs', params: { screen: 'Messages' } };
    case 'approvals': {
      if (!can(roles, 'approveAgentReplies')) return TODAY;
      const tab = isApprovalTab(a) && (a === 'replies' || can(roles, 'approvePosts')) ? a : undefined;
      return { name: 'Approvals', params: tab ? { tab } : {} };
    }
    case 'client':
      return a && ID.test(a) ? { name: 'Client', params: { id: a } } : null;
    case 'analytics':
      return can(roles, 'viewAnalytics') ? { name: 'Analytics' } : TODAY;
    case 'rentabilite':
      // Profitability: manager only (E-17: never reachable by an agent, even by link).
      return can(roles, 'viewProfitability') ? { name: 'Profitability' } : TODAY;
    case 'equipe':
      return can(roles, 'viewTeam') ? { name: 'Team' } : TODAY;
    case 'caisse':
      return { name: 'Cash' };
    case 'catalogue':
      return can(roles, 'manageProspects') ? { name: 'Catalogue' } : TODAY;
    case 'omra':
      return a && ID.test(a) ? { name: 'Omra', params: { id: a } } : null;
    case 'trips':
      if (!a) return { name: 'Trips' };
      return ID.test(a) && b && ISO_DATE.test(b) ? { name: 'Trip', params: { packageId: a, from: b } } : null;
    case 'rooming':
      return a && ID.test(a) && b && ISO_DATE.test(b) ? { name: 'Rooming', params: { packageId: a, from: b } } : null;
    case 'departures':
      if (!a) return { name: 'Departures' };
      if (!ID.test(a)) return null;
      return { name: 'Departure', params: { packageId: a, ...(b && ISO_DATE.test(b) ? { from: b } : {}) } };
    case 'notifications':
      return { name: 'Notifications' };
    case 'search':
      return { name: 'Search' };
    case 'pilotage':
      return can(roles, 'viewPilotage') ? { name: 'Tabs', params: { screen: 'Pilotage' } } : TODAY;
    default:
      return null;
  }
}

/** Where an "À traiter" row leads (target object of /v1/mobile/today). */
export function routeForTarget(target: TodoTarget | null | undefined, roles: readonly string[] | null | undefined): AppRoute | null {
  if (!target) return null;
  const p = target.params ?? {};
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  switch (target.screen) {
    case 'dossiers': {
      const params: DossiersParams = {};
      const stage = str(p.stage);
      // The contract's example uses stage "new": that is the "Nouveaux" filter, not a stage.
      if (stage === 'new') params.filter = 'new';
      else if (isStage(stage)) params.stage = stage;
      const filter = str(p.filter);
      if (filter === 'new' || filter === 'overdue' || filter === 'mine' || filter === 'prereservation') params.filter = filter;
      return { name: 'Tabs', params: { screen: 'Dossiers', params } };
    }
    case 'dossier': {
      const id = str(p.id);
      return id ? { name: 'Dossier', params: { id } } : null;
    }
    case 'departure': {
      const packageId = str(p.packageId);
      if (!packageId) return { name: 'Departures' };
      const from = str(p.from);
      return { name: 'Departure', params: { packageId, ...(from ? { from } : {}) } };
    }
    case 'departures':
      return { name: 'Departures' };
    case 'approvals': {
      if (!can(roles, 'approveAgentReplies')) return null;
      const tab = str(p.tab);
      return { name: 'Approvals', params: isApprovalTab(tab) && (tab === 'replies' || can(roles, 'approvePosts')) ? { tab } : {} };
    }
    case 'messages':
      return can(roles, 'useMessages') ? { name: 'Tabs', params: { screen: 'Messages' } } : null;
    case 'today':
      return TODAY;
    default:
      return null;
  }
}

/**
 * U-NOTIF-01: the screen a notification opens. Its `url` decides; without one (older events),
 * the event type does.
 */
export function routeForNotification(n: { type?: string | null; url?: string | null; data?: Record<string, unknown> | null }, roles: readonly string[] | null | undefined): AppRoute {
  const fromUrl = parseDeepLink(n.url ?? (typeof n.data?.url === 'string' ? n.data.url : null), roles);
  const type = n.type ?? (typeof n.data?.type === 'string' ? n.data.type : '');
  // An incident abroad: the API links the departure without its date (fmtagence://departures/<id>);
  // the groups abroad today are one tap closer to it than the next departure of that trip.
  if (type === 'trip_incident' && (!fromUrl || (fromUrl.name === 'Departure' && !fromUrl.params.from))) return { name: 'Trips' };
  if (fromUrl) return fromUrl;
  switch (type) {
    case 'reservation_new':
    case 'reservation_cancelled':
    case 'reservation_validated':
    case 'payment_recorded':
      return { name: 'Tabs', params: { screen: 'Dossiers', params: {} } };
    case 'installment_overdue':
      return { name: 'Tabs', params: { screen: 'Dossiers', params: { filter: 'overdue' } } };
    case 'lead_new':
      return { name: 'Tabs', params: { screen: 'Dossiers', params: { stage: 'prospect' } } };
    case 'client_message':
    case 'wa_message_new':
    case 'wa_handoff':
    case 'wa_sla_breach':
      return can(roles, 'useMessages') ? { name: 'Tabs', params: { screen: 'Messages' } } : TODAY;
    case 'social_post_pending':
    case 'social_drafts_ready':
      return can(roles, 'approvePosts') ? { name: 'Approvals', params: { tab: 'posts' } } : TODAY;
    case 'approval_requested':
      return can(roles, 'approvePosts') ? { name: 'Approvals', params: { tab: 'requests' } } : TODAY;
    default:
      return { name: 'Notifications' };
  }
}

/** The React Navigation state that opens a route above the tabs (so "back" lands on the tabs). */
export function stateForRoute(route: AppRoute) {
  if (route.name === 'Tabs') return { routes: [{ name: 'Tabs', state: { routes: [{ name: route.params.screen, params: route.params.params }] } }] };
  return { routes: [{ name: 'Tabs' }, { name: route.name, params: route.params }] };
}
