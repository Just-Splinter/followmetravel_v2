import { useMemo, useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { endpoints, keys, stale } from '@/api/endpoints';
import { useInbox, useRoles } from '@/api/queries';
import type { InboxItem, InboxPage, PushPref } from '@/api/types';
import type { IconName } from '@/components/Icon';
import { toast } from '@/components/Sheet';
import { Dot, EmptyState, ErrorState, errorMessage, Group, IconDisc, LinkButton, Page, Row, Segmented, SectionLabel, SkeletonRows, Toggle } from '@/components/ui';
import { dayBucket, formatShortDate, formatStamp } from '@/lib/format';
import { routeForNotification } from '@/lib/deeplink';
import { hasMessage, t, useLocale } from '@/lib/i18n';
import { openRoute } from '@/lib/nav';
import { font, gutter, useTheme, type Theme } from '@/theme';

/** Icon and colour of a notification by event type. */
export function notificationLook(type: string): { icon: IconName; color: keyof Theme } {
  if (type.startsWith('reservation')) return { icon: 'dossiers', color: 'brandText' };
  if (type === 'payment_recorded' || type === 'installment_overdue') return { icon: 'cash', color: type === 'payment_recorded' ? 'green' : 'amber' };
  if (type.startsWith('wa_') || type === 'client_message') return { icon: 'messages', color: 'blue' };
  if (type === 'lead_new') return { icon: 'userPlus', color: 'brandText' };
  if (type.startsWith('social')) return { icon: 'inbox', color: 'muted' };
  return { icon: 'bell', color: 'muted' };
}

/** Groups notifications by day: Aujourd'hui, Hier, then one group per date (pure, tested). */
export function groupByDay(items: InboxItem[], now = new Date()): { key: string; items: InboxItem[] }[] {
  const groups = new Map<string, InboxItem[]>();
  for (const i of items) {
    const b = dayBucket(i.createdAt, now);
    const key = b === 'earlier' ? formatShortDate(i.createdAt) : b;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.entries()].map(([key, list]) => ({ key, items: list }));
}

/**
 * Centre de notifications (spec M15, mockup Notifications): the 30-day history, unread first in
 * orange, each opening its screen; "Tout marquer lu"; the alert settings per event.
 */
export function NotificationsScreen() {
  useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const [view, setView] = useState<'alerts' | 'settings'>('alerts');
  const q = useInbox();
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const unread = items.filter((i) => !i.readAt).length;
  const [refreshing, setRefreshing] = useState(false);

  const setRead = (ids: string[] | 'all') => {
    const now = new Date().toISOString();
    qc.setQueryData<InfiniteData<InboxPage>>(keys.inbox, (old) =>
      old ? { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.map((i) => (ids === 'all' || ids.includes(i.id) ? { ...i, readAt: i.readAt ?? now } : i)) })) } : old,
    );
  };
  const markRead = async (ids: string[] | 'all') => {
    const before = qc.getQueryData(keys.inbox);
    setRead(ids);
    try {
      await endpoints.markRead(ids);
    } catch {
      qc.setQueryData(keys.inbox, before);
    }
  };
  const open = (n: InboxItem) => {
    if (!n.readAt) void markRead([n.id]);
    openRoute(routeForNotification(n, roles), nav as never);
  };

  return (
    <Page
      testID="notifications.screen"
      title={t('notifications.title')}
      titleExtra={unread ? <Text style={[font.count, { fontSize: 18, color: th.brandText, marginStart: 6 }]}>{unread}</Text> : undefined}
      right={unread ? <LinkButton title={t('notifications.markAll')} onPress={() => void markRead('all')} testID="notifications.header.markAllRead" /> : undefined}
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
      <View style={{ marginHorizontal: gutter, marginBottom: 14 }}>
        <Segmented options={[{ key: 'alerts', label: t('notifications.alerts') }, { key: 'settings', label: t('notifications.settings') }]} value={view} onChange={setView} testID="notifications.view" label={t('notifications.title')} />
      </View>
      {view === 'settings' ? (
        <PushSettings />
      ) : !q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="notifications.error" /> : <SkeletonRows count={4} testID="notifications.loading" />
      ) : items.length === 0 ? (
        <EmptyState title={t('notifications.empty')} body={t('notifications.emptyBody')} testID="notifications.empty" />
      ) : (
        groupByDay(items).map((g) => (
          <View key={g.key}>
            <SectionLabel label={g.key === 'today' ? t('notifications.today') : g.key === 'yesterday' ? t('notifications.yesterday') : g.key} />
            <Group testID={`notifications.group.${g.key}`}>
              {g.items.map((n, i) => {
                const look = notificationLook(n.type);
                return (
                  <Row
                    key={n.id}
                    testID={`notifications.item.${n.id}`}
                    title={n.title}
                    caption={n.body}
                    highlight={!n.readAt}
                    label={[n.title, n.body, !n.readAt ? t('notifications.unread') : null].filter(Boolean).join(', ')}
                    leading={<IconDisc name={look.icon} color={th[look.color] as string} size={34} />}
                    trailing={
                      <View style={{ alignItems: 'flex-end', gap: 6 }}>
                        <Text style={[font.small, { fontSize: 11, color: th.muted }]}>{formatStamp(n.createdAt, new Date(), { minutes: (count) => t('common.minutes', { count }), yesterday: (time) => t('common.yesterdayAt', { time }) })}</Text>
                        {!n.readAt ? <Dot /> : null}
                      </View>
                    }
                    onPress={() => open(n)}
                    last={i === g.items.length - 1}
                  />
                );
              })}
            </Group>
          </View>
        ))
      )}
    </Page>
  );
}

function eventLabel(p: PushPref) {
  const key = `event.${p.event}`;
  return hasMessage(key) ? t(key) : p.label;
}
function groupLabel(group: string) {
  const key = `notifications.group.${group}`;
  return hasMessage(key) ? t(key) : group;
}

/** Alerts received on this phone, per event (existing /v1/push/prefs). Saved at each change. */
function PushSettings() {
  const th = useTheme();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.pushPrefs, queryFn: endpoints.pushPrefs, staleTime: stale.prefs });
  const events = (q.data?.events ?? []).filter((e) => e.status === 'live');
  const groups = useMemo(() => {
    const m = new Map<string, PushPref[]>();
    for (const e of events) m.set(e.group, [...(m.get(e.group) ?? []), e]);
    return [...m.entries()];
  }, [events]);
  const save = async (p: PushPref, patch: Partial<Pick<PushPref, 'enabled' | 'scope'>>) => {
    const before = q.data;
    const next = { ...p, ...patch };
    qc.setQueryData(keys.pushPrefs, { events: (before?.events ?? []).map((e) => (e.event === p.event ? next : e)) });
    try {
      const res = await endpoints.savePushPrefs([{ event: next.event, enabled: next.enabled, scope: next.scope }]);
      qc.setQueryData(keys.pushPrefs, res);
      toast(t('notifications.saved'));
    } catch (e) {
      qc.setQueryData(keys.pushPrefs, before);
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    }
  };
  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="notifications.settings.error" /> : <SkeletonRows count={4} avatar={false} testID="notifications.settings.loading" />;
  return (
    <View testID="notifications.settings">
      <Text style={[font.caption, { color: th.muted, marginHorizontal: gutter + 4, marginBottom: 12 }]}>{t('notifications.settingsHint')}</Text>
      {groups.map(([group, list]) => (
        <View key={group}>
          <SectionLabel label={groupLabel(group)} />
          <Group>
            {list.map((p, i) => (
              <View key={p.event}>
                <Row testID={`notifications.pref.${p.event}`} title={eventLabel(p)} trailing={<Toggle value={p.enabled} label={eventLabel(p)} onChange={(v) => void save(p, { enabled: v })} testID={`notifications.pref.${p.event}.toggle`} />} last={!p.scoped && i === list.length - 1} />
                {p.scoped && p.enabled ? (
                  <Row testID={`notifications.pref.${p.event}.scope`} title={t('notifications.scopeMine')} trailing={<Toggle value={p.scope === 'mine'} label={`${eventLabel(p)} : ${t('notifications.scopeMine')}`} onChange={(v) => void save(p, { scope: v ? 'mine' : 'all' })} testID={`notifications.pref.${p.event}.mine`} />} last={i === list.length - 1} />
                ) : null}
              </View>
            ))}
          </Group>
        </View>
      ))}
    </View>
  );
}
