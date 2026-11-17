import { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { keys } from '@/api/endpoints';
import { endpoints2 } from '@/api/endpoints2';
import { useMarkOpened, useProspect, useRoles } from '@/api/queries';
import { useChatOverview } from '@/api/queries2';
import type { LostReason, ProspectDetail, ProspectPatch } from '@/api/types';
import { Sheet, toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, EmptyState, ErrorState, errorMessage, Group, IconButton, LinkButton, Page, Pill, Row, SectionLabel, SkeletonRows, TextArea } from '@/components/ui';
import { formatDayMonth, formatMoney, formatShortDate, formatTime, parseAmount } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { can } from '@/lib/permissions';
import { formatPhone, whatsappDigits } from '@/lib/phone';
import { useSession } from '@/lib/session';
import { font, gutter, useTheme } from '@/theme';
import { sourceLabel } from '../dossiers/DossierRow';

const REASONS: LostReason[] = ['prix', 'dates', 'concurrence', 'sans_reponse', 'autre'];

/** Callback presets: in an hour, tonight 18:00, tomorrow 10:00 (local time). */
export function callbackPresets(now: Date = new Date()) {
  const inHour = new Date(now.getTime() + 3_600_000);
  const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0);
  return [
    { key: 'in1h', at: inHour },
    ...(tonight.getTime() > now.getTime() + 15 * 60_000 ? [{ key: 'tonight', at: tonight }] : []),
    { key: 'tomorrow', at: tomorrow },
  ] as { key: 'in1h' | 'tonight' | 'tomorrow'; at: Date }[];
}

/**
 * Prospect (spec M4, mockup Prospect): the request, call / WhatsApp / e-mail, a callback, the
 * notes, who follows it, the matching trips, « Perdu » with a reason and « Créer le devis ».
 * Opening it marks it opened for the team (E-03).
 */
export function ProspectScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const session = useSession();
  const { id } = useRoute().params as { id: string };
  const q = useProspect(id);
  const team = useChatOverview(can(roles, 'viewTeam'));
  const markOpened = useMarkOpened();
  const opened = useRef(false);
  const [note, setNote] = useState('');
  const [callback, setCallback] = useState(false);
  const [lost, setLost] = useState<LostReason | null>(null);
  const [losing, setLosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = q.data;
  const editable = can(roles, 'manageProspects');

  useEffect(() => {
    if (p?.isNew && !opened.current) {
      opened.current = true;
      void markOpened({ id: p.id, kind: 'prospect', isNew: true });
    }
  }, [p, markOpened]);

  const patch = async (body: ProspectPatch, done: string) => {
    setBusy(true);
    try {
      const next = await endpoints2.patchProspect(id, body);
      qc.setQueryData<ProspectDetail>(keys.prospect(id), (old) => ({ ...(old as ProspectDetail), ...next }));
      void qc.invalidateQueries({ queryKey: keys.dossiersAll });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(done);
      return true;
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if ((q.error as { kind?: string } | null)?.kind === 'not_found') {
    return (
      <Page testID="prospect.screen">
        <EmptyState title={t('prospect.notFound')} testID="prospect.notFound" />
      </Page>
    );
  }
  const wa = whatsappDigits(p?.phone);
  const r = p?.request;
  const budget = r?.budget ? parseAmount(r.budget) : NaN;
  const assignee = p?.assignedTo ? (team.data?.team.find((m) => m.id === p.assignedTo)?.name ?? (p.assignedTo === session?.user.id ? session.user.name : null)) : null;

  return (
    <Page
      testID="prospect.screen"
      eyebrow={p ? t('prospect.kicker', { source: sourceLabel(p.source) }) : undefined}
      title={p?.name}
      footer={
        p && editable && !p.lost ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button title={t('prospect.lost')} variant="tonal" testID="prospect.footer.lost" onPress={() => setLosing(true)} />
            </View>
            <View style={{ flex: 1.4 }}>
              <Button title={t('prospect.createQuote')} testID="prospect.footer.quote" onPress={() => (nav.navigate as (n: string, p: object) => void)('Quote', { prospectId: p.id, packageId: p.suggestions[0]?.packageId, clientName: p.name, phone: p.phone, email: p.email })} />
            </View>
          </View>
        ) : undefined
      }
    >
      {!p ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="prospect.error" /> : <SkeletonRows count={4} avatar={false} testID="prospect.loading" />
      ) : (
        <>
          {p.lost ? (
            <View style={{ marginHorizontal: gutter, marginBottom: 12, flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <Pill label={t('prospect.lostPill', { reason: t(`prospect.lostReason.${p.lost.reason}` as MessageKey) })} tone="red" testID="prospect.lostPill" />
              {editable ? <LinkButton title={t('prospect.reopen')} testID="prospect.reopen" onPress={() => void patch({ lost: null }, t('prospect.reopen'))} /> : null}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, marginHorizontal: gutter, marginBottom: 18 }}>
            {p.phone ? <IconButton name="phone" label={t('common.call')} testID="prospect.action.call" onPress={() => void Linking.openURL(`tel:${p.phone}`)} /> : null}
            {wa ? <IconButton name="whatsapp" tone="ink" label={t('common.whatsapp')} testID="prospect.action.whatsapp" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} /> : null}
            {p.email ? <IconButton name="inbox" label={t('common.email')} testID="prospect.action.email" onPress={() => void Linking.openURL(`mailto:${p.email}`)} /> : null}
            {editable ? <IconButton name="clock" label={t('prospect.callback')} testID="prospect.action.callback" onPress={() => setCallback(true)} /> : null}
          </View>
          {p.callbackAt ? <Text testID="prospect.callbackAt" style={[font.captionMedium, { color: th.amber, marginHorizontal: gutter + 4, marginTop: -8, marginBottom: 14 }]}>{t('prospect.callbackSet', { date: formatShortDate(p.callbackAt), time: formatTime(p.callbackAt) })}</Text> : null}

          {losing ? (
            <View testID="prospect.lostForm" style={{ marginHorizontal: gutter, marginBottom: 14, gap: 10 }}>
              <Text style={[font.bodyStrong, { color: th.text }]}>{t('prospect.lostTitle')}</Text>
              <ChoiceChips label={t('prospect.lostTitle')} testID="prospect.lostReason" value={lost} onChange={setLost} options={REASONS.map((k) => ({ key: k, label: t(`prospect.lostReason.${k}` as MessageKey) }))} />
              {lost ? (
                <ConfirmCard
                  testID="prospect.lostConfirm"
                  danger
                  title={t('prospect.lostConfirm')}
                  confirm={t('prospect.lostConfirm')}
                  loading={busy}
                  onCancel={() => {
                    setLosing(false);
                    setLost(null);
                  }}
                  onConfirm={() => void patch({ lost: { reason: lost } }, t('prospect.lostSaved')).then((ok) => ok && setLosing(false))}
                />
              ) : null}
            </View>
          ) : null}

          <SectionLabel label={t('prospect.request')} />
          <Group testID="prospect.request">
            {r?.destination ? <Row testID="prospect.request.destination" title={r.destination} caption={t('prospect.destination')} /> : null}
            {r?.dates ? <Row testID="prospect.request.dates" title={r.dates} caption={t('prospect.dates')} /> : null}
            {r?.pax ? <Row testID="prospect.request.pax" title={t('common.pax', { count: r.pax })} caption={t('prospect.pax')} /> : null}
            {Number.isFinite(budget) ? <Row testID="prospect.request.budget" title={`≈ ${formatMoney(budget, locale)}`} caption={t('prospect.budget')} /> : null}
            {p.phone ? <Row testID="prospect.request.phone" title={formatPhone(p.phone)} caption={p.email} /> : null}
            {r?.message ? <Row testID="prospect.request.message" title={r.message} caption={t('prospect.message')} last /> : null}
          </Group>

          <SectionLabel label={t('prospect.assign')} />
          <Group testID="prospect.assign">
            <Row
              testID="prospect.assign.current"
              title={assignee ? t('prospect.assignedTo', { name: assignee }) : t('prospect.unassigned')}
              trailing={editable && p.assignedTo !== session?.user.id ? <LinkButton title={t('prospect.assignMe')} testID="prospect.assign.me" onPress={() => void patch({ assignedTo: session?.user.id ?? null }, t('prospect.assigned'))} /> : null}
              last={!can(roles, 'viewTeam')}
            />
            {can(roles, 'viewTeam')
              ? (team.data?.team ?? [])
                  .filter((m) => m.id !== p.assignedTo && m.id !== session?.user.id)
                  .map((m, i, arr) => <Row key={m.id} testID={`prospect.assign.${m.id}`} title={m.name} onPress={() => void patch({ assignedTo: m.id }, t('prospect.assigned'))} last={i === arr.length - 1} />)
              : null}
          </Group>

          {p.suggestions.length ? (
            <>
              <SectionLabel label={t('prospect.matching')} />
              <Group testID="prospect.suggestions">
                {p.suggestions.map((s, i) => (
                  <Row
                    key={s.packageId}
                    testID={`prospect.suggestion.${s.packageId}`}
                    title={s.title}
                    caption={s.fromPrice ? t('prospect.from', { amount: formatMoney(s.fromPrice, locale), date: s.nextDeparture ? formatDayMonth(s.nextDeparture, locale) : '—' }) : null}
                    onPress={editable ? () => (nav.navigate as (n: string, p: object) => void)('Quote', { prospectId: p.id, packageId: s.packageId, clientName: p.name, phone: p.phone, email: p.email }) : undefined}
                    last={i === p.suggestions.length - 1}
                  />
                ))}
              </Group>
            </>
          ) : null}

          {p.quotes.length ? (
            <>
              <SectionLabel label={t('prospect.quotes')} />
              <Group testID="prospect.quotes">
                {p.quotes.map((qq, i) => (
                  <Row key={qq.id} testID={`prospect.quote.${qq.id}`} title={formatMoney(qq.total, locale)} caption={qq.sentAt ? t('prospect.quoteLine', { amount: qq.channel ?? '', date: formatShortDate(qq.sentAt) }) : t('prospect.quoteNotSent')} last={i === p.quotes.length - 1} />
                ))}
              </Group>
            </>
          ) : null}

          <SectionLabel label={t('prospect.notes')} />
          <View testID="prospect.notes" style={{ marginHorizontal: gutter, gap: 8, marginBottom: 12 }}>
            {p.notes.length ? (
              p.notes.map((n, i) => (
                <Text key={i} style={[font.caption, { color: th.textSoft }]}>
                  {n.text}
                  {[n.author, n.at ? formatShortDate(n.at) : null].filter(Boolean).length ? ` · ${[n.author, n.at ? formatShortDate(n.at) : null].filter(Boolean).join(' · ')}` : ''}
                </Text>
              ))
            ) : (
              <Text style={[font.caption, { color: th.muted }]}>{t('prospect.noNotes')}</Text>
            )}
            {editable ? (
              <>
                <TextArea label={t('prospect.notePlaceholder')} testID="prospect.note.input" value={note} onChangeText={setNote} />
                <Button title={t('prospect.addNote')} variant="tonal" testID="prospect.note.save" disabled={!note.trim()} loading={busy} onPress={() => void patch({ notes: note.trim() }, t('prospect.noteSaved')).then((ok) => ok && setNote(''))} />
              </>
            ) : null}
          </View>
        </>
      )}
      <Sheet open={callback} onClose={() => setCallback(false)} testID="prospect.callback" label={t('prospect.callback')}>
        <Text style={[font.title, { color: th.text, marginBottom: 12 }]}>{t('prospect.callback')}</Text>
        <Group style={{ marginHorizontal: 0 }}>
          {callbackPresets().map((c) => (
            <Row
              key={c.key}
              testID={`prospect.callback.${c.key}`}
              title={t(c.key === 'in1h' ? 'prospect.callbackIn1h' : c.key === 'tonight' ? 'prospect.callbackTonight' : 'prospect.callbackTomorrow')}
              caption={`${formatShortDate(c.at)} ${formatTime(c.at)}`}
              onPress={() => void patch({ callbackAt: c.at.toISOString() }, t('prospect.callbackSaved')).then(() => setCallback(false))}
            />
          ))}
          {p?.callbackAt ? <Row testID="prospect.callback.clear" title={t('prospect.callbackClear')} onPress={() => void patch({ callbackAt: null }, t('prospect.callbackSaved')).then(() => setCallback(false))} last /> : null}
        </Group>
      </Sheet>
    </Page>
  );
}
