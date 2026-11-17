import { createNavigationContainerRef, type NavigatorScreenParams } from '@react-navigation/native';
import type { AppRoute, DossiersParams, SoonFeature } from './deeplink';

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
  Soon: { feature: SoonFeature; conversationId?: string };
};

export const navigationRef = createNavigationContainerRef<RootStack>();

/** Opens a route from outside a screen (notification, "À traiter" row, deep link). */
export function openRoute(route: AppRoute, nav: { navigate: (...args: never[]) => void } | null = null) {
  const go = (nav?.navigate ?? (navigationRef.isReady() ? navigationRef.navigate : null)) as ((name: string, params?: object) => void) | null;
  if (!go) return false;
  if (route.name === 'Tabs') go('Tabs', { screen: route.params.screen, params: route.params.params });
  else go(route.name, route.params);
  return true;
}
