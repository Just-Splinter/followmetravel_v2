type State = { isConnected: boolean | null; isInternetReachable: boolean | null };
const listeners = new Set<(s: State) => void>();
let state: State = { isConnected: true, isInternetReachable: true };
/** Tests switch the phone to airplane mode and back. */
export function setNetwork(online: boolean) {
  state = { isConnected: online, isInternetReachable: online };
  listeners.forEach((l) => l(state));
}
export default {
  addEventListener: (l: (s: State) => void) => {
    listeners.add(l);
    l(state);
    return () => listeners.delete(l);
  },
  fetch: async () => state,
};
