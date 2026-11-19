import type { DossierFilter, Role, TodoItem } from '@/api/types';

/**
 * What each role sees (spec §2). The app only hides what the API would refuse: a hidden button
 * is never a security. Agency money (turnover, target, trend) is for the manager only; an agent
 * sees their own objective, never the agency's figures.
 */
export type Action =
  | 'viewAgencyMoney'
  | 'collectPayment'
  | 'editDossier'
  | 'closeDepartureSales'
  | 'revokeMemberDevices'
  | 'approveAgentReplies'
  | 'approvePosts'
  | 'viewPilotage'
  | 'viewMyFigures'
  | 'viewProfitability'
  | 'viewPassportClear'
  | 'useMessages'
  | 'viewAgencyTakings'
  | 'giveDiscount'
  | 'cancelDossier'
  | 'manageProspects'
  | 'viewAnalytics'
  | 'viewTeam'
  | 'viewPassportJournal';

const RULES: Record<Action, readonly Role[]> = {
  viewAgencyMoney: ['admin'],
  collectPayment: ['admin', 'agent', 'accounting'],
  editDossier: ['admin', 'agent'],
  closeDepartureSales: ['admin'],
  revokeMemberDevices: ['admin'],
  approveAgentReplies: ['admin', 'agent'],
  approvePosts: ['admin'],
  viewPilotage: ['admin'],
  viewMyFigures: ['agent'],
  viewProfitability: ['admin'],
  viewPassportClear: ['admin', 'agent'],
  useMessages: ['admin', 'agent'],
  // Accounting sees the takings (month, day, trend) but not the target (API matrix).
  viewAgencyTakings: ['admin', 'accounting'],
  // Accounting has a 0 % ceiling: the API answers 403, the app does not offer it.
  giveDiscount: ['admin', 'agent'],
  // An agent's cancellation may become a request for the manager (the server decides).
  cancelDossier: ['admin', 'agent'],
  manageProspects: ['admin', 'agent'],
  viewAnalytics: ['admin'],
  viewTeam: ['admin'],
  viewPassportJournal: ['admin', 'agent', 'accounting'],
};

export const STAFF_ROLES: readonly Role[] = ['admin', 'agent', 'accounting'];

export function staffRoles(roles: readonly string[] | null | undefined): Role[] {
  return (roles ?? []).filter((r): r is Role => (STAFF_ROLES as readonly string[]).includes(r));
}

export const isStaff = (roles: readonly string[] | null | undefined) => staffRoles(roles).length > 0;

export function can(roles: readonly string[] | null | undefined, action: Action): boolean {
  const mine = staffRoles(roles);
  return mine.some((r) => RULES[action].includes(r));
}

/** The role the interface is built for, when someone holds several: admin > accounting > agent. */
export function primaryRole(roles: readonly string[] | null | undefined): Role | null {
  const mine = staffRoles(roles);
  if (mine.includes('admin')) return 'admin';
  if (mine.includes('accounting')) return 'accounting';
  if (mine.includes('agent')) return 'agent';
  return null;
}

export type TabName = 'Today' | 'Dossiers' | 'Messages' | 'Pilotage' | 'MyFigures' | 'DeparturesTab' | 'Cash';

/**
 * The dock: two tabs, the + button, two tabs (mockup). Admin: Pilotage; agent: Mes chiffres
 * (never Rentabilité); accounting: departures and the cash desk (lot 4), no messages.
 */
export function tabsFor(roles: readonly string[] | null | undefined): [TabName, TabName, TabName, TabName] {
  switch (primaryRole(roles)) {
    case 'admin':
      return ['Today', 'Dossiers', 'Messages', 'Pilotage'];
    case 'accounting':
      return ['Today', 'Dossiers', 'DeparturesTab', 'Cash'];
    default:
      return ['Today', 'Dossiers', 'Messages', 'MyFigures'];
  }
}

/** The scope of /v1/mobile/today: agency for the manager and accounting, "me" for an agent (forced by the API). */
export const todayScope = (roles: readonly string[] | null | undefined): 'agency' | 'me' => (can(roles, 'viewAgencyTakings') ? 'agency' : 'me');

/** Agents start on their own dossiers ("à moi" by default, spec §2). */
export const defaultDossierFilter = (roles: readonly string[] | null | undefined): DossierFilter | null => (primaryRole(roles) === 'agent' ? 'mine' : null);

/** "À traiter" rows a role acts on. */
const TODO_KINDS: Record<Role, readonly string[]> = {
  admin: ['prereservations', 'new_reservations', 'overdue_payments', 'agent_replies', 'missing_passports', 'posts_to_approve', 'requests_to_approve'],
  agent: ['prereservations', 'new_reservations', 'overdue_payments', 'agent_replies', 'missing_passports'],
  // Accounting: the receipts to check (the API sends it no review to do).
  accounting: ['overdue_payments', 'prereservations', 'new_reservations'],
};
// A pre-reservation waiting is a client lost: first.
const TODO_ORDER = ['prereservations', 'new_reservations', 'overdue_payments', 'requests_to_approve', 'agent_replies', 'missing_passports', 'posts_to_approve'];

/**
 * U-TODAY-01: what is to be done, in the order of urgency (new first, then money, then
 * validations, then documents), without empty rows, kinds the role cannot act on, or unknown
 * kinds from a newer API. Within a kind, the biggest count first.
 */
export function sortTodo(todo: readonly TodoItem[] | null | undefined, roles: readonly string[] | null | undefined): TodoItem[] {
  const role = primaryRole(roles);
  if (!role || !todo) return [];
  const allowed = TODO_KINDS[role];
  return todo
    .filter((i) => i.count > 0 && allowed.includes(i.kind))
    .map((item, index) => ({ item, index }))
    .sort((a, b) => TODO_ORDER.indexOf(a.item.kind) - TODO_ORDER.indexOf(b.item.kind) || b.item.count - a.item.count || a.index - b.index)
    .map(({ item }) => item);
}

/**
 * U-TODAY-02: the agency's money is dropped before rendering for anyone but the manager, even if
 * an API answer carried it (defence in depth: the API already sends null to agents).
 */
export function visibleKpis<T extends { collectedMonth: number | null; monthTarget: number | null; deltaPrevMonthPct: number | null; collectedToday: number | null }>(kpis: T, roles: readonly string[] | null | undefined): T {
  if (can(roles, 'viewAgencyMoney')) return kpis;
  // Accounting: takings and trend, never the target.
  if (can(roles, 'viewAgencyTakings')) return { ...kpis, monthTarget: null };
  return { ...kpis, collectedMonth: null, monthTarget: null, deltaPrevMonthPct: null, collectedToday: null };
}
