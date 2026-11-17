import { memo, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { keys } from '@/api/endpoints';
import { useRoles, useUpcoming } from '@/api/queries';
import type { TodayResponse, UpcomingDeparture } from '@/api/types';
import { EmptyState, ErrorState, LinkButton, Page, Pill, ProgressBar, SkeletonRows, StaleLine, Tap } from '@/components/ui';
import { daysUntil, formatDayMonth, formatMonthShort, formatTime, toDate } from '@/lib/format';
import { t, useLocale, type Locale } from '@/lib/i18n';
import { useOffline } from '@/lib/offline';
import { can, todayScope } from '@/lib/permissions';
import { isStaleShown } from '@/lib/viewState';
import { font, fontFamily, gutter, radius, useTheme, type Tone } from '@/theme';

export type DepartureCard = UpcomingDeparture & { sold: number | null; missingPassports: number | null; unpaidBalances: number | null; daysLeft: number };

/**
 * Joins the public list of departures with the team figures of Aujourd'hui (sold seats, missing
 * passports, balances due) when the same departure is there. Pure, tested.
 */
export function mergeDepartures(upcoming: UpcomingDeparture[], today: TodayResponse['departures'] | undefined, now = new Date()): DepartureCard[] {
  return upcoming.map((d) => {
    const team = today?.find((x) => x.packageId === d.packageId && x.from === d.start);
    const sold = team?.sold ?? (d.capacity !== null && d.remaining !== null ? d.capacity - d.remaining : null);
    return { ...d, sold, missingPassports: team?.missingPassports ?? null, unpaidBalances: team?.unpaidBalances ?? null, daysLeft: team?.daysLeft ?? daysUntil(d.start, now) };
  });
}

export function departurePill(d: { closed: boolean; guaranteed: boolean; daysLeft: number }): { label: string; tone: Tone } {
  if (d.closed) return { label: t('departures.closed'), tone: 'red' };
  if (d.daysLeft <= 14) return { label: t('departures.inDays', { count: d.daysLeft }), tone: 'amber' };
  if (d.guaranteed) return { label: t('departures.guaranteed'), tone: 'green' };
  return { label: t('departures.inDays', { count: d.daysLeft }), tone: 'inset' };
}

/** Prochains départs (spec M8, mockup Departs): filling, missing passports, balances due. */
export function DeparturesScreen({ asTab = false }: { asTab?: boolean }) {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const q = useUpcoming();
  const offline = useOffline();
  const [refreshing, setRefreshing] = useState(false);
  const today = qc.getQueryData<TodayResponse>(keys.today(todayScope(roles)));
  const cards = useMemo(() => mergeDepartures(q.data ?? [], today?.departures), [q.data, today]);
  const open = (d: DepartureCard) => (nav.navigate as (n: string, p: object) => void)('Departure', { packageId: d.packageId, from: d.start });
  return (
    <Page
      testID="departures.screen"
      back={!asTab}
      bottomSpace={asTab ? 112 : 0}
      eyebrow={t('departures.kicker')}
      title={t('departures.title')}
      refresh={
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
      {isStaleShown(q, offline) ? <StaleLine time={formatTime(new Date(q.dataUpdatedAt || Date.now()))} testID="departures.stale" /> : null}
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="departures.error" /> : <SkeletonRows count={3} avatar={false} testID="departures.loading" />
      ) : cards.length === 0 ? (
        <EmptyState title={t('departures.empty')} body={t('departures.emptyBody')} testID="departures.empty" />
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: gutter, paddingBottom: 18 }}>
            {cards.map((d, i) => (
              <Tap key={`${d.packageId}-${d.start}`} testID={`departures.day.${i}`} label={t('departures.open', { date: formatDayMonth(d.start, locale) })} onPress={() => open(d)} style={{ width: 46, borderRadius: 16, paddingVertical: 8, alignItems: 'center', backgroundColor: i === 0 ? th.ink : th.plate }}>
                <Text style={[font.label, { fontSize: 10, color: i === 0 ? th.onInkSoft : th.muted }]}>{formatMonthShort(d.start, locale)}</Text>
                <Text style={[font.figure, { color: i === 0 ? th.onInk : th.text }]}>{toDate(d.start).getDate()}</Text>
              </Tap>
            ))}
          </ScrollView>
          <View style={{ flexDirection: 'row', gap: 16, marginHorizontal: gutter + 4, marginBottom: 12 }}>
            <LinkButton title={t('links.trips')} testID="departures.link.trips" onPress={() => nav.navigate('Trips' as never)} />
            {can(roles, 'manageProspects') ? <LinkButton title={t('links.catalogue')} testID="departures.link.catalogue" onPress={() => nav.navigate('Catalogue' as never)} /> : null}
          </View>
          {cards.map((d) => (
            <DepartureCardView key={`${d.packageId}-${d.start}`} d={d} locale={locale} onOpen={() => open(d)} />
          ))}
        </>
      )}
    </Page>
  );
}

const DepartureCardView = memo(function DepartureCardView({ d, locale, onOpen }: { d: DepartureCard; locale: Locale; onOpen: () => void }) {
  const th = useTheme();
  const pill = departurePill(d);
  return (
    <View testID={`departures.card.${d.packageId}`} style={{ marginHorizontal: gutter, marginBottom: 14, backgroundColor: th.plate, borderRadius: radius.md, padding: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={[font.subtitle, { color: th.text }]} accessibilityRole="header">
            {d.title}
          </Text>
          <Text style={[font.caption, { color: th.muted, marginTop: 2 }]}>{[`${formatDayMonth(d.start, locale)} → ${formatDayMonth(d.end, locale)}`, d.durationLabel].filter(Boolean).join(' · ')}</Text>
        </View>
        <Pill label={pill.label} tone={pill.tone} />
      </View>
      {d.capacity ? (
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 14, marginBottom: 6 }}>
            <Text style={[font.caption, { color: th.textSoft }]}>{t('departures.filling')}</Text>
            <Text style={[font.caption, { color: th.text, fontVariant: ['tabular-nums'] }]}>{t('departures.places', { sold: d.sold ?? 0, capacity: d.capacity })}</Text>
          </View>
          <ProgressBar value={(d.sold ?? 0) / d.capacity} color={th.ink} />
        </>
      ) : null}
      {d.missingPassports || d.unpaidBalances ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          {d.missingPassports ? <Pill label={t('departures.missingPassports', { count: d.missingPassports })} tone="amber" /> : null}
          {d.unpaidBalances ? <Pill label={t('departures.unpaid', { count: d.unpaidBalances })} tone="brand" /> : null}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
        <Tap testID={`departures.card.${d.packageId}.travelers`} label={`${t('departures.travelers')}, ${d.title}`} onPress={onOpen} style={{ flex: 1, minHeight: 44, borderRadius: radius.pill, backgroundColor: th.inset, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[font.captionMedium, { fontFamily: fontFamily.medium, color: th.text }]}>{t('departures.travelers')}</Text>
        </Tap>
      </View>
    </View>
  );
});

/** The same list as a tab (accounting's dock). */
export function DeparturesTabScreen() {
  return <DeparturesScreen asTab />;
}
