import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useRoles, useToday, useUnreadCount } from '@/api/queries';
import type { TodayDeparture, TodayResponse, TodoItem } from '@/api/types';
import { DOCK_SPACE } from '@/components/Dock';
import type { IconName } from '@/components/Icon';
import { EmptyState, ErrorState, Group, IconButton, MeButton, Pill, ProgressBar, Row, SectionLabel, SkeletonBlock, SkeletonRows, StaleLine, Dot, IconDisc } from '@/components/ui';
import { routeForTarget } from '@/lib/deeplink';
import { formatDayMonth, formatLongDay, formatMoney, formatMonth, formatMonthShort, formatNumber, formatPercent, formatTime, previousMonthName, ratio, toDate } from '@/lib/format';
import { hasMessage, t, useLocale, type Locale } from '@/lib/i18n';
import { openRoute } from '@/lib/nav';
import { queue, useOffline } from '@/lib/offline';
import { can, primaryRole, sortTodo, visibleKpis } from '@/lib/permissions';
import { useSession } from '@/lib/session';
import { isStaleShown, viewState } from '@/lib/viewState';
import { font, fontFamily, gutter, radius, useTheme, type Theme } from '@/theme';

/**
 * Aujourd'hui (spec M2, mockups Main / Conseiller / AujourdhuiAR): one call to /v1/mobile/today,
 * shown at once from the persisted cache then refreshed quietly. The manager sees the agency's
 * money; an agent sees their objective and their dossiers only; accounting the late payments.
 */
export function TodayScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const session = useSession();
  const roles = useRoles();
  const role = primaryRole(roles);
  const q = useToday();
  const offline = useOffline();
  const unread = useUnreadCount();
  const [refreshing, setRefreshing] = useState(false);
  const state = viewState(q, () => false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ['inbox'] }), queue.flush(true)]).catch(() => undefined);
    setRefreshing(false);
  }, [q, qc]);

  const todo = useMemo(() => sortTodo(q.data?.todo, roles), [q.data?.todo, roles]);
  const todoCount = todo.reduce((s, i) => s + i.count, 0);
  const now = new Date();
  const name = session?.user.name ?? '';
  const isManager = can(roles, 'viewAgencyMoney');
  // The takings card: manager (with target) and accounting (without target).
  const showsTakings = can(roles, 'viewAgencyTakings');

  const headerRight = (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <IconButton name="bell" size={36} label={t('today.notifications')} testID="today.header.notifications" onPress={() => nav.navigate('Notifications' as never)} />
      <MeButton name={name} alerts={unread} onPress={() => nav.navigate('Profile' as never)} />
    </View>
  );

  return (
    <ScrollView
      testID="today.screen"
      style={{ flex: 1, backgroundColor: th.bg }}
      contentContainerStyle={{ paddingBottom: DOCK_SPACE }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={th.brand} testID="today.refresh" />}
    >
      <HeaderBlock locale={locale} th={th} role={role} name={name} count={isManager ? todoCount : null} right={headerRight} now={now} />

      {isStaleShown(q, offline) ? <StaleLine time={formatTime(new Date(q.dataUpdatedAt || Date.now()))} testID="today.stale" /> : null}

      {state === 'loading' ? (
        <>
          <SkeletonBlock height={showsTakings ? 220 : 110} dark={showsTakings} />
          <SkeletonRows count={4} avatar={false} testID="today.loading" />
        </>
      ) : state === 'error' ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="today.error" />
      ) : q.data ? (
        <>
          {showsTakings ? <KpiCard data={q.data} roles={roles} locale={locale} now={now} /> : <ObjectiveCard data={q.data} locale={locale} now={now} />}
          <TodoSection todo={todo} departures={q.data.departures} locale={locale} roles={roles} />
          <DeparturesSection departures={q.data.departures} locale={locale} />
        </>
      ) : null}
    </ScrollView>
  );
}

function HeaderBlock({ locale, th, role, name, count, right, now }: { locale: Locale; th: Theme; role: string | null; name: string; count: number | null; right: ReactNode; now: Date }) {
  const insetsTop = useSafeAreaInsets().top + 6;
  const manager = role === 'admin';
  const title = manager ? t('today.title') : t('today.hello', { name });
  const subtitle = role === 'agent' ? t('today.roleAgent') : role === 'accounting' ? t('today.roleAccounting') : undefined;
  return (
    <View testID="today.header" style={{ paddingTop: insetsTop, paddingHorizontal: gutter, paddingBottom: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36, marginBottom: 10 }}>
        <Text style={[font.label, { color: th.muted, flex: 1 }]} numberOfLines={1}>
          {formatLongDay(now, locale)}
        </Text>
        {right}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <Text style={[font.hero, { color: th.text, flexShrink: 1, fontSize: manager ? 44 : 40 }]} numberOfLines={1} adjustsFontSizeToFit accessibilityRole="header">
          {title}
        </Text>
        {count ? <Text style={[font.count, { color: th.brandText, marginStart: 4 }]}>{count}</Text> : null}
      </View>
      {subtitle ? <Text style={[font.body, { fontSize: 14, lineHeight: 20, color: th.muted, marginTop: 4 }]}>{subtitle}</Text> : null}
    </View>
  );
}

/** The manager's hero card: money of the month vs target, then three small figures. */
function KpiCard({ data, roles, locale, now }: { data: TodayResponse; roles: readonly string[]; locale: Locale; now: Date }) {
  const th = useTheme();
  const k = visibleKpis(data.kpis, roles);
  if (k.collectedMonth === null) return null;
  const progress = ratio(k.collectedMonth, k.monthTarget);
  const unit = t('common.currency');
  return (
    <View testID="today.kpi.card" style={{ marginHorizontal: gutter, marginBottom: 22, backgroundColor: th.hero, borderRadius: radius.lg, padding: 20 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={[font.label, { color: th.onHeroSoft, flexShrink: 1 }]}>{t('today.collectedMonth')}</Text>
        {k.deltaPrevMonthPct !== null ? (
          <View style={{ backgroundColor: th.heroChip, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3 }}>
            <Text testID="today.kpi.delta" style={[font.small, { fontFamily: fontFamily.medium, color: th.onHero }]}>
              {t('today.delta', { value: formatPercent(k.deltaPrevMonthPct, locale, true), month: previousMonthName(now, locale) })}
            </Text>
          </View>
        ) : null}
      </View>
      <Text testID="today.kpi.collectedMonth" style={[font.figureLg, { color: th.onHero, marginTop: 10 }]} accessibilityLabel={formatMoney(k.collectedMonth, locale)}>
        {formatNumber(k.collectedMonth)} <Text style={{ fontSize: 20, color: th.onHeroSoft }}>{unit}</Text>
      </Text>
      {k.monthTarget ? (
        <>
          <View style={{ marginTop: 16 }}>
            <ProgressBar value={progress} track={th.heroTrack} testID="today.kpi.progress" />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, gap: 8 }}>
            <Text style={[font.small, { color: th.onHeroSoft }]}>{t('today.ofTarget', { pct: formatPercent(progress * 100, locale) })}</Text>
            <Text style={[font.small, { color: th.onHeroSoft }]}>{t('today.target', { amount: formatMoney(k.monthTarget, locale) })}</Text>
          </View>
        </>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 18 }}>
        <MiniKpi value={k.collectedToday !== null ? formatNumber(k.collectedToday) : '—'} label={t('today.collectedToday')} testID="today.kpi.collectedToday" />
        <MiniKpi value={formatNumber(k.newProspects)} label={t('today.newProspects')} testID="today.kpi.newProspects" />
        <MiniKpi value={formatNumber(k.seatsSoldMonth)} label={t('today.seatsSold')} testID="today.kpi.seatsSold" />
      </View>
    </View>
  );
}

function MiniKpi({ value, label, testID }: { value: string; label: string; testID: string }) {
  const th = useTheme();
  return (
    <View testID={testID} style={{ flex: 1 }}>
      <Text style={[font.figure, { color: th.onHero }]}>{value}</Text>
      <Text style={[font.small, { color: th.onHeroSoft }]}>{label}</Text>
    </View>
  );
}

/** An agent's (or accountant's) own objective: never the agency's money. */
function ObjectiveCard({ data, locale, now }: { data: TodayResponse; locale: Locale; now: Date }) {
  const th = useTheme();
  const mine = data.mine;
  if (!mine) return null;
  const has = typeof mine.objective === 'number' && mine.objective > 0;
  const progress = ratio(mine.achieved, mine.objective);
  return (
    <View testID="today.objective.card" style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.plate, borderRadius: 22, paddingVertical: 16, paddingHorizontal: 18 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Text style={[font.label, { color: th.muted }]}>{t('today.myObjective', { month: formatMonth(now, locale) })}</Text>
        {has ? <Text style={[font.captionMedium, { fontFamily: fontFamily.semibold, color: th.brandText }]}>{formatPercent(progress * 100, locale)}</Text> : null}
      </View>
      {has ? (
        <>
          <Text style={[font.figure, { fontSize: 26, lineHeight: 30, color: th.text, marginTop: 6 }]}>
            {formatMoney(mine.achieved, locale)} <Text style={[font.body, { color: th.muted }]}>{t('today.objectiveOf', { amount: formatMoney(mine.objective, locale) })}</Text>
          </Text>
          <View style={{ marginTop: 10 }}>
            <ProgressBar value={progress} />
          </View>
        </>
      ) : (
        <Text style={[font.caption, { color: th.muted, marginTop: 6 }]}>{t('today.noObjective')}</Text>
      )}
    </View>
  );
}

const TODO_LOOK: Record<string, { icon: IconName; color: keyof Theme }> = {
  prereservations: { icon: 'inbox', color: 'brandText' },
  new_reservations: { icon: 'dossiers', color: 'brandText' },
  overdue_payments: { icon: 'clock', color: 'amber' },
  agent_replies: { icon: 'messages', color: 'blue' },
  missing_passports: { icon: 'doc', color: 'muted' },
  posts_to_approve: { icon: 'inbox', color: 'muted' },
  requests_to_approve: { icon: 'shield', color: 'amber' },
};

/** The app's own FR / AR text; the server's French label only for a kind this version does not know. */
function todoTitle(item: TodoItem) {
  if (item.kind === 'new_reservations' && typeof item.reservations === 'number' && typeof item.prospects === 'number' && item.reservations && item.prospects) {
    return t('todo.new_reservations.split', { reservations: t('todo.reservations', { count: item.reservations }), prospects: t('todo.prospects', { count: item.prospects }) });
  }
  const key = `todo.${item.kind}`;
  if (hasMessage(key)) return t(key, { count: item.count });
  return item.label ?? String(item.count);
}

function todoCaption(item: TodoItem, departures: TodayDeparture[], locale: Locale) {
  switch (item.kind) {
    case 'prereservations':
      return [
        item.review ? t('todo.prereservations.review', { count: item.review }) : null,
        item.overdue ? t('todo.prereservations.late', { count: item.overdue }) : null,
        item.proofs ? t('todo.prereservations.proofs', { count: item.proofs }) : null,
      ].filter(Boolean).join(' · ') || null;
    case 'new_reservations':
      return t('todo.new_reservations.caption');
    case 'overdue_payments':
      return item.amount ? t('todo.overdue_payments.caption', { amount: formatMoney(item.amount, locale) }) : null;
    case 'agent_replies':
      return t('todo.agent_replies.caption');
    case 'missing_passports': {
      const dep = departures.find((d) => d.packageId === item.target.params?.packageId);
      return dep ? t('todo.missing_passports.caption', { title: dep.title, days: dep.daysLeft }) : t('todo.missing_passports.captionShort');
    }
    case 'posts_to_approve':
      return t('todo.posts_to_approve.caption');
    case 'requests_to_approve':
      return t('todo.requests_to_approve.caption');
    default:
      return null;
  }
}

function TodoSection({ todo, departures, locale, roles }: { todo: TodoItem[]; departures: TodayDeparture[]; locale: Locale; roles: readonly string[] }) {
  const th = useTheme();
  const nav = useNavigation();
  return (
    <>
      <SectionLabel label={t('today.todo')} testID="today.todo.label" action={{ title: t('common.seeAll'), testID: 'today.todo.seeAll', onPress: () => openRoute({ name: 'Tabs', params: { screen: 'Dossiers', params: { filter: 'new' } } }, nav as never) }} />
      {todo.length === 0 ? (
        <EmptyState title={t('today.emptyTodo')} body={t('today.emptyTodoBody')} testID="today.todo.empty" />
      ) : (
        <Group testID="today.todo.group">
          {todo.map((item, i) => {
            const look = TODO_LOOK[item.kind] ?? TODO_LOOK.missing_passports;
            const isNew = item.kind === 'new_reservations';
            // Pre-reservations past the alert delay: the client is waiting (red, announced).
            const late = item.kind === 'prereservations' && (item.overdue ?? 0) > 0;
            const route = routeForTarget(item.target, roles);
            return (
              <Row
                key={`${item.kind}-${i}`}
                testID={`today.todo.${item.kind}${i && todo[i - 1]?.kind === item.kind ? `.${i}` : ''}`}
                title={todoTitle(item)}
                caption={todoCaption(item, departures, locale)}
                captionTone={late ? 'red' : undefined}
                highlight={isNew || late}
                leading={<IconDisc name={look.icon} color={th[look.color] as string} />}
                trailing={isNew ? <Dot label={t('dossiers.newDot')} /> : undefined}
                onPress={route ? () => openRoute(route, nav as never) : undefined}
                last={i === todo.length - 1}
              />
            );
          })}
        </Group>
      )}
    </>
  );
}

function DeparturesSection({ departures, locale }: { departures: TodayDeparture[]; locale: Locale }) {
  const nav = useNavigation();
  return (
    <>
      <SectionLabel label={t('today.departures')} action={{ title: t('today.planning'), testID: 'today.departures.planning', onPress: () => nav.navigate('Departures' as never) }} />
      {departures.length === 0 ? (
        <EmptyState title={t('today.noDepartures')} testID="today.departures.empty" />
      ) : (
        <Group testID="today.departures.group">
          {departures.map((d, i) => (
            <DepartureRow key={`${d.packageId}-${d.from}`} d={d} locale={locale} last={i === departures.length - 1} onPress={() => (nav.navigate as (n: string, p: object) => void)('Departure', { packageId: d.packageId, from: d.from })} />
          ))}
        </Group>
      )}
    </>
  );
}

export const DateBlock = memo(function DateBlock({ date, locale }: { date: string; locale: Locale }) {
  const th = useTheme();
  return (
    <View style={{ width: 44, alignItems: 'center' }} accessibilityLabel={formatDayMonth(date, locale)}>
      <Text style={[font.figure, { fontSize: 22, lineHeight: 26, color: th.text }]}>{toDate(date).getDate()}</Text>
      <Text style={[font.label, { fontSize: 10, color: th.muted }]}>{formatMonthShort(date, locale)}</Text>
    </View>
  );
});

const DepartureRow = memo(function DepartureRow({ d, locale, last, onPress }: { d: TodayDeparture; locale: Locale; last: boolean; onPress: () => void }) {
  const places = d.capacity ? t('departures.places', { sold: d.sold, capacity: d.capacity }) : t('departures.placesOpen', { sold: d.sold });
  const extra = d.missingPassports ? ` · ${t('departures.missingPassports', { count: d.missingPassports })}` : '';
  return (
    <Row
      testID={`today.departure.${d.packageId}`}
      title={d.title}
      caption={`${places}${extra}`}
      leading={<DateBlock date={d.from} locale={locale} />}
      trailing={<Pill label={t('departures.daysShort', { count: d.daysLeft })} tone={d.daysLeft <= 14 ? 'amber' : 'inset'} />}
      onPress={onPress}
      last={last}
    />
  );
});

