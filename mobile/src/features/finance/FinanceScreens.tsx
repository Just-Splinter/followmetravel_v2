import { lazy, Suspense, useState } from 'react';
import { RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { endpoints } from '@/api/endpoints';
import { endpoints2 } from '@/api/endpoints2';
import { endpoints3, keys3 } from '@/api/endpoints3';
import { useRoles } from '@/api/queries';
import { useChatOverview } from '@/api/queries2';
import { useCash, useCredits, useProfitability, useTeam } from '@/api/queries3';
import type { PaymentMethod } from '@/api/types';
import { DOCK_SPACE } from '@/components/Dock';
import { Sheet, toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, EmptyState, ErrorState, errorMessage, Figure, Group, LinkButton, Masthead, Page, Pill, ProgressBar, Row, SectionLabel, Segmented, SkeletonBlock, SkeletonRows, SumLine } from '@/components/ui';
import { downloadAndShare, exportFileName, openPrivateFile } from '@/lib/files';
import { formatDayMonth, formatLongDay, formatMoney, formatPercent, formatShortDate, formatTime, isoDay, parseAmount, ratio } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { newClientRef } from '@/lib/offline';
import { cashGap, lastMonths, marginTone, shiftDay } from '@/lib/ops';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme } from '@/theme';

const ReceiptCamera = lazy(() => import('../payments/ReceiptCamera'));
const METHODS: PaymentMethod[] = ['cash', 'transfer', 'card', 'cheque'];

/**
 * Caisse du jour (spec M6 lot 4, mockup Caisse): takings by method, payments, expenses (photo of
 * the ticket, idempotent), expected vs counted cash, closing (then 409 cash_closed for the day),
 * reopening by the manager, refunds due, the monthly export for the accountant and the credits.
 * Agents see their own cash; manager and accounting see the agency's.
 */
export function CashScreen({ asTab = false }: { asTab?: boolean }) {
  const locale = useLocale();
  const th = useTheme();
  const qc = useQueryClient();
  const roles = useRoles();
  const agencyWide = can(roles, 'viewAgencyTakings');
  const admin = can(roles, 'viewAgencyMoney');
  const [date, setDate] = useState(isoDay());
  const q = useCash(date, null);
  const credits = useCredits('open', agencyWide);
  const [expense, setExpense] = useState<{ label: string; amount: string; method: PaymentMethod; receipt: string | null } | null>(null);
  const [camera, setCamera] = useState(false);
  const [closing, setClosing] = useState<{ counted: string; note: string; confirm: boolean } | null>(null);
  const [reopen, setReopen] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<{ dossierId: string; method: PaymentMethod } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const d = q.data;
  const refresh = () => qc.invalidateQueries({ queryKey: keys3.cashAll });
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(done);
      await refresh();
      return true;
    } catch (e) {
      const closed = (e as { code?: string; body?: { type?: string } }).code === 'cash_closed' || (e as { body?: { type?: string } }).body?.type === 'cash_closed';
      toast(closed ? t('cash.closedError') : (errorMessage(e) ?? t('error.generic')), { tone: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveExpense = async () => {
    if (!expense) return;
    const amount = parseAmount(expense.amount);
    if (!expense.label.trim() || !(amount > 0)) return toast(t('cash.expenseInvalid'), { tone: 'error' });
    await run(async () => {
      let receiptFileId: string | null = null;
      if (expense.receipt) {
        const form = new FormData();
        form.append('file', { uri: expense.receipt, name: 'ticket.jpg', type: 'image/jpeg' } as unknown as Blob);
        form.append('purpose', 'expense_receipt');
        receiptFileId = (await endpoints.uploadFile(form)).id;
        await FileSystem.deleteAsync(expense.receipt, { idempotent: true }).catch(() => undefined);
      }
      await endpoints3.addExpense({ label: expense.label.trim(), amount, method: expense.method, receiptFileId, date }, newClientRef());
    }, t('cash.expenseSaved')).then((ok) => ok && setExpense(null));
  };
  const counted = closing ? parseAmount(closing.counted) : NaN;
  const gap = d && Number.isFinite(counted) ? cashGap(d.expectedCash, counted) : null;
  const closed = !!d?.closedAt;

  const body = !d ? (
    q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="cash.error" /> : (
      <>
        <SkeletonBlock height={120} dark />
        <SkeletonRows count={3} avatar={false} testID="cash.loading" />
      </>
    )
  ) : (
    <>
      <View testID="cash.summary" style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.hero, borderRadius: radius.lg, padding: 20 }}>
        <Text style={[font.label, { color: th.onHeroSoft }]}>{t('cash.collected')}</Text>
        <Text style={[font.figureLg, { color: th.onHero, marginTop: 8 }]}>{formatMoney(d.collected, locale)}</Text>
        <View style={{ flexDirection: 'row', marginTop: 14, gap: 8 }}>
          {METHODS.map((m) => (
            <View key={m} style={{ flex: 1 }} testID={`cash.method.${m}`}>
              <Text style={[font.figure, { fontSize: 15, color: th.onHero }]}>{formatMoney(d.byMethod[m] ?? 0, locale).replace(/ (DH|درهم)$/, '')}</Text>
              <Text style={[font.small, { color: th.onHeroSoft }]}>{t(`collect.method.${m}` as MessageKey)}</Text>
            </View>
          ))}
        </View>
      </View>
      {d.creditsApplied ? <Text testID="cash.creditsApplied" style={[font.caption, { color: th.textSoft, marginHorizontal: gutter + 4, marginTop: -8, marginBottom: 12 }]}>{t('credit.appliedToday', { amount: formatMoney(d.creditsApplied, locale) })}</Text> : null}
      {closed ? <View style={{ marginHorizontal: gutter, marginBottom: 12 }}><Pill label={t('cash.closedAt', { time: formatTime(d.closedAt!) })} tone="green" testID="cash.closed" /></View> : null}

      <SectionLabel label={t('cash.payments', { count: d.payments.length })} />
      {d.payments.length ? (
        <Group testID="cash.payments">
          {d.payments.map((p, i) => (
            <Row key={p.id} testID={`cash.payment.${p.id}`} title={p.client} caption={[t(`collect.method.${p.method}` as MessageKey), p.by, p.at ? formatTime(p.at) : null].filter(Boolean).join(' · ')} trailing={<Figure>{formatMoney(p.amount, locale)}</Figure>} last={i === d.payments.length - 1} />
          ))}
        </Group>
      ) : (
        <EmptyState title={t('cash.noPayment')} testID="cash.payments.empty" />
      )}

      <SectionLabel label={t('cash.expenses', { count: d.expenses.length })} action={closed ? undefined : { title: t('cash.addExpense'), testID: 'cash.expense.new', onPress: () => setExpense({ label: '', amount: '', method: 'cash', receipt: null }) }} />
      {d.expenses.length ? (
        <Group testID="cash.expenses">
          {d.expenses.map((e, i) => (
            <Row key={e.id} testID={`cash.expense.${e.id}`} title={e.label} caption={[t(`collect.method.${e.method}` as MessageKey), e.by, e.kind === 'refund' ? t('cash.refund') : null].filter(Boolean).join(' · ')} trailing={<View style={{ alignItems: 'flex-end', gap: 4 }}><Figure style={{ color: th.red }}>{`− ${formatMoney(e.amount, locale)}`}</Figure>{e.receiptFileId ? <LinkButton title={t('cash.ticket')} testID={`cash.expense.${e.id}.ticket`} onPress={() => void openPrivateFile(e.receiptFileId!).catch((x) => toast(errorMessage(x) ?? t('error.generic'), { tone: 'error' }))} /> : null}</View>} last={i === d.expenses.length - 1} />
          ))}
        </Group>
      ) : null}

      <Text testID="cash.expected" style={[font.caption, { color: th.textSoft, marginHorizontal: gutter + 4, marginBottom: 14 }]}>
        {t('cash.expectedLine', { amount: formatMoney(d.expectedCash, locale) })}
        {d.countedCash !== null ? ` · ${t('cash.countedLine', { amount: formatMoney(d.countedCash, locale), gap: formatMoney(d.gap ?? 0, locale) })}` : ''}
      </Text>

      {agencyWide && d.refundsDue.length ? (
        <>
          <SectionLabel label={t('cash.refundsDue')} />
          <Group testID="cash.refunds">
            {d.refundsDue.map((r, i) => (
              <Row key={r.dossierId} testID={`cash.refund.${r.dossierId}`} title={r.client} caption={r.ref} trailing={<View style={{ alignItems: 'flex-end', gap: 4 }}><Figure>{formatMoney(r.amount, locale)}</Figure><LinkButton title={t('cash.pay')} testID={`cash.refund.${r.dossierId}.pay`} onPress={() => setRefunding({ dossierId: r.dossierId, method: 'transfer' })} /></View>} last={i === d.refundsDue.length - 1} />
            ))}
          </Group>
          {refunding ? (
            <View style={{ marginHorizontal: gutter, marginBottom: 14, gap: 8 }}>
              <Segmented label={t('collect.method')} testID="cash.refund.method" value={refunding.method} onChange={(method) => setRefunding({ ...refunding, method })} options={METHODS.map((m) => ({ key: m, label: t(`collect.method.${m}` as MessageKey) }))} />
              <ConfirmCard testID="cash.refund.confirm" title={t('cash.refundTitle')} confirm={t('cash.pay')} loading={busy} onCancel={() => setRefunding(null)} onConfirm={() => void run(() => endpoints3.refund(refunding.dossierId, { method: refunding.method, date }, newClientRef()), t('cash.refundDone')).then((ok) => ok && setRefunding(null))} />
            </View>
          ) : null}
        </>
      ) : null}

      {agencyWide ? (
        <>
          <SectionLabel label={t('cash.accounting')} />
          <Group testID="cash.accounting">
            {lastMonths(new Date(`${date}T12:00:00`), 2).map((m, i) => (
              <Row key={m} testID={`cash.export.${m}`} title={t('cash.exportMonth', { month: formatDayMonth(`${m}-01`, locale).replace(/^1\s/, '') })} caption={t('cash.exportHint')} trailing={<LinkButton title={t('cash.export')} testID={`cash.export.${m}.xlsx`} onPress={() => void downloadAndShare(endpoints3.accountingExportPath(m, 'xlsx'), exportFileName('comptabilite', m, 'xlsx')).catch((e) => toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' }))} />} last={i === 1} />
            ))}
            <Row testID="cash.credits" title={t('cash.credits', { count: credits.data?.length ?? 0 })} caption={credits.data?.slice(0, 3).map((c) => `${c.number} · ${formatMoney(c.remaining, locale)}`).join(' — ') || null} last />
          </Group>
        </>
      ) : null}

      {closed ? (
        admin ? (
          reopen !== null ? (
            <View style={{ marginHorizontal: gutter, gap: 8 }}>
              <TextInput testID="cash.reopen.note" accessibilityLabel={t('cash.reopenReason')} placeholder={t('cash.reopenReason')} placeholderTextColor={th.muted} value={reopen} onChangeText={setReopen} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
              <Button title={t('cash.reopen')} loading={busy} disabled={!reopen.trim()} testID="cash.reopen.confirm" onPress={() => void run(() => endpoints3.reopenCash({ date, note: reopen.trim() }), t('cash.reopened')).then((ok) => ok && setReopen(null))} />
            </View>
          ) : (
            <View style={{ marginHorizontal: gutter }}>
              <Button title={t('cash.reopen')} variant="tonal" testID="cash.reopen" onPress={() => setReopen('')} />
            </View>
          )
        ) : null
      ) : closing ? (
        <View testID="cash.close.form" style={{ marginHorizontal: gutter, gap: 8 }}>
          <TextInput testID="cash.close.counted" accessibilityLabel={t('cash.counted')} placeholder={t('cash.counted')} placeholderTextColor={th.muted} keyboardType="decimal-pad" value={closing.counted} onChangeText={(v) => setClosing({ ...closing, counted: v, confirm: false })} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
          {gap !== null ? <Text testID="cash.close.gap" style={[font.caption, { color: gap === 0 ? th.green : th.amber }]}>{t('cash.gapPreview', { gap: formatMoney(gap, locale) })}</Text> : null}
          {closing.confirm ? (
            <ConfirmCard testID="cash.close.confirm" title={t('cash.closeTitle', { date: formatShortDate(date) })} body={t('cash.closeBody')} confirm={t('cash.close')} loading={busy} onCancel={() => setClosing(null)} onConfirm={() => void run(() => endpoints3.closeCash({ date, countedCash: counted, note: closing.note }), t('cash.closedToast')).then((ok) => ok && setClosing(null))} />
          ) : (
            <Button title={t('cash.close')} disabled={!Number.isFinite(counted)} testID="cash.close.next" onPress={() => setClosing({ ...closing, confirm: true })} />
          )}
        </View>
      ) : (
        <View style={{ marginHorizontal: gutter }}>
          <Button title={t('cash.close')} testID="cash.close" onPress={() => setClosing({ counted: '', note: '', confirm: false })} />
        </View>
      )}
    </>
  );

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: gutter, marginBottom: 14 }}>
      <LinkButton title="‹" testID="cash.day.prev" onPress={() => setDate((x) => shiftDay(x, -1))} />
      <Text testID="cash.day" style={[font.bodyMedium, { color: th.text }]}>{formatLongDay(date, locale)}</Text>
      <LinkButton title="›" testID="cash.day.next" onPress={() => setDate((x) => (x < isoDay() ? shiftDay(x, 1) : x))} />
    </View>
  );
  const sheet = (
    <Sheet open={!!expense} onClose={() => setExpense(null)} testID="cash.expense.sheet" label={t('cash.addExpense')}>
      {expense ? (
        <View style={{ gap: 10 }}>
          <Text style={[font.title, { color: th.text }]}>{t('cash.addExpense')}</Text>
          <TextInput testID="cash.expense.label" accessibilityLabel={t('cash.expenseLabel')} placeholder={t('cash.expenseLabel')} placeholderTextColor={th.muted} value={expense.label} onChangeText={(label) => setExpense({ ...expense, label })} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
          <TextInput testID="cash.expense.amount" accessibilityLabel={t('collect.amount')} placeholder={t('collect.amount')} placeholderTextColor={th.muted} keyboardType="decimal-pad" value={expense.amount} onChangeText={(amount) => setExpense({ ...expense, amount })} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
          <Segmented label={t('collect.method')} testID="cash.expense.method" value={expense.method} onChange={(method) => setExpense({ ...expense, method })} options={METHODS.map((m) => ({ key: m, label: t(`collect.method.${m}` as MessageKey) }))} />
          <Button title={expense.receipt ? t('cash.ticketTaken') : t('cash.ticketPhoto')} icon="camera" variant="tonal" testID="cash.expense.photo" onPress={() => setCamera(true)} />
          <Button title={t('common.save')} loading={busy} testID="cash.expense.save" onPress={() => void saveExpense()} />
        </View>
      ) : null}
      {camera ? (
        <Suspense fallback={null}>
          <ReceiptCamera onClose={() => setCamera(false)} onDone={(uri) => {
            setCamera(false);
            setExpense((x) => (x ? { ...x, receipt: uri } : x));
          }} />
        </Suspense>
      ) : null}
    </Sheet>
  );

  if (asTab) {
    return (
      <ScrollView testID="cash.screen" style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ paddingBottom: DOCK_SPACE }} refreshControl={<RefreshControl refreshing={refreshing} tintColor={th.brand} onRefresh={async () => { setRefreshing(true); await q.refetch().catch(() => undefined); setRefreshing(false); }} />}>
        <Masthead testID="cash.header" kicker={agencyWide ? t('cash.kickerAgency') : t('cash.kickerMine')} title={t('cash.title')} />
        {header}
        {body}
        {sheet}
      </ScrollView>
    );
  }
  return (
    <Page testID="cash.screen" eyebrow={agencyWide ? t('cash.kickerAgency') : t('cash.kickerMine')} title={t('cash.title')}>
      {header}
      {body}
      {sheet}
    </Page>
  );
}

export const CashTab = () => <CashScreen asTab />;

/** Rentabilité (spec M12, mockup Rentabilite), manager only: margins per departure, break-even, 30-day cash. */
export function ProfitabilityScreen() {
  const locale = useLocale();
  const th = useTheme();
  const q = useProfitability();
  const d = q.data;
  return (
    <Page testID="profitability.screen" eyebrow={t('profitability.kicker')} title={t('profitability.title')}>
      {!d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="profitability.error" /> : <SkeletonRows count={4} avatar={false} testID="profitability.loading" />
      ) : (
        <>
          <View testID="profitability.totals" style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.hero, borderRadius: radius.lg, padding: 20 }}>
            <Text style={[font.label, { color: th.onHeroSoft }]}>{t('profitability.margin')}</Text>
            <Text style={[font.figureLg, { color: th.onHero, marginTop: 8 }]}>{formatMoney(d.totals.margin, locale)}</Text>
            <Text style={[font.small, { color: th.onHeroSoft, marginTop: 6 }]}>{t('profitability.totalsLine', { pct: formatPercent(d.totals.marginPct, locale), revenue: formatMoney(d.totals.revenue, locale), costs: formatMoney(d.totals.costs, locale) })}</Text>
          </View>
          <SectionLabel label={t('profitability.byDeparture')} />
          {d.departures.length ? (
            <Group testID="profitability.departures">
              {d.departures.map((x, i) => (
                <Row
                  key={`${x.packageId}-${x.from}`}
                  testID={`profitability.departure.${x.packageId}`}
                  title={`${x.title} · ${x.capacity ? `${x.sold}/${x.capacity}` : x.sold}`}
                  caption={x.marginPct !== null && x.marginPct < 0 && x.breakEvenSeats ? t('profitability.breakEven', { seats: x.breakEvenSeats, days: x.daysLeft }) : t('profitability.line', { revenue: formatMoney(x.revenue, locale), costs: formatMoney(x.costs, locale) })}
                  captionTone={x.marginPct !== null && x.marginPct < 0 ? 'red' : 'muted'}
                  trailing={<Pill label={formatPercent(x.marginPct, locale, true)} tone={marginTone(x.marginPct)} />}
                  last={i === d.departures.length - 1}
                />
              ))}
            </Group>
          ) : (
            <EmptyState title={t('departures.empty')} testID="profitability.empty" />
          )}
          <SectionLabel label={t('profitability.cash30')} />
          <View testID="profitability.cashflow" style={{ marginHorizontal: gutter, marginBottom: 14, backgroundColor: th.plate, borderRadius: radius.md, padding: 16 }}>
            <SumLine label={t('profitability.toCollect')} value={`+ ${formatMoney(d.cashflow30d.toCollect, locale)}`} tone="green" />
            <SumLine label={t('profitability.toPay')} value={`− ${formatMoney(d.cashflow30d.toPay, locale)}`} tone="red" />
            {d.cashflow30d.suppliers.map((s, i) => (
              <SumLine key={i} label={`${s.name} · ${s.label}${s.dueDate ? ` · ${t('dossier.installmentDue', { date: formatShortDate(s.dueDate) })}` : ''}`} value={formatMoney(s.amount, locale)} testID={`profitability.supplier.${i}`} />
            ))}
          </View>
        </>
      )}
    </Page>
  );
}

/** Équipe (mockup Equipe), manager: who does what, clients waiting, reassignment (audited). */
export function TeamScreen() {
  const locale = useLocale();
  const th = useTheme();
  const qc = useQueryClient();
  const q = useTeam();
  const overview = useChatOverview();
  const [reassigning, setReassigning] = useState<string | null>(null);
  const d = q.data;
  const reassign = async (toUserId: string) => {
    if (!reassigning) return;
    try {
      await endpoints3.reassign({ kind: 'conversation', id: reassigning, toUserId });
      toast(t('team.reassigned'));
      setReassigning(null);
      await qc.invalidateQueries({ queryKey: keys3.team });
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    }
  };
  return (
    <Page testID="team.screen" eyebrow={t('team.kicker')} title={t('team.title')}>
      {!d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="team.error" /> : <SkeletonRows count={4} testID="team.loading" />
      ) : (
        <>
          {d.waiting.length ? (
            <View testID="team.waiting" style={{ marginHorizontal: gutter, marginBottom: 14, padding: 14, borderRadius: radius.md, backgroundColor: th.amberSoft, gap: 6 }}>
              <Text style={[font.bodyStrong, { color: th.amber }]}>{t('team.waiting', { count: d.waiting.length })}</Text>
              {d.waiting.map((w) => (
                <View key={w.conversationId} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[font.caption, { color: th.text, flex: 1 }]}>{t('team.waitingLine', { client: w.client, minutes: w.sinceMin })}</Text>
                  <LinkButton title={t('team.reassign')} testID={`team.waiting.${w.conversationId}.reassign`} onPress={() => setReassigning(w.conversationId)} />
                </View>
              ))}
            </View>
          ) : null}
          <Group testID="team.members">
            {d.members.map((m, i) => (
              <View key={m.userId} testID={`team.member.${m.userId}`} style={{ padding: 16, gap: 6, borderBottomWidth: i === d.members.length - 1 ? 0 : 1, borderBottomColor: th.hairline }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[font.bodyStrong, { color: th.text }]}>{m.name}</Text>
                  <Text style={[font.figure, { fontSize: 15, color: th.text }]}>{formatMoney(m.revenue, locale)}</Text>
                </View>
                <Text style={[font.caption, { color: th.muted }]}>{t('team.memberLine', { dossiers: m.dossiers, minutes: m.firstResponseMedianMin ?? '—', pct: formatPercent(m.prospectsWonPct, locale) })}</Text>
                {m.objective ? <ProgressBar value={ratio(m.achieved, m.objective)} /> : null}
              </View>
            ))}
          </Group>
          <SectionLabel label={t('team.assistant')} />
          <Group testID="team.assistant">
            <Row testID="team.assistant.line" title={t('team.assistantLine', { conversations: d.agent.conversations, seconds: d.agent.firstResponseMedianSec ?? '—', pct: formatPercent(d.agent.resolvedWithoutHumanPct, locale) })} caption={formatMoney(d.agent.revenueAttributed, locale)} last />
          </Group>
          {d.recentActions.length ? (
            <>
              <SectionLabel label={t('team.recent')} />
              <View testID="team.recent" style={{ marginHorizontal: gutter + 4, gap: 4 }}>
                {d.recentActions.map((a, i) => (
                  <Text key={i} style={[font.caption, { color: th.textSoft }]}>
                    {a.who} · {a.message} · {formatTime(a.at)}
                  </Text>
                ))}
              </View>
            </>
          ) : null}
        </>
      )}
      <Sheet open={!!reassigning} onClose={() => setReassigning(null)} testID="team.reassignSheet" label={t('team.reassign')}>
        <Text style={[font.title, { color: th.text, marginBottom: 12 }]}>{t('team.reassign')}</Text>
        <Group style={{ marginHorizontal: 0 }}>
          {(overview.data?.team ?? []).map((m, i, arr) => (
            <Row key={m.id} testID={`team.reassignSheet.${m.id}`} title={m.name} onPress={() => void reassign(m.id)} last={i === arr.length - 1} />
          ))}
        </Group>
      </Sheet>
    </Page>
  );
}

