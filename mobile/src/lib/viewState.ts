/**
 * U-STATE-01 (spec M16): what a screen shows for a query. An error is never an empty list:
 * - data in hand (fresh or cached) → the data, with "mis à jour à HH:MM" when the refresh failed
 *   or the phone is offline;
 * - no data and an error → the error with "Réessayer";
 * - no data, loading → skeletons in the shape of the content;
 * - data that is empty → the empty state.
 */
export type ViewState = 'loading' | 'error' | 'empty' | 'data';

export function viewState<T>(q: { data: T | undefined; error: unknown; isPending?: boolean }, isEmpty: (d: T) => boolean): ViewState {
  if (q.data !== undefined) return isEmpty(q.data) ? 'empty' : 'data';
  if (q.error) return 'error';
  return 'loading';
}

/** Whether the shown data may be outdated: refresh failed, or offline. */
export const isStaleShown = (q: { data: unknown; error: unknown }, offline: boolean) => q.data !== undefined && (!!q.error || offline);
