import { useMemo, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useRoles } from '@/api/queries';
import { useAnalytics, useKpis } from '@/api/queries2';
import type { KpiPeriod, KpisResponse, KpiSource } from '@/api/types';
import { DOCK_SPACE } from '@/components/Dock';
import { EmptyState, ErrorState, Group, Masthead, Page, ProgressBar, Row, SectionLabel, Segmented, SkeletonBlock, SkeletonRows, StaleLine } from '@/components/ui';
import { formatDayMonth, formatMoney, formatMonthShort, formatNumber, formatPercent, formatShortDate, formatTime, isoDay, ratio } from '@/lib/format';
import { barHeights, chartBars, variationTone, type ChartMetric } from '@/lib/kpis';
import { hasMessage, t, useLocale, type Locale, type MessageKey } from '@/lib/i18n';
import { useOffline } from '@/lib/offline';
import { can } from '@/lib/permissions';
import { isStaleShown } from '@/lib/viewState';
import { font, gutter, radius, useTheme } from '@/theme';

/**
 * Pilotage (manager), Mes chiffres (agent) and Analytics (spec M12). Every figure comes from the
 * API (/v1/mobile/kpis, /v1/analytics/summary): the app computes nothing financial, it only
 * shows ratios of two server figures for progress bars. Profitability stays lot 4 and the
 * manager's (E-17).
 */

function PeriodPicker({ value, onChange, testID }: { value: KpiPeriod; onChange: (p: KpiPeriod) => void; testID: string }) {
  return (
    <View style={{ marginHorizontal: gutter, marginBottom: 18 }}>
      <Segmented label={t('pilotage.period')} testID={testID} value={value} onChange={onChange} options={[{ key: 'week', label: t('pilotage.week') }, { key: 'month', label: t('pilotage.month') }, { key: 'year', label: t('pilotage.year') }]} />
    </View>
  );
}

function BigFigure({ label, amount, objective, locale, testID }: { label: string; amount: number; objective: number | null; locale: Locale; testID: string }) {
  const th = useTheme();
  const progress = ratio(amount, objective);
  return (
    <View testID={testID} style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.hero, borderRadius: radius.lg, padding: 20 }}>
      <Text style={[font.label, { color: th.onHeroSoft }]}>{label}</Text>
      <Text style={[font.figureLg, { color: th.onHero, marginTop: 8 }]}>{formatMoney(amount, locale)}</Text>
      {objective ? (
        <>
          <View style={{ marginTop: 14 }}>
            <ProgressBar value={progress} track={th.heroTrack} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, gap: 8 }}>
            <Text style={[font.small, { color: th.onHeroSoft }]}>{t('pilotage.ofObjective', { pct: formatPercent(progress * 100, locale) })}</Text>
            <Text style={[font.small, { color: th.onHeroSoft }]}>{t('pilotage.objective', { amount: formatMoney(objective, locale) })}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

/** « +12 % vs période précédente » (null: previous period at zero, nothing shown). */
function Variation({ value, locale, testID, onHero }: { value: number | null | undefined; locale: Locale; testID: string; onHero?: boolean }) {
  const th = useTheme();
  if (value === null || value === undefined) return null;
  const tone = variationTone(value);
  const color = onHero ? th.onHeroSoft : tone === 'green' ? th.green : tone === 'red' ? th.red : th.muted;
  return (
    <Text testID={testID} style={[font.small, { color, marginTop: 2 }]}>
      {t('pilotage.variation', { pct: formatPercent(value, locale, true) })}
    </Text>
  );
}

/** Daily (or monthly) bars of the API's series, with a metric switch. Plain views: RTL-safe. */
function TrendChart({ data, locale }: { data: KpisResponse; locale: Locale }) {
  const th = useTheme();
  const [metric, setMetric] = useState<ChartMetric>('revenue');
  const bars = useMemo(() => chartBars(data.series, metric), [data.series, metric]);
  if (!bars.length) return null;
  const heights = barHeights(bars);
  const total = bars.reduce((s, b) => s + b.value, 0);
  const money = metric === 'revenue' || metric === 'collected';
  const best = bars.reduce((a, b) => (b.value > a.value ? b : a), bars[0]);
  const label = (date: string, byMonth: boolean) => (byMonth ? formatMonthShort(date, locale) : formatDayMonth(date, locale));
  return (
    <>
      <SectionLabel label={t('pilotage.trend')} />
      <View testID="pilotage.chart" style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.plate, borderRadius: radius.md, padding: 14, gap: 10 }}>
        <Segmented compact label={t('pilotage.trend')} testID="pilotage.chart.metric" value={metric} onChange={setMetric} options={(['revenue', 'collected', 'reservations'] as ChartMetric[]).map((k) => ({ key: k, label: t(`pilotage.metric.${k}`) }))} />
        <View accessible accessibilityLabel={t('pilotage.chartA11y', { total: money ? formatMoney(total, locale) : formatNumber(total), best: label(best.date, best.byMonth) })} style={{ height: 96, flexDirection: 'row', alignItems: 'flex-end', gap: bars.length > 20 ? 1 : 3 }}>
          {bars.map((b, i) => (
            <View key={b.key} testID={`pilotage.chart.bar.${b.key}`} style={{ flex: 1, height: `${Math.max(heights[i] * 100, b.value > 0 ? 4 : 1)}%`, borderRadius: 2, backgroundColor: b.value > 0 ? (b.key === best.key ? th.brand : th.ink) : th.hairline }} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={[font.small, { color: th.muted }]}>{label(bars[0].date, bars[0].byMonth)}</Text>
          <Text testID="pilotage.chart.total" style={[font.small, { color: th.textSoft }]}>{t('pilotage.chartTotal', { total: money ? formatMoney(total, locale) : formatNumber(total) })}</Text>
          <Text style={[font.small, { color: th.muted }]}>{label(bars[bars.length - 1].date, bars[bars.length - 1].byMonth)}</Text>
        </View>
      </View>
    </>
  );
}

const sourceLabel = (s: string) => (hasMessage(`pilotage.source.${s}`) ? t(`pilotage.source.${s}` as MessageKey) : s);

/** Where the period's dossiers come from (site, chat, WhatsApp, quote, manual). */
function Sources({ sources, locale }: { sources: KpiSource[]; locale: Locale }) {
  const th = useTheme();
  const max = Math.max(1, ...sources.map((s) => s.dossiers));
  return (
    <>
      <SectionLabel label={t('pilotage.sources')} />
      <Group testID="pilotage.sources">
        {sources.map((s, i) => (
          <View key={s.source} testID={`pilotage.source.${s.source}`} style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: i === sources.length - 1 ? 0 : 1, borderBottomColor: th.hairline, gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Text style={[font.bodyMedium, { color: th.text }]}>{sourceLabel(s.source)}</Text>
              <Text style={[font.caption, { color: th.textSoft }]}>{t('pilotage.sourceRow', { dossiers: s.dossiers, reservations: s.reservations, revenue: formatMoney(s.revenue, locale) })}</Text>
            </View>
            <ProgressBar value={s.dossiers / max} color={th.ink} />
          </View>
        ))}
      </Group>
    </>
  );
}

function Tiles({ items }: { items: { value: string; label: string; testID: string; delta?: ReactNode }[] }) {
  const th = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: gutter - 4, marginBottom: 18 }}>
      {items.map((i) => (
        <View key={i.testID} testID={i.testID} style={{ width: '50%', padding: 4 }}>
          <View style={{ backgroundColor: th.plate, borderRadius: radius.md, padding: 14, minHeight: 76 }}>
            <Text style={[font.figure, { color: th.text }]}>{i.value}</Text>
            <Text style={[font.small, { color: th.muted }]}>{i.label}</Text>
            {i.delta ?? null}
          </View>
        </View>
      ))}
    </View>
  );
}

const methodLabel = (m: string) => {
  const key = `collect.method.${m}`;
  return hasMessage(key) ? t(key) : m;
};

function KpisBody({ data, locale }: { data: KpisResponse; locale: Locale }) {
  const th = useTheme();
  const nav = useNavigation();
  const go = (name: string) => (nav.navigate as (n: string) => void)(name);
  const roles = useRoles();
  const stats = data.mine ?? data.agency ?? null;
  const objective = data.mine?.objective ?? data.agency?.objective ?? null;
  const collected = data.mine?.collected ?? data.treasury?.collected ?? 0;
  const receivables = data.mine?.receivables ?? data.treasury?.receivables ?? null;
  const tiles = [
    ...(stats
      ? [
          { value: formatNumber(stats.reservations), label: t('pilotage.reservations'), testID: 'pilotage.kpi.reservations', delta: <Variation value={data.variation?.reservations} locale={locale} testID="pilotage.variation.reservations" /> },
          { value: formatMoney(stats.sales, locale), label: t('pilotage.sales'), testID: 'pilotage.kpi.sales', delta: <Variation value={data.variation?.sales} locale={locale} testID="pilotage.variation.sales" /> },
          { value: formatMoney(stats.avgBasket, locale), label: t('pilotage.avgBasket'), testID: 'pilotage.kpi.avgBasket' },
          { value: formatNumber(stats.seats), label: t('pilotage.seats'), testID: 'pilotage.kpi.seats', delta: <Variation value={data.variation?.seats} locale={locale} testID="pilotage.variation.seats" /> },
        ]
      : []),
    ...(data.agency?.conversionRate !== null && data.agency?.conversionRate !== undefined ? [{ value: formatPercent(data.agency.conversionRate * 100, locale), label: t('pilotage.conversion'), testID: 'pilotage.kpi.conversion' }] : []),
    ...(data.mine ? [{ value: formatNumber(data.mine.prospects), label: t('pilotage.prospects'), testID: 'pilotage.kpi.prospects' }] : []),
    ...(receivables ? [{ value: formatMoney(receivables.remaining, locale), label: t('pilotage.remaining'), testID: 'pilotage.kpi.remaining' }] : []),
  ];
  const methods = Object.entries(data.treasury?.byMethod ?? {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...methods.map(([, v]) => v));
  return (
    <>
      <Text style={[font.caption, { color: th.muted, marginHorizontal: gutter + 4, marginBottom: 10 }]}>{t('pilotage.from', { from: formatShortDate(data.from), to: formatShortDate(data.to) })}</Text>
      <BigFigure label={data.mine ? t('pilotage.myCollected') : t('pilotage.collected')} amount={collected} objective={objective} locale={locale} testID="pilotage.collected" />
      <Variation value={data.variation?.collected} locale={locale} testID="pilotage.variation.collected" />
      <Tiles items={tiles} />
      <TrendChart data={data} locale={locale} />
      {data.sources?.length ? <Sources sources={data.sources} locale={locale} /> : null}
      {receivables && receivables.overdue > 0 ? <Text testID="pilotage.overdue" style={[font.caption, { color: th.red, marginHorizontal: gutter + 4, marginTop: -8, marginBottom: 14 }]}>{t('pilotage.overdue', { amount: formatMoney(receivables.overdue, locale) })}</Text> : null}
      {methods.length ? (
        <>
          <SectionLabel label={t('pilotage.byMethod')} />
          <Group testID="pilotage.byMethod">
            {methods.map(([m, v], i) => (
              <View key={m} style={{ paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: i === methods.length - 1 ? 0 : 1, borderBottomColor: th.hairline, gap: 6 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[font.bodyMedium, { color: th.text }]}>{methodLabel(m)}</Text>
                  <Text style={[font.figure, { fontSize: 15, color: th.text }]}>{formatMoney(v, locale)}</Text>
                </View>
                <ProgressBar value={v / max} color={th.ink} />
              </View>
            ))}
          </Group>
        </>
      ) : null}
      {data.team?.length ? (
        <>
          <SectionLabel label={t('pilotage.team')} />
          <Group testID="pilotage.team">
            {data.team.map((m, i) => (
              <Row
                key={m.userId}
                testID={`pilotage.team.${m.userId}`}
                title={m.name}
                caption={t('pilotage.teamRow', { dossiers: m.reservations, collected: formatMoney(m.collected, locale) })}
                trailing={m.objective ? <Text style={[font.captionMedium, { color: th.brandText }]}>{formatPercent(ratio(m.collected, m.objective) * 100, locale)}</Text> : null}
                last={i === data.team!.length - 1}
              />
            ))}
          </Group>
        </>
      ) : null}
      {data.role === 'admin' ? (
        <>
          <SectionLabel label={t('links.title')} />
          <Group testID="pilotage.links">
            <Row testID="pilotage.link.analytics" title={t('pilotage.analytics')} onPress={() => go('Analytics')} />
            <Row testID="pilotage.link.approvals" title={t('pilotage.approvals')} onPress={() => go('Approvals')} />
            <Row testID="pilotage.link.profitability" title={t('links.profitability')} onPress={() => go('Profitability')} />
            <Row testID="pilotage.link.team" title={t('links.team')} onPress={() => go('Team')} />
            <Row testID="pilotage.link.cash" title={t('links.cash')} onPress={() => go('Cash')} />
            <Row testID="pilotage.link.catalogue" title={t('links.catalogue')} onPress={() => go('Catalogue')} />
            <Row testID="pilotage.link.trips" title={t('links.trips')} onPress={() => go('Trips')} last />
          </Group>
        </>
      ) : can(roles, 'viewMyFigures') ? (
        <>
          <Group testID="pilotage.links">
            <Row testID="pilotage.link.cash" title={t('cash.kickerMine')} onPress={() => go('Cash')} />
            <Row testID="pilotage.link.catalogue" title={t('links.catalogue')} onPress={() => go('Catalogue')} />
            <Row testID="pilotage.link.trips" title={t('links.trips')} onPress={() => go('Trips')} last />
          </Group>
          <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4 }]}>{t('pilotage.noProfitability')}</Text>
        </>
      ) : null}
    </>
  );
}

function KpisScreen({ testID, title }: { testID: string; title: string }) {
  const locale = useLocale();
  const th = useTheme();
  const [period, setPeriod] = useState<KpiPeriod>('month');
  const q = useKpis(period);
  const offline = useOffline();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <ScrollView
      testID={testID}
      style={{ flex: 1, backgroundColor: th.bg }}
      contentContainerStyle={{ paddingBottom: DOCK_SPACE }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={th.brand}
          onRefresh={async () => {
            setRefreshing(true);
            await q.refetch().catch(() => undefined);
            setRefreshing(false);
          }}
        />
      }
    >
      <Masthead testID={`${testID.split('.')[0]}.header`} kicker={t('pilotage.period')} title={title} />
      <PeriodPicker value={period} onChange={setPeriod} testID="pilotage.period" />
      {isStaleShown(q, offline) ? <StaleLine time={formatTime(new Date(q.dataUpdatedAt || Date.now()))} testID="pilotage.stale" /> : null}
      {q.data ? (
        <KpisBody data={q.data} locale={locale} />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="pilotage.error" />
      ) : (
        <>
          <SkeletonBlock height={150} dark />
          <SkeletonRows count={3} avatar={false} testID="pilotage.loading" />
        </>
      )}
    </ScrollView>
  );
}

/** Manager: the agency, its treasury and the team. */
export const PilotageTab = () => <KpisScreen testID="pilotage.screen" title={t('pilotage.title')} />;
/** Agent: their own figures only (never the agency's money, never profitability). */
export const MyFiguresTab = () => <KpisScreen testID="myFigures.screen" title={t('pilotage.myTitle')} />;

/** Analytics (manager): funnel, packages seen vs sold, sources — last 30 days. */
export function AnalyticsScreen() {
  const locale = useLocale();
  const th = useTheme();
  const range = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);
    return { from: isoDay(from), to: isoDay(new Date(to.getTime() + 86_400_000)) };
  }, []);
  const q = useAnalytics(range.from, range.to);
  const d = q.data;
  const visits = d?.funnel[0]?.value ?? 0;
  const requests = d?.funnel[d.funnel.length - 1]?.value ?? 0;
  const delta = d && d.previous.sessions ? ((d.kpis.sessions - d.previous.sessions) / d.previous.sessions) * 100 : null;
  return (
    <Page testID="analytics.screen" eyebrow={t('analytics.kicker')} title={t('analytics.title')}>
      {!d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="analytics.error" /> : <SkeletonRows count={5} avatar={false} testID="analytics.loading" />
      ) : d.funnel.every((f) => f.value === 0) ? (
        <EmptyState title={t('analytics.funnel')} testID="analytics.empty" />
      ) : (
        <>
          <SectionLabel label={t('analytics.funnel')} />
          <View testID="analytics.funnel" style={{ marginHorizontal: gutter, marginBottom: 10, backgroundColor: th.plate, borderRadius: radius.md, padding: 16, gap: 10 }}>
            {delta !== null ? <Text style={[font.captionMedium, { color: delta >= 0 ? th.green : th.red }]}>{t('analytics.visits', { pct: formatPercent(delta, locale, true) })}</Text> : null}
            {d.funnel.map((f) => (
              <View key={f.key} style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[font.caption, { color: th.textSoft }]}>{f.label}</Text>
                  <Text style={[font.captionMedium, { color: th.text }]}>{formatNumber(f.value)}</Text>
                </View>
                <ProgressBar value={ratio(f.value, visits)} color={th.ink} />
              </View>
            ))}
            {requests > 0 ? <Text style={[font.small, { color: th.muted }]}>{t('analytics.ratio', { n: Math.round(visits / requests) })}</Text> : null}
          </View>
          {d.kpis.abandons > 0 ? <Text testID="analytics.abandons" style={[font.caption, { color: th.amber, marginHorizontal: gutter + 4, marginBottom: 18 }]}>{t('analytics.abandons', { count: d.kpis.abandons })}</Text> : null}
          <SectionLabel label={t('analytics.packages')} />
          <Group testID="analytics.packages">
            {d.packages.slice(0, 8).map((p, i) => (
              <Row key={p.packageId} testID={`analytics.package.${p.packageId}`} title={p.title} caption={p.views >= 300 && p.confirmed === 0 ? t('analytics.attractsNoSales') : null} captionTone="amber" trailing={<Text style={[font.small, { color: th.muted }]}>{t('analytics.packageLine', { views: formatNumber(p.views), sold: formatNumber(p.confirmed) })}</Text>} last={i === Math.min(d.packages.length, 8) - 1} />
            ))}
          </Group>
          <SectionLabel label={t('analytics.sources')} />
          <Group testID="analytics.sources">
            {d.sources.slice(0, 6).map((s, i) => (
              <Row key={`${s.source}-${s.medium}`} testID={`analytics.source.${i}`} title={s.source || '—'} caption={s.medium || null} trailing={<Text style={[font.captionMedium, { color: th.text }]}>{formatPercent(ratio(s.sessions, d.kpis.sessions) * 100, locale)}</Text>} last={i === Math.min(d.sources.length, 6) - 1} />
            ))}
          </Group>
        </>
      )}
    </Page>
  );
}
