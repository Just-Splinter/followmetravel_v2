import { createNavigationContainerRef, type NavigatorScreenParams } from '@react-navigation/native';
import type { ApprovalTabParam, AppRoute, DossiersParams, SoonFeature } from './deeplink';

export type TabsParams = {
  Today: undefined;
  Dossiers: DossiersParams | undefined;
  Messages: undefined;
  Pilotage: undefined;
  MyFigures: undefined;
  DeparturesTab: undefined;
  Cash: undefined;
};

export type RootStack = {
  Tabs: NavigatorScreenParams<TabsParams> | undefined;
  Dossier: { id: string };
  Prospect: { id: string };
  Search: undefined;
  Departures: undefined;
  Departure: { packageId: string; from?: string };
  Notifications: undefined;
  Profile: undefined;
  Soon: { feature: SoonFeature };
  Conversation: { id: string };
  Approvals: { tab?: ApprovalTabParam } | undefined;
  Client: { id: string };
  Analytics: undefined;
  NewProspect: undefined;
  Quote: { prospectId?: string; packageId?: string; clientName?: string; phone?: string | null; email?: string | null };
  Validation: { id: string };
  Change: { id: string };
  Cancel: { id: string };
  Discount: { id: string };
  Traveler: { dossierId: string; travelerId: string | null };
  Omra: { id: string };
  Pilgrims: { programId: string; from: string; title?: string };
  Pilgrim: { programId: string; from: string; dossierId: string; travelerId: string };
  Trips: undefined;
  Trip: { packageId: string; from: string };
  TripReturn: { packageId: string; from: string; title?: string };
  Catalogue: undefined;
  ShareTrip: { id: string; title: string; from: string | null };
  Rooming: { packageId: string; from: string; title?: string };
  Cash: undefined;
  Profitability: undefined;
  Team: undefined;
};

export const navigationRef = createNavigationContainerRef<RootStack>();

/** Opens a route from outside a screen (notification, "À traiter" row, deep link). */
export function openRoute(route: AppRoute, nav: { navigate: (...args: never[]) => void } | null = null) {
  const go = (nav?.navigate ?? (navigationRef.isReady() ? navigationRef.navigate : null)) as ((name: string, params?: object) => void) | null;
  if (!go) return false;
  if (route.name === 'Tabs') go('Tabs', { screen: route.params.screen, params: route.params.params });
  else go(route.name, (route as { params?: object }).params);
  return true;
}
