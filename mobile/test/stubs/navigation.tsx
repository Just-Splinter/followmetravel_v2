import { useEffect, type EffectCallback, type ReactNode } from 'react';

/** React Navigation, reduced to what screens call; tests read `nav.calls` and set `nav.route`. */
export const nav = { route: { params: {} as Record<string, unknown> | undefined }, calls: [] as unknown[][] };
const navigation = {
  navigate: (...a: unknown[]) => nav.calls.push(['navigate', ...a]),
  goBack: () => nav.calls.push(['goBack']),
  dispatch: (a: unknown) => nav.calls.push(['dispatch', a]),
  getParent: () => navigation,
  addListener: () => () => undefined,
};
export const StackActions = { replace: (name: string, params?: unknown) => ({ type: 'REPLACE', payload: { name, params } }) };
export const useNavigation = () => navigation;
export const useRoute = () => nav.route;
export const useFocusEffect = (fn: EffectCallback) => useEffect(fn, [fn]);
export const useIsFocused = () => true;
export const NavigationContainer = ({ children }: { children: ReactNode }) => children;
export const createNavigationContainerRef = () => ({ isReady: () => false, navigate: (...a: unknown[]) => nav.calls.push(['ref.navigate', ...a]) });
export const DefaultTheme = { colors: {} };
export const DarkTheme = { colors: {} };
