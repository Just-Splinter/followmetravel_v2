import { useQuery } from '@tanstack/react-query';
import { endpoints2, keys2 } from './endpoints2';
import type { ApprovalTab, KpiPeriod } from './types';
import { quoteOptionsFromDocument } from '@/lib/quote';

/** Lot 2 queries, each with the freshness of its screen. */

export const useKpis = (period: KpiPeriod) => useQuery({ queryKey: keys2.kpis(period), queryFn: () => endpoints2.kpis(period), staleTime: 60_000 });

export function useAnalytics(from: string, to: string) {
  return useQuery({ queryKey: [...keys2.analytics, from, to], queryFn: () => endpoints2.analytics(from, to), staleTime: 5 * 60_000 });
}

export const useApprovals = (tab: ApprovalTab, enabled = true) => useQuery({ queryKey: keys2.approvals(tab), queryFn: () => endpoints2.approvals(tab), staleTime: 15_000, enabled });

export const useConversations = (view: 'all' | 'mine') =>
  useQuery({ queryKey: keys2.conversations(view), queryFn: () => endpoints2.conversations(view === 'mine' ? { view: 'mine' } : {}), staleTime: 15_000 });

export const useConversation = (id: string) => useQuery({ queryKey: keys2.conversation(id), queryFn: () => endpoints2.conversation(id), staleTime: 5_000 });

export const useChatOverview = (enabled = true) => useQuery({ queryKey: keys2.chatOverview, queryFn: endpoints2.chatOverview, staleTime: 10 * 60_000, enabled });

export const useClient = (id: string) => useQuery({ queryKey: keys2.client(id), queryFn: () => endpoints2.client(id), staleTime: 30_000 });

export const useDocuments = (dossierId: string) => useQuery({ queryKey: keys2.documents(dossierId), queryFn: () => endpoints2.documents(dossierId), staleTime: 30_000 });

export function useQuoteOptions(packageId: string | null | undefined) {
  return useQuery({
    queryKey: keys2.packageDocument(packageId ?? ''),
    queryFn: async () => quoteOptionsFromDocument(await endpoints2.packageDocument(packageId!)),
    enabled: !!packageId,
    staleTime: 10 * 60_000,
  });
}

export const usePrefs = () => useQuery({ queryKey: keys2.prefs, queryFn: endpoints2.prefs, staleTime: 5 * 60_000 });

export const usePassportJournal = (enabled: boolean) => useQuery({ queryKey: keys2.passportJournal, queryFn: () => endpoints2.passportJournal(), staleTime: 60_000, enabled });
