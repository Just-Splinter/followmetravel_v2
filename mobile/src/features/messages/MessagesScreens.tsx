import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { ApiError } from '@/api/client';
import { endpoints2, keys2 } from '@/api/endpoints2';
import { useChatOverview, useConversation, useConversations } from '@/api/queries2';
import type { ChatMessage, ConversationSummary } from '@/api/types';
import { DOCK_SPACE } from '@/components/Dock';
import { Icon } from '@/components/Icon';
import { Sheet, toast } from '@/components/Sheet';
import { Avatar, Button, EmptyState, ErrorState, errorMessage, IconButton, LinkButton, Masthead, Pill, Row, Segmented, SkeletonRows, Tap } from '@/components/ui';
import { allowedTemplates, conversationStatus, filterConversations, needsAnswer, windowState, type ConversationFilter } from '@/lib/chat';
import { formatStamp, formatTime } from '@/lib/format';
import { t, useLocale } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { whatsappDigits } from '@/lib/phone';
import { font, fontFamily, gutter, radius, useTheme } from '@/theme';

const stamp = (iso: string | null) => (iso ? formatStamp(iso, new Date(), { minutes: (count) => t('common.minutes', { count }), yesterday: (time) => t('common.yesterdayAt', { time }) }) : '');

/**
 * Messages (spec M11, mockup Messages): WhatsApp and the site chat in one list (existing routes
 * of the web inbox), filters « à répondre / à moi / toutes ».
 */
export function MessagesTab() {
  useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const session = useSession();
  const [filter, setFilter] = useState<ConversationFilter>('toAnswer');
  const all = useConversations(filter === 'mine' ? 'mine' : 'all');
  const list = useMemo(() => filterConversations(all.data?.conversations ?? [], filter, session?.user.id ?? null), [all.data, filter, session?.user.id]);
  const toAnswer = (all.data?.conversations ?? []).filter(needsAnswer).length;
  const [refreshing, setRefreshing] = useState(false);
  const header = (
    <View>
      <Masthead
        testID="messages.header"
        kicker={t('messages.kicker')}
        title={t('messages.title')}
        count={toAnswer || null}
        right={<LinkButton title={t('messages.approvals')} testID="messages.header.approvals" onPress={() => nav.navigate('Approvals' as never)} />}
      />
      <View style={{ marginHorizontal: gutter, marginBottom: 14 }}>
        <Segmented
          label={t('messages.filter')}
          testID="messages.filter"
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'toAnswer', label: t('messages.filter.toAnswer', { count: toAnswer }) },
            { key: 'mine', label: t('messages.filter.mine') },
            { key: 'all', label: t('messages.filter.all') },
          ]}
        />
      </View>
    </View>
  );
  const empty = all.isPending ? (
    <SkeletonRows count={4} testID="messages.loading" />
  ) : all.error && !all.data ? (
    <ErrorState error={all.error} onRetry={() => void all.refetch()} testID="messages.error" />
  ) : (
    <EmptyState title={t('messages.empty')} body={t('messages.emptyBody')} testID="messages.empty" />
  );
  return (
    <View testID="messages.screen" style={{ flex: 1, backgroundColor: th.bg }}>
      <FlashList
        testID="messages.list"
        data={list}
        keyExtractor={(c) => c.id}
        renderItem={({ item, index }) => (
          <View style={{ marginHorizontal: gutter, backgroundColor: th.plate, borderTopLeftRadius: index === 0 ? 18 : 0, borderTopRightRadius: index === 0 ? 18 : 0, borderBottomLeftRadius: index === list.length - 1 ? 18 : 0, borderBottomRightRadius: index === list.length - 1 ? 18 : 0, overflow: 'hidden' }}>
            <ConversationRow c={item} last={index === list.length - 1} onPress={() => (nav.navigate as (n: string, p: object) => void)('Conversation', { id: item.id })} />
          </View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={th.brand}
            onRefresh={async () => {
              setRefreshing(true);
              await all.refetch().catch(() => undefined);
              setRefreshing(false);
            }}
          />
        }
        contentContainerStyle={{ paddingBottom: DOCK_SPACE }}
      />
    </View>
  );
}

const ConversationRow = memo(function ConversationRow({ c, last, onPress }: { c: ConversationSummary; last: boolean; onPress: () => void }) {
  const th = useTheme();
  const status = conversationStatus(c);
  const statusColor = status === 'suggestion' ? th.blue : status === 'handoff' ? th.amber : th.muted;
  return (
    <Row
      testID={`messages.row.${c.id}`}
      title={c.name}
      label={[c.name, c.lastBody, status !== 'none' ? t(`messages.status.${status}`) : null].filter(Boolean).join(', ')}
      highlight={needsAnswer(c)}
      leading={<Avatar name={c.name} />}
      titleNode={
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <Text style={[font.bodyMedium, { color: th.text, flex: 1 }]} numberOfLines={1}>
            {c.name}
          </Text>
          <Text style={[font.small, { color: th.muted }]}>{stamp(c.lastMessageAt)}</Text>
        </View>
      }
      caption={c.lastBody}
      trailing={status !== 'none' ? <Pill label={t(`messages.status.${status}`)} tone={status === 'suggestion' ? 'blue' : status === 'handoff' ? 'amber' : 'inset'} /> : null}
      onPress={onPress}
      last={last}
    />
  );
  void statusColor;
});

/** One conversation: the thread, the assistant's suggestion, the reply box or the templates. */
export function ConversationScreen() {
  useLocale();
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const nav = useNavigation();
  const qc = useQueryClient();
  const { id } = useRoute().params as { id: string };
  const q = useConversation(id);
  const overview = useChatOverview();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [templates, setTemplates] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  const d = q.data;
  const conv = d?.conversation;
  const win = conv ? windowState({ channel: conv.channel, windowOpen: conv.windowOpen, cswExpiresAt: conv.cswExpiresAt }) : null;

  useEffect(() => {
    void endpoints2.updateConversation(id, { read: true }).catch(() => undefined);
  }, [id]);

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: keys2.conversation(id) }), qc.invalidateQueries({ queryKey: keys2.conversationsAll })]);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(done);
      await refresh();
      return true;
    } catch (e) {
      const closed = e instanceof ApiError && (e.code === 'wa_window_closed' || e.body.type === 'wa_window_closed');
      toast(closed ? t('conversation.windowError') : (errorMessage(e) ?? t('error.generic')), { tone: 'error' });
      if (closed) await refresh();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    if (await run(() => endpoints2.reply(id, body), t('conversation.sent'))) setText('');
  };
  const allowed = allowedTemplates(overview.data?.templates ?? [], d?.contact ? { marketingStatus: d.contact.marketing.status, utilityOptIn: d.contact.utility.optIn } : null);
  const wa = whatsappDigits(d?.contact?.phone);

  if (!d) {
    return (
      <View testID="conversation.screen" style={{ flex: 1, backgroundColor: th.bg, paddingTop: insets.top + 6 }}>
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          <IconButton name="back" label={t('common.back')} testID="conversation.header.back" onPress={() => nav.goBack()} />
        </View>
        {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="conversation.error" /> : <SkeletonRows count={4} testID="conversation.loading" />}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView testID="conversation.screen" behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: th.bg }}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconButton name="back" label={t('common.back')} testID="conversation.header.back" onPress={() => nav.goBack()} />
        <View style={{ flex: 1 }}>
          <Text style={[font.subtitle, { color: th.text }]} numberOfLines={1} accessibilityRole="header">
            {d.contact?.name ?? '—'}
          </Text>
          <Text style={[font.small, { color: th.muted }]}>{conv!.channel === 'whatsapp' ? 'WhatsApp' : 'Chat'}</Text>
        </View>
        {wa ? <IconButton name="phone" label={t('dossier.call')} testID="conversation.header.call" onPress={() => void Linking.openURL(`tel:${d.contact!.phone}`)} /> : null}
        {d.contact?.clientId ? <IconButton name="user" label={t('conversation.client')} testID="conversation.header.client" onPress={() => (nav.navigate as (n: string, p: object) => void)('Client', { id: d.contact!.clientId })} /> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: gutter, paddingBottom: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {conv!.owner === 'agent' ? (
          <LinkButton title={t('conversation.takeover')} testID="conversation.header.takeover" onPress={() => void run(() => endpoints2.updateConversation(id, { action: 'takeover' }), t('conversation.takenOver'))} />
        ) : (
          <LinkButton title={t('conversation.handback')} testID="conversation.header.handback" onPress={() => void run(() => endpoints2.updateConversation(id, { action: 'handback' }), t('conversation.handedBack'))} />
        )}
      </View>
      {win && conv!.channel === 'whatsapp' ? (
        <View testID={win.open ? 'conversation.window.open' : 'conversation.window.closed'} style={{ marginHorizontal: gutter, marginBottom: 8, padding: 10, borderRadius: radius.sm, backgroundColor: win.open ? th.greenSoft : th.amberSoft }}>
          <Text style={[font.small, { color: win.open ? th.green : th.amber }]}>
            {win.open ? t('conversation.window.open', { time: win.minutesLeft !== null && win.minutesLeft < 120 ? t('common.minutes', { count: win.minutesLeft }) : `${Math.floor((win.minutesLeft ?? 0) / 60)} h` }) : t('conversation.window.closed')}
          </Text>
        </View>
      ) : null}
      <ScrollView ref={scroll} testID="conversation.thread" contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 16, gap: 8 }} onContentSizeChange={() => scroll.current?.scrollToEnd?.({ animated: false })}>
        {d.messages.map((m) => (
          <Bubble key={m.id} m={m} />
        ))}
        {d.suggestion && d.suggestion.proposedReply ? (
          <View testID="conversation.suggestion" style={{ backgroundColor: th.blueSoft, borderRadius: radius.md, padding: 14, gap: 10 }}>
            <Text style={[font.label, { color: th.blue }]}>{t('conversation.suggestion')}</Text>
            {editing !== null ? (
              <TextInput testID="conversation.suggestion.input" accessibilityLabel={t('approvals.edit')} value={editing} onChangeText={setEditing} multiline style={[font.body, { color: th.text, backgroundColor: th.bg, borderRadius: radius.sm, padding: 10, minHeight: 80, textAlign: 'auto' }]} />
            ) : (
              <Text style={[font.body, { color: th.text }]}>{d.suggestion.proposedReply}</Text>
            )}
            <Text style={[font.small, { color: d.suggestion.validator.ok ? th.green : th.amber }]}>
              {d.suggestion.validator.ok ? t('approvals.pricesVerified') : t('approvals.pricesUnverified', { issues: d.suggestion.validator.issues.map((i) => i.detail).join(', ') })}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button title={t('approvals.reject')} variant="tonal" testID="conversation.suggestion.reject" onPress={() => void run(() => endpoints2.rejectRun(d.suggestion!.id), t('approvals.rejected'))} />
              </View>
              {editing === null ? (
                <View style={{ flex: 1 }}>
                  <Button title={t('approvals.edit')} variant="tonal" testID="conversation.suggestion.edit" onPress={() => setEditing(d.suggestion!.proposedReply ?? '')} />
                </View>
              ) : null}
              <View style={{ flex: 1 }}>
                <Button
                  title={t('approvals.send')}
                  testID="conversation.suggestion.send"
                  loading={busy}
                  onPress={() => void run(() => endpoints2.approveRun(d.suggestion!.id, editing ?? undefined), t('approvals.sent')).then((ok) => ok && setEditing(null))}
                />
              </View>
            </View>
          </View>
        ) : null}
      </ScrollView>
      <View style={{ paddingHorizontal: gutter, paddingTop: 8, paddingBottom: insets.bottom + 10, borderTopWidth: 1, borderTopColor: th.hairline, backgroundColor: th.bg }}>
        {win?.open !== false ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <TextInput testID="conversation.composer.input" accessibilityLabel={t('conversation.placeholder')} placeholder={t('conversation.placeholder')} placeholderTextColor={th.muted} value={text} onChangeText={setText} multiline style={[font.body, { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, backgroundColor: th.plate, color: th.text, paddingHorizontal: 16, paddingVertical: 10, textAlign: 'auto' }]} />
            <Tap label={t('conversation.sendLabel')} testID="conversation.composer.send" disabled={busy || !text.trim()} onPress={() => void send()} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: th.ink, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="chevron" size={20} color={th.onInk} />
            </Tap>
          </View>
        ) : (
          <Button title={t('conversation.template')} icon="doc" testID="conversation.composer.template" onPress={() => setTemplates(true)} />
        )}
      </View>
      <Sheet open={templates} onClose={() => setTemplates(false)} testID="conversation.templates" label={t('conversation.templates')}>
        <Text style={[font.title, { color: th.text, marginBottom: 12 }]}>{t('conversation.templates')}</Text>
        {allowed.length === 0 ? (
          <Text testID="conversation.templates.empty" style={[font.body, { color: th.muted }]}>
            {t('conversation.noTemplate')}
          </Text>
        ) : (
          allowed.map((tpl) => (
            <Tap
              key={`${tpl.name}-${tpl.language}`}
              testID={`conversation.template.${tpl.name}`}
              label={tpl.name}
              onPress={() => void run(() => endpoints2.sendTemplate(id, tpl.name, tpl.language), t('conversation.templateSent')).then(() => setTemplates(false))}
              style={{ marginBottom: 8 }}
            >
              <View style={{ backgroundColor: th.plate, borderRadius: radius.sm, padding: 14, gap: 4 }}>
                <Text style={[font.bodyStrong, { color: th.text }]}>{tpl.name}</Text>
                <Text style={[font.caption, { color: th.muted }]} numberOfLines={3}>
                  {tpl.body}
                </Text>
              </View>
            </Tap>
          ))
        )}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const Bubble = memo(function Bubble({ m }: { m: ChatMessage }) {
  const th = useTheme();
  const mine = m.direction === 'out';
  const note = m.direction === 'note';
  const bg = note ? th.amberSoft : mine ? th.ink : th.plate;
  const fg = note ? th.text : mine ? th.onInk : th.text;
  return (
    <View testID={`conversation.message.${m.id}`} style={{ alignSelf: note ? 'stretch' : mine ? 'flex-end' : 'flex-start', maxWidth: note ? '100%' : '82%', backgroundColor: bg, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, gap: 4 }}>
      {note ? <Text style={[font.label, { color: th.amber }]}>{t('conversation.note')}</Text> : null}
      <Text style={[font.body, { color: fg }]}>{m.body ?? m.transcript ?? (m.templateName ? `[${m.templateName}]` : m.mediaType ?? '')}</Text>
      <Text style={[font.small, { fontFamily: fontFamily.regular, color: mine ? th.onInkSoft : th.muted, textAlign: 'right' }]}>{[m.author, formatTime(m.at)].filter(Boolean).join(' · ')}</Text>
    </View>
  );
});
