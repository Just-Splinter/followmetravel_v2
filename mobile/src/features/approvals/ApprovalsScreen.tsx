import { useMemo, useRef, useState } from 'react';
import { Animated, I18nManager, PanResponder, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { endpoints2, keys2 } from '@/api/endpoints2';
import { useRoles } from '@/api/queries';
import { useApprovals } from '@/api/queries2';
import type { ApprovalDecision, ApprovalItem, ApprovalTab } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Avatar, Button, EmptyState, ErrorState, errorMessage, LinkButton, Page, Segmented, SkeletonRows } from '@/components/ui';
import { decisionRules, swipeDecision } from '@/lib/decisions';
import { formatMoney, formatPercent, formatShortDate, formatStamp, formatTime } from '@/lib/format';
import { t, useLocale, type Locale, type MessageKey } from '@/lib/i18n';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme } from '@/theme';

const stamp = (iso: string) => formatStamp(iso, new Date(), { minutes: (count) => t('common.minutes', { count }), yesterday: (time) => t('common.yesterdayAt', { time }) });

/**
 * À valider (spec M11, mockup Valider): the assistant's replies (send, edit, reject, or swipe),
 * and for the manager the posts, campaigns and the agents' discount / cancellation requests.
 * The API decides who sees which tab (`tabs`); the UI follows it.
 */
export function ApprovalsScreen() {
  const locale = useLocale();
  const th = useTheme();
  const qc = useQueryClient();
  const roles = useRoles();
  const params = (useRoute().params ?? {}) as { tab?: ApprovalTab };
  const [tab, setTab] = useState<ApprovalTab>(params.tab ?? 'replies');
  const q = useApprovals(tab);
  const tabs = q.data?.tabs ?? (can(roles, 'approvePosts') ? (['replies', 'posts', 'campaigns', 'requests'] as ApprovalTab[]) : (['replies'] as ApprovalTab[]));
  const items = q.data?.items ?? [];
  const [index, setIndex] = useState(0);
  const current = items[Math.min(index, Math.max(0, items.length - 1))];

  const decide = async (item: ApprovalItem, decision: ApprovalDecision, text?: string) => {
    try {
      await endpoints2.decide(item, decision, text);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(decision === 'reject' ? t('approvals.rejected') : item.kind === 'reply' ? t('approvals.sent') : t('approvals.approved'));
      await Promise.all([qc.invalidateQueries({ queryKey: keys2.approvalsAll }), qc.invalidateQueries({ queryKey: ['today'] }), qc.invalidateQueries({ queryKey: keys2.conversationsAll })]);
      return true;
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
      return false;
    }
  };

  return (
    <Page
      testID="approvals.screen"
      eyebrow={items.length ? t('approvals.position', { index: Math.min(index, items.length - 1) + 1, count: items.length }) : t('approvals.kicker')}
      title={t('approvals.title')}
    >
      {tabs.length > 1 ? (
        <View style={{ marginHorizontal: gutter, marginBottom: 14 }}>
          <Segmented
            compact
            label={t('approvals.tab')}
            testID="approvals.tab"
            value={tab}
            onChange={(k) => {
              setTab(k);
              setIndex(0);
            }}
            options={tabs.map((k) => ({ key: k, label: t(`approvals.tab.${k}` as MessageKey, { count: q.data?.counts[k] ?? 0 }) }))}
          />
        </View>
      ) : null}
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="approvals.error" /> : <SkeletonRows count={2} testID="approvals.loading" />
      ) : !current ? (
        <EmptyState title={t('approvals.empty')} body={t('approvals.emptyBody')} testID="approvals.empty" />
      ) : (
        <ApprovalCard key={`${current.kind}-${current.id}`} item={current} locale={locale} onDecide={async (d, text) => (await decide(current, d, text)) && setIndex((i) => Math.max(0, Math.min(i, items.length - 2)))} />
      )}
      {items.length > 1 ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: gutter + 4, marginTop: 8 }}>
          <LinkButton title="‹" testID="approvals.prev" onPress={() => setIndex((i) => Math.max(0, i - 1))} />
          <LinkButton title="›" testID="approvals.next" onPress={() => setIndex((i) => Math.min(items.length - 1, i + 1))} />
        </View>
      ) : null}
      {current && decisionRules(current).canSwipe ? <Text style={[font.small, { color: th.muted, textAlign: 'center', marginTop: 10, marginHorizontal: gutter }]}>{t('approvals.swipeHint')}</Text> : null}
    </Page>
  );
}

function ApprovalCard({ item, locale, onDecide }: { item: ApprovalItem; locale: Locale; onDecide: (d: ApprovalDecision, text?: string) => Promise<unknown> }) {
  const th = useTheme();
  const nav = useNavigation();
  const { width } = useWindowDimensions();
  const rules = decisionRules(item);
  const [editing, setEditing] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const dx = useRef(new Animated.Value(0)).current;
  const act = async (d: ApprovalDecision, text?: string) => {
    if (busy) return;
    setBusy(true);
    await onDecide(d, text);
    setBusy(false);
  };
  // Swipe on assistant replies: past a third of the screen (or fast), it sends or rejects.
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => rules.canSwipe && editing === null && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (_e, g) => dx.setValue(g.dx),
        onPanResponderRelease: (_e, g) => {
          const decision = swipeDecision(g.dx, g.vx, width, I18nManager.isRTL);
          Animated.spring(dx, { toValue: 0, useNativeDriver: true }).start();
          if (decision) void act(decision);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rules.canSwipe, editing, width],
  );

  let header: { name: string; caption: string };
  let body: string;
  let note: { text: string; ok: boolean } | null = null;
  switch (item.kind) {
    case 'reply':
      header = { name: item.contactName, caption: `${item.channel === 'whatsapp' ? 'WhatsApp' : 'Chat'} · ${stamp(item.createdAt)}` };
      body = item.text;
      note = item.pricesVerified && !item.blocked ? { text: t('approvals.pricesVerified'), ok: true } : { text: item.blocked ? t('approvals.blocked') : t('approvals.pricesUnverified', { issues: item.issues.map((i) => i.detail ?? i.code).join(', ') }), ok: false };
      break;
    case 'post':
      header = { name: item.title, caption: [item.createdBy, item.scheduledAt ? t('approvals.scheduled', { date: `${formatShortDate(item.scheduledAt)} ${formatTime(item.scheduledAt)}` }) : null].filter(Boolean).join(' · ') };
      body = t('approvals.networks', { list: item.networks.join(', ') || '—' });
      break;
    case 'campaign':
      header = { name: item.title, caption: [item.createdBy, item.scheduledAt ? t('approvals.scheduled', { date: formatShortDate(item.scheduledAt) }) : null].filter(Boolean).join(' · ') };
      body = item.body;
      break;
    default: {
      const p = item.payload;
      header = { name: item.type === 'cancel' ? t('dossier.cancel') : t('dossier.discount'), caption: t('approvals.requestedBy', { name: item.requestedBy ?? '—' }) };
      body =
        item.type === 'cancel'
          ? t('approvals.request.cancel', { settlement: p.settlement ? t(`cancel.settlement.${p.settlement}` as MessageKey) : '—' })
          : t('approvals.request.discount', { pct: formatPercent(p.percent ?? 0, locale), amount: formatMoney(p.amount ?? 0, locale) });
      if (p.reason) body = `${body}\n${p.reason}`;
    }
  }

  return (
    <Animated.View {...pan.panHandlers} testID={`approvals.card.${item.id}`} style={{ marginHorizontal: gutter, backgroundColor: th.plate, borderRadius: radius.lg, padding: 16, gap: 12, transform: [{ translateX: dx }] }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Avatar name={header.name} />
        <View style={{ flex: 1 }}>
          <Text style={[font.bodyStrong, { color: th.text }]} numberOfLines={2}>
            {header.name}
          </Text>
          <Text style={[font.caption, { color: th.muted }]}>{header.caption}</Text>
        </View>
      </View>
      {item.kind === 'reply' && item.incoming ? (
        <View testID={`approvals.card.${item.id}.incoming`} style={{ backgroundColor: th.plate, borderRadius: radius.sm, padding: 12, alignSelf: 'flex-start', maxWidth: '92%' }}>
          <Text style={[font.label, { color: th.textSoft, marginBottom: 6 }]}>{item.incoming.at ? t('approvals.clientWroteAt', { time: stamp(item.incoming.at) }) : t('approvals.clientWrote')}</Text>
          <Text style={[font.body, { color: th.text }]}>{item.incoming.text}</Text>
        </View>
      ) : null}
      {editing !== null ? (
        <TextInput testID="approvals.edit.input" accessibilityLabel={t('approvals.edit')} value={editing} onChangeText={setEditing} multiline style={[font.body, { minHeight: 120, backgroundColor: th.bg, color: th.text, borderRadius: radius.sm, padding: 12, textAlignVertical: 'top', textAlign: 'auto' }]} />
      ) : (
        <View style={{ backgroundColor: th.bg, borderRadius: radius.sm, padding: 12 }}>
          {item.kind === 'reply' ? <Text style={[font.label, { color: th.blue, marginBottom: 6 }]}>{t('conversation.suggestion')}</Text> : null}
          <Text testID={`approvals.card.${item.id}.body`} style={[font.body, { color: th.text }]}>
            {body}
          </Text>
        </View>
      )}
      {note ? <Text style={[font.small, { color: note.ok ? th.green : th.amber }]}>{note.text}</Text> : null}
      {item.kind === 'reply' ? <LinkButton title={t('approvals.openConversation')} testID="approvals.card.conversation" onPress={() => (nav.navigate as (n: string, p: object) => void)('Conversation', { id: item.conversationId })} /> : null}
      {rejecting ? (
        <View style={{ gap: 8 }}>
          <TextInput testID="approvals.reject.reason" accessibilityLabel={t('approvals.reasonPlaceholder')} placeholder={t('approvals.reasonPlaceholder')} placeholderTextColor={th.muted} value={reason} onChangeText={setReason} style={[font.body, { minHeight: 44, backgroundColor: th.bg, color: th.text, borderRadius: radius.sm, paddingHorizontal: 12, textAlign: 'auto' }]} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button title={t('common.cancel')} variant="tonal" testID="approvals.reject.cancel" onPress={() => setRejecting(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title={t('approvals.reject')}
                testID="approvals.reject.confirm"
                loading={busy}
                onPress={() => {
                  if (rules.reasonRequired && !reason.trim()) return toast(t('approvals.reasonRequired'), { tone: 'error' });
                  void act('reject', reason.trim() || undefined);
                }}
              />
            </View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button title={t('approvals.reject')} variant="tonal" testID="approvals.action.reject" onPress={() => (rules.reasonRequired ? setRejecting(true) : void act('reject'))} />
          </View>
          {rules.canEdit && editing === null ? (
            <View style={{ flex: 1 }}>
              <Button title={t('approvals.edit')} variant="tonal" testID="approvals.action.edit" onPress={() => setEditing(item.kind === 'reply' ? item.text : '')} />
            </View>
          ) : null}
          <View style={{ flex: 1 }}>
            <Button
              title={item.kind === 'reply' ? t('approvals.send') : t('approvals.approve')}
              testID="approvals.action.approve"
              loading={busy}
              onPress={() => void (editing !== null ? act('edit', editing) : act('approve'))}
            />
          </View>
        </View>
      )}
    </Animated.View>
  );
}
