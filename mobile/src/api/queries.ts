import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { currentLocale } from '@/lib/i18n';
import { todayScope } from '@/lib/permissions';
import { useSession } from '@/lib/session';
import { endpoints, keys, stale } from './endpoints';
import type { DossierDetail, DossierFilter, DossierPage, DossierSummary, Stage } from './types';

/** The hooks screens use: one query per screen, with its own freshness (spec §7). */

export function useRoles(): readonly string[] {
  return useSession()?.user.roles ?? [];
}

export function useToday() {
  const scope = todayScope(useRoles());
  return useQuery({ queryKey: keys.today(scope), queryFn: () => endpoints.today(scope), staleTime: stale.today });
}

export function useCounts(mine: boolean) {
  return useQuery({ queryKey: keys.counts(mine), queryFn: () => endpoints.pipelineCounts(mine), staleTime: stale.counts });
}

export function useDossiers(p: { stage?: Stage | null; filter?: DossierFilter | null; q?: string | null }) {
  return useInfiniteQuery({
    queryKey: keys.dossiers(p),
    queryFn: ({ pageParam }) => endpoints.dossiers({ ...p, cursor: pageParam, limit: 30 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: DossierPage) => last.nextCursor ?? undefined,
    staleTime: stale.dossiers,
  });
}

/** A summary already in a cached list: shown at once while the dossier loads (< 300 ms). */
function cachedSummary(qc: ReturnType<typeof useQueryClient>, id: string): DossierSummary | undefined {
  for (const [, data] of qc.getQueriesData<{ pages: DossierPage[] }>({ queryKey: ['dossiers', 'list'] })) {
    const found = data?.pages.flatMap((p) => p.items).find((d) => d.id === id);
    if (found) return found;
  }
  return undefined;
}

export function useDossier(id: string) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: keys.dossier(id), queryFn: () => endpoints.dossier(id), staleTime: stale.dossier });
  return { ...query, summary: query.data?.summary ?? cachedSummary(qc, id) };
}

/** Loads a dossier as the finger lands on its row, before the screen opens. */
export function usePrefetchDossier() {
  const qc = useQueryClient();
  return (id: string) => void qc.prefetchQuery({ queryKey: keys.dossier(id), queryFn: () => endpoints.dossier(id), staleTime: stale.dossier });
}

export function useProspect(id: string) {
  return useQuery({ queryKey: keys.prospect(id), queryFn: () => endpoints.prospect(id), staleTime: stale.dossier });
}

export function useUpcoming() {
  return useQuery({ queryKey: keys.departures, queryFn: () => endpoints.upcomingDepartures(60, 20), staleTime: stale.departures });
}

export function useDeparture(packageId: string, from: string | undefined) {
  return useQuery({ queryKey: keys.departure(packageId, from ?? ''), queryFn: () => endpoints.departure(packageId, from!), enabled: !!from, staleTime: stale.departures });
}

export function useInbox() {
  return useInfiniteQuery({
    queryKey: keys.inbox,
    queryFn: ({ pageParam }) => endpoints.inbox(pageParam, currentLocale()),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: stale.inbox,
  });
}

export function useUnreadCount(): number {
  const q = useInbox();
  return q.data?.pages.flatMap((p) => p.items).filter((i) => !i.readAt).length ?? 0;
}

/**
 * Marks a dossier "opened" for the whole team (POST /:id/opened): optimistic in every cached list
 * and in the detail, rolled back if the API refuses (spec §6: simple actions are optimistic).
 */
export function useMarkOpened() {
  const qc = useQueryClient();
  return async (d: Pick<DossierSummary, 'id' | 'kind' | 'isNew'>) => {
    if (!d.isNew) return;
    const lists = qc.getQueriesData<{ pages: DossierPage[] }>({ queryKey: ['dossiers', 'list'] });
    const detail = qc.getQueryData<DossierDetail>(keys.dossier(d.id));
    const clear = (s: DossierSummary) => (s.id === d.id ? { ...s, isNew: false } : s);
    for (const [key, data] of lists) if (data) qc.setQueryData(key, { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map(clear) })) });
    if (detail) qc.setQueryData(keys.dossier(d.id), { ...detail, summary: clear(detail.summary) });
    try {
      await (d.kind === 'prospect' ? endpoints.prospectOpened(d.id) : endpoints.reservationOpened(d.id));
      void qc.invalidateQueries({ queryKey: ['today'] });
      void qc.invalidateQueries({ queryKey: ['pipeline'] });
    } catch {
      for (const [key, data] of lists) qc.setQueryData(key, data);
      if (detail) qc.setQueryData(keys.dossier(d.id), detail);
    }
  };
}
