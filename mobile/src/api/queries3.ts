import { useQuery } from '@tanstack/react-query';
import { endpoints3, keys3 } from './endpoints3';
import type { CatalogueFilter, Credit } from './types';

/** Lots 3 and 4 queries, each with the freshness of its screen. */
export const useOmra = (id: string) => useQuery({ queryKey: keys3.omra(id), queryFn: () => endpoints3.omra(id), staleTime: 60_000 });
export const usePilgrims = (id: string, from: string) => useQuery({ queryKey: keys3.pilgrims(id, from), queryFn: () => endpoints3.pilgrims(id, from), staleTime: 30_000 });
export const useActiveTrips = () => useQuery({ queryKey: keys3.activeTrips, queryFn: endpoints3.activeTrips, staleTime: 60_000 });
export const useTrip = (p: string, f: string) => useQuery({ queryKey: keys3.trip(p, f), queryFn: () => endpoints3.trip(p, f), staleTime: 30_000 });
export const useIncidents = (p: string, f: string) => useQuery({ queryKey: keys3.incidents(p, f), queryFn: () => endpoints3.incidents(p, f), staleTime: 15_000 });
export const useTripReturn = (p: string, f: string) => useQuery({ queryKey: keys3.tripReturn(p, f), queryFn: () => endpoints3.tripReturn(p, f), staleTime: 5 * 60_000 });
export const useCatalogue = (filter: CatalogueFilter | 'all') => useQuery({ queryKey: keys3.catalogue(filter), queryFn: () => endpoints3.catalogue(filter === 'all' ? null : filter), staleTime: 10 * 60_000 });
export const useTripTravelers = (p: string, f: string, enabled = true) => useQuery({ queryKey: keys3.tripTravelers(p, f), queryFn: () => endpoints3.tripTravelers(p, f), staleTime: 60_000, enabled });
export const useRooming = (p: string, f: string) => useQuery({ queryKey: keys3.rooming(p, f), queryFn: () => endpoints3.rooming(p, f), staleTime: 30_000 });
export const useCash = (date: string, userId: string | null) => useQuery({ queryKey: keys3.cash(date, userId ?? ''), queryFn: () => endpoints3.cash(date, userId), staleTime: 15_000 });
export const useCredits = (status: Credit['status'], enabled = true) => useQuery({ queryKey: keys3.credits(status), queryFn: () => endpoints3.credits(status), staleTime: 60_000, enabled });
export const useProfitability = () => useQuery({ queryKey: keys3.profitability, queryFn: () => endpoints3.profitability(), staleTime: 5 * 60_000 });
export const useTeam = () => useQuery({ queryKey: keys3.team, queryFn: () => endpoints3.team('month'), staleTime: 60_000 });
