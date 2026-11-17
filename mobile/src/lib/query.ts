import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { ApiError } from '@/api/client';

/**
 * TanStack Query with a cache persisted on the phone: Aujourd'hui shows at once from the cache,
 * then refreshes quietly (spec §3, §7). A refused request (4xx) is not retried; a network or
 * server failure is, twice. Data stays a day so the app reads offline what it showed before.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
      staleTime: 30_000,
      gcTime: 24 * 3_600_000,
      networkMode: 'offlineFirst',
      refetchOnReconnect: true,
    },
    mutations: { networkMode: 'always', retry: false },
  },
});

export const CACHE_KEY = 'fmt.query-cache';
export const CACHE_BUSTER = 'lot1-v1';
export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: CACHE_KEY, throttleTime: 1500 });

let wired = false;
/** Online state from NetInfo, focus from AppState: queries refetch when it makes sense. */
export function wireQueryManagers() {
  if (wired) return;
  wired = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((s) => {
      setOnline(s.isConnected !== false && s.isInternetReachable !== false);
    }),
  );
  focusManager.setEventListener((handleFocus) => {
    const sub = AppState.addEventListener('change', (state) => handleFocus(state === 'active'));
    return () => sub.remove();
  });
}

/** Everything cached about the agency goes at sign-out or revocation (spec §8). */
export async function purgeQueryCache() {
  await queryClient.cancelQueries();
  queryClient.clear();
  await AsyncStorage.removeItem(CACHE_KEY).catch(() => undefined);
}
