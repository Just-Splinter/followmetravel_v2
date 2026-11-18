import type { KpiPoint } from '@/api/types';

/**
 * Pilotage charts (display only): the API's daily series grouped into bars. Up to 62 days, one
 * bar per day; beyond (period « year »), one bar per month (the sum of its days). Pure, tested.
 */
export type ChartMetric = 'revenue' | 'collected' | 'reservations' | 'newDossiers';
export type ChartBar = { key: string; date: string; value: number; byMonth: boolean };

export function chartBars(series: KpiPoint[] | undefined, metric: ChartMetric): ChartBar[] {
  const points = series ?? [];
  if (points.length <= 62) return points.map((p) => ({ key: p.date, date: p.date, value: p[metric], byMonth: false }));
  const months = new Map<string, ChartBar>();
  for (const p of points) {
    const key = p.date.slice(0, 7);
    const bar = months.get(key) ?? { key, date: `${key}-01`, value: 0, byMonth: true };
    bar.value = Math.round((bar.value + p[metric]) * 100) / 100;
    months.set(key, bar);
  }
  return [...months.values()];
}

/** Bar heights in [0, 1] of the highest bar (all zero: flat). */
export function barHeights(bars: ChartBar[]): number[] {
  const max = Math.max(0, ...bars.map((b) => b.value));
  return bars.map((b) => (max > 0 ? Math.max(0, b.value) / max : 0));
}

/** Tone of a variation: up green, down red, none or zero muted. */
export const variationTone = (v: number | null | undefined): 'green' | 'red' | 'muted' => (v === null || v === undefined || v === 0 ? 'muted' : v > 0 ? 'green' : 'red');
