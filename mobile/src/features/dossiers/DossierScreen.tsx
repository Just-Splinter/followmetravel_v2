import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { keys } from '@/api/endpoints';
import { endpoints2 } from '@/api/endpoints2';
import { toast } from '@/components/Sheet';
import { DocumentsTab2, TravelersTab2 } from './DossierTabs2';
import { openPrivateFile } from '@/lib/files';
import { ApplyCredit } from './ApplyCredit';
import { BookingPanel } from '../booking/BookingPanel';
import { useDossier, useMarkOpened, useRoles } from '@/api/queries';
import type { DossierDetail, Finance, Installment, Stage } from '@/api/types';
import { EmptyState, ErrorState, errorMessage, ConfirmCard, Figure, Group, IconButton, LinkButton, Page, Pill, ProgressBar, Row, SectionLabel, SkeletonBlock, SkeletonRows, StaleLine, Tap, Button } from '@/components/ui';
import { formatDayMonthLong, formatMoney, formatNumber, formatShortDate, formatTime, formatFullDate, ratio } from '@/lib/format';
import { hasMessage, t, useLocale, type Locale, type MessageKey } from '@/lib/i18n';
import { usePendingPayments, useOffline } from '@/lib/offline';
import { can } from '@/lib/permissions';
import { whatsappDigits } from '@/lib/phone';
import { passportSummary, stageLabelKey, stageTone, timelineSteps } from '@/lib/stages';
import { isStaleShown } from '@/lib/viewState';
import { font, fontFamily, gutter, radius, useTheme, type Tone } from '@/theme';
import { PendingList } from '../payments/PendingList';
import { openCollect } from '../payments/collectStore';

type TabKey = 'summary' | 'travelers' | 'payments' | 'documents' | 'history';
const TABS: TabKey[] = ['summary', 'travelers', 'payments', 'documents', 'history'];

/**
 * Fiche dossier (spec M5, mockup Dossier): stage timeline, tabs Résumé · Voyageurs · Paiements ·
 * Documents · Historique, and the pinned "Encaisser". Opening it marks a new dossier as opened
 * for the whole team (E-03). Lot 1: résumé and paiements complete; voyageurs read-only and
 * masked; documents counts only (lot 2).
 */
export function DossierScreen() {
  const locale = useLocale();
  const th = useTheme();
  const route = useRoute();
  const { id } = route.params as { id: string };
  const q = useDossier(id);
  const roles = useRoles();
  const markOpened = useMarkOpened();
  const offline = useOffline();
  const pending = usePendingPayments().filter((p) => p.reservationId === id);
  const [tab, setTab] = useState<TabKey>('summary');
  const [refreshing, setRefreshing] = useState(false);
  const summary = q.summary;
  const opened = useRef(false);

  useEffect(() => {
    if (summary?.isNew && !opened.current) {
      opened.current = true;
      void markOpened(summary);
    }
  }, [summary, markOpened]);

  const notFound = (q.error as { kind?: string } | null)?.kind === 'not_found';
  const data = q.data;
  const finance = data?.finance;
  const canCollect = can(roles, 'collectPayment') && !!finance && finance.remaining > 0 && summary?.stage !== 'cancelled';
  // « Confirmer »: a pending reservation, for those who edit dossiers (the API checks again). A
  // pre-reservation of the site follows its own steps (offer, deposit): no shortcut there.
  const canConfirm = can(roles, 'editDossier') && data?.reservation.status === 'pending' && !data?.booking?.step;
  const [confirming, setConfirming] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const qc = useQueryClient();
  const confirmReservation = async () => {
    setConfirmBusy(true);
    try {
      await endpoints2.confirmReservation(id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('dossier.confirmed'));
      setConfirming(false);
      await Promise.all([qc.invalidateQueries({ queryKey: keys.dossier(id) }), qc.invalidateQueries({ queryKey: keys.dossiersAll }), qc.invalidateQueries({ queryKey: ['pipeline'] })]);
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setConfirmBusy(false);
    }
  };
  const phone = summary?.phone ?? null;
  const wa = whatsappDigits(phone);

  const right = phone ? (
    <>
      <IconButton name="phone" label={t('dossier.call')} testID="dossier.header.call" onPress={() => void Linking.openURL(`tel:${phone}`)} />
      {wa ? <IconButton name="whatsapp" tone="ink" label={t('dossier.whatsapp')} testID="dossier.header.whatsapp" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} /> : null}
    </>
  ) : undefined;

  const refresh = async () => {
    setRefreshing(true);
    await q.refetch().catch(() => undefined);
    setRefreshing(false);
  };

  if (notFound) {
    return (
      <Page testID="dossier.screen">
        <EmptyState title={t('dossier.notFound')} body={t('dossier.notFoundBody')} testID="dossier.notFound" />
      </Page>
    );
  }

  return (
    <Page
      testID="dossier.screen"
      eyebrow={summary ? [summary.ref, summary.clientName].filter(Boolean).join(' · ') : undefined}
      title={data?.reservation.packageTitle ?? summary?.title}
      right={right}
      refresh={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={th.brand} />}
      footer={
        (canCollect || canConfirm) && !confirming ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {canCollect ? (
              <View style={{ flex: 1 }}>
                <Button title={t('dossier.collect')} variant={canConfirm ? 'tonal' : 'ink'} onPress={() => openCollect(id)} testID="dossier.footer.encaisser" />
              </View>
            ) : null}
            {canConfirm ? (
              <View style={{ flex: 1 }}>
                <Button title={t('dossier.confirm')} onPress={() => setConfirming(true)} testID="dossier.footer.confirm" />
              </View>
            ) : null}
          </View>
        ) : undefined
      }
    >
      {summary ? <Timeline stage={summary.stage} reached={data?.timeline.map((s) => s.stage) ?? []} /> : null}
      {data?.omraAlert ? <OmraAlert d={data} locale={locale} /> : null}
      {data?.booking ? <BookingPanel d={data} locale={locale} /> : null}
      <TabBar tab={tab} onChange={setTab} />
      {isStaleShown(q, offline) ? <StaleLine time={formatTime(new Date(q.dataUpdatedAt || Date.now()))} testID="dossier.stale" /> : null}
      {confirming ? <ConfirmCard testID="dossier.confirm" title={t('dossier.confirmTitle')} body={t('dossier.confirmBody')} confirm={t('dossier.confirm')} loading={confirmBusy} onConfirm={() => void confirmReservation()} onCancel={() => setConfirming(false)} /> : null}
      {!data ? (
        q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="dossier.error" />
        ) : (
          <>
            <SkeletonBlock height={110} />
            <SkeletonRows count={3} avatar={false} testID="dossier.loading" />
          </>
        )
      ) : tab === 'summary' ? (
        <SummaryTab d={data} locale={locale} onTab={setTab} />
      ) : tab === 'travelers' ? (
        <TravelersTab2 d={data} />
      ) : tab === 'payments' ? (
        <PaymentsTab d={data} locale={locale} pending={<PendingList items={pending} locale={locale} testID="dossier.pending" />} />
      ) : tab === 'documents' ? (
        <DocumentsTab2 dossierId={id} />
      ) : (
        <HistoryTab d={data} locale={locale} />
      )}
    </Page>
  );
}

function Timeline({ stage, reached }: { stage: Stage; reached: Stage[] }) {
  const th = useTheme();
  const steps = timelineSteps(stage, reached);
  const doneIndex = Math.max(0, steps.findIndex((s) => s.state === 'current'), ...steps.map((s, i) => (s.state === 'done' ? i : 0)));
  const ended = stage === 'cancelled' || stage === 'lost';
  return (
    <View style={{ marginHorizontal: gutter, marginBottom: 14 }}>
      {ended ? (
        <View style={{ marginBottom: 10 }}>
          <Pill label={t(stageLabelKey(stage))} tone={stageTone(stage)} testID="dossier.stage.ended" />
        </View>
      ) : null}
      <View accessibilityRole="progressbar" accessibilityLabel={`${t('dossier.steps')} : ${t(stageLabelKey(stage))}`} testID="dossier.timeline" style={{ flexDirection: 'row' }}>
        <View style={{ position: 'absolute', start: 16, end: 16, top: 5, height: 2, backgroundColor: th.hairline }} />
        <View style={{ position: 'absolute', start: 16, width: `${(doneIndex / Math.max(1, steps.length - 1)) * 88}%`, top: 5, height: 2, backgroundColor: th.brand }} />
        {steps.map((s) => (
          <View key={s.stage} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: s.state === 'done' ? th.brand : th.bg, borderColor: s.state === 'todo' ? th.border : th.brand, borderWidth: s.state === 'current' ? 3 : 2 }} />
            <Text style={[font.tab, { fontFamily: s.state === 'current' ? fontFamily.semibold : fontFamily.medium, color: s.state === 'current' ? th.text : th.muted }]} numberOfLines={1}>
              {s.stage === 'travelling' ? t('stage.timelineShort.travelling') : t(stageLabelKey(s.stage))}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function TabBar({ tab, onChange }: { tab: TabKey; onChange: (k: TabKey) => void }) {
  const th = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel={t('dossier.sections')} style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: th.hairline, marginBottom: 14 }} contentContainerStyle={{ paddingHorizontal: gutter, gap: 18 }}>
      {TABS.map((k) => {
        const on = k === tab;
        return (
          <Tap key={k} role="tab" selected={on} label={t(`dossier.tab.${k}` as MessageKey)} testID={`dossier.tab.${k}`} onPress={() => onChange(k)} style={{ minHeight: 40, justifyContent: 'flex-end' }}>
            <View style={{ paddingBottom: 6, borderBottomWidth: 2, borderBottomColor: on ? th.brand : 'transparent' }}>
              <Text style={[font.body, { fontFamily: on ? fontFamily.semibold : fontFamily.medium, color: on ? th.text : th.muted }]}>{t(`dossier.tab.${k}` as MessageKey)}</Text>
            </View>
          </Tap>
        );
      })}
    </ScrollView>
  );
}

function FinanceCard({ f, priceVerified, locale }: { f: Finance; priceVerified: boolean; locale: Locale }) {
  const th = useTheme();
  return (
    <View testID="dossier.finance" style={{ marginHorizontal: gutter, marginBottom: 14, borderWidth: 1, borderColor: th.hairline, borderRadius: radius.md, paddingVertical: 14, paddingHorizontal: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
        <Text style={[font.figure, { fontSize: 26, lineHeight: 30, color: th.text }]}>{formatNumber(f.paid)}</Text>
        <Text style={[font.body, { fontSize: 14, color: th.muted }]}>{t('dossier.paidOf', { total: formatMoney(f.total, locale) })}</Text>
        <View style={{ flex: 1 }} />
        {priceVerified ? <Text style={[font.small, { fontFamily: fontFamily.semibold, color: th.green }]}>{t('dossier.priceVerified')}</Text> : null}
      </View>
      <View style={{ marginTop: 10 }}>
        <ProgressBar value={ratio(f.paid, f.total)} track={th.plate} testID="dossier.finance.progress" />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, gap: 8 }}>
        <Text testID="dossier.finance.balance" style={[font.caption, { color: f.overdue > 0 ? th.red : th.muted, flex: 1 }]}>
          {f.remaining <= 0
            ? t('dossier.settled')
            : f.overdue > 0
              ? `${t('dossier.overdueLine', { amount: formatMoney(f.overdue, locale) })} · ${t('dossier.remaining', { amount: formatMoney(f.remaining, locale) })}`
              : f.next
                ? t('dossier.balanceBefore', { amount: formatMoney(f.remaining, locale), date: formatShortDate(f.next.dueDate) })
                : t('dossier.remaining', { amount: formatMoney(f.remaining, locale) })}
        </Text>
      </View>
      {f.mismatch ? <Text style={[font.small, { color: th.amber, marginTop: 6 }]}>{t('dossier.scheduleMismatch')}</Text> : null}
    </View>
  );
}

function SummaryTab({ d, locale, onTab }: { d: DossierDetail; locale: Locale; onTab: (k: TabKey) => void }) {
  const th = useTheme();
  const r = d.reservation;
  const from = r.travelStart ?? d.summary.dateFrom;
  const to = r.travelEnd;
  // `participants` is a count; the type of each traveller is in `travelers`.
  const children = d.travelers.filter((x) => x.type === 'child').length;
  const adults = d.travelers.length ? d.travelers.length - children : r.totalPax;
  const pax = [t('common.adults', { count: adults }), children ? t('common.children', { count: children }) : null].filter(Boolean).join(', ');
  const hotels = hotelNames(r.hotels);
  const passports = passportSummary(d.travelers);
  const phone = d.summary.phone;
  const wa = whatsappDigits(phone);
  return (
    <>
      <FinanceCard f={d.finance} priceVerified={r.priceVerified} locale={locale} />
      {d.finance.remaining > 0 && wa ? (
        <View style={{ marginHorizontal: gutter + 4, marginTop: -6, marginBottom: 10, alignItems: 'flex-end' }}>
          <LinkButton title={t('dossier.remind')} testID="dossier.finance.remind" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} />
        </View>
      ) : null}
      <Group testID="dossier.summary.group">
        <Row
          testID="dossier.summary.trip"
          title={[from && to ? t('dossier.dates', { from: formatDayMonthLong(from, locale), to: formatDayMonthLong(to, locale) }) : from ? formatDayMonthLong(from, locale) : null, pax].filter(Boolean).join(' · ')}
          caption={[r.category ? `Package ${r.category}` : null, hotels].filter(Boolean).join(' · ') || null}
        />
        <Row
          testID="dossier.summary.passports"
          title={t('dossier.passports', { ok: passports.ok, total: passports.total })}
          caption={passports.missing.length === 0 ? t('dossier.passportsOk') : passports.missing.length === 1 ? t('dossier.passportMissingOne', { name: passports.missing[0].fullName }) : t('dossier.passportMissingMany', { count: passports.missing.length })}
          captionTone={passports.missing.length ? 'amber' : 'green'}
          onPress={() => onTab('travelers')}
        />
        <Row
          testID="dossier.summary.documents"
          title={t('dossier.documents', { received: d.documents.received, expected: d.documents.expected })}
          caption={d.documents.received >= d.documents.expected ? t('dossier.documentsDone') : t('dossier.documentsHint')}
          onPress={() => onTab('documents')}
          last
        />
      </Group>
      <DossierActions d={d} />
      {d.activity.length ? (
        <>
          <SectionLabel label={t('dossier.lastActivity')} />
          <View testID="dossier.activity" style={{ marginHorizontal: gutter + 4, gap: 2 }}>
            {d.activity.slice(0, 3).map((a, i) => (
              <Text key={i} style={[font.caption, { lineHeight: 20, color: th.muted }]}>
                <Text style={{ fontFamily: fontFamily.medium, color: th.text }}>{a.message}</Text>
                {a.who ? ` · ${a.who}` : ''} · {formatTime(a.at)}
              </Text>
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}

/** Hotel names of the dossier (`hotels` is a JSON list of lines { hotelId, name, rooms }). */
export function hotelNames(hotels: unknown): string | null {
  if (typeof hotels === 'string') return hotels || null;
  if (!Array.isArray(hotels)) return null;
  const names = hotels.map((h) => (typeof h === 'string' ? h : h && typeof h === 'object' && typeof (h as { name?: unknown }).name === 'string' ? (h as { name: string }).name : null)).filter(Boolean);
  return names.length ? names.join(' → ') : null;
}



const INSTALLMENT_TONE: Record<Installment['status'], Tone> = { paid: 'green', partial: 'amber', overdue: 'red', due: 'amber', upcoming: 'inset' };

function PaymentsTab({ d, locale, pending }: { d: DossierDetail; locale: Locale; pending: ReactNode }) {
  const th = useTheme();
  const f = d.finance;
  const payments = f.payments ?? [];
  return (
    <>
      <FinanceCard f={f} priceVerified={d.reservation.priceVerified} locale={locale} />
      {pending}
      <ApplyCredit dossierId={d.summary.id} />
      {f.installments.length ? (
        <>
          <SectionLabel label={t('dossier.schedule')} />
          <Group testID="dossier.schedule">
            {f.installments.map((i, n) => (
              <Row
                key={i.id}
                testID={`dossier.installment.${i.id}`}
                title={i.label}
                caption={t('dossier.installmentDue', { date: formatShortDate(i.dueDate) })}
                trailing={
                  <View style={{ alignItems: 'flex-end', gap: 3 }}>
                    <Figure>{formatMoney(i.amount, locale)}</Figure>
                    <Pill label={t(`dossier.installment.${i.status}` as MessageKey)} tone={INSTALLMENT_TONE[i.status]} />
                  </View>
                }
                last={n === f.installments.length - 1}
              />
            ))}
          </Group>
        </>
      ) : null}
      <SectionLabel label={t('dossier.payments')} />
      {payments.length ? (
        <Group testID="dossier.payments">
          {payments.map((p, n) => (
            <Row
              key={p.id}
              testID={`dossier.payment.${p.id}`}
              title={formatMoney(p.amount, locale)}
              caption={t('dossier.paymentBy', { method: hasMessage(`collect.method.${p.method}`) ? t(`collect.method.${p.method}` as MessageKey) : p.method, date: formatShortDate(p.date), by: p.by ?? '—' })}
              trailing={p.receiptFileId ? <LinkButton title={t('dossier.receipt')} testID={`dossier.payment.${p.id}.receipt`} onPress={() => void openPrivateFile(p.receiptFileId!, d.summary.id).catch((e) => toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' }))} /> : undefined}
              last={n === payments.length - 1}
            />
          ))}
        </Group>
      ) : (
        <Text testID="dossier.payments.empty" style={[font.caption, { color: th.muted, marginHorizontal: gutter + 4 }]}>
          {t('dossier.noPayments')}
        </Text>
      )}
    </>
  );
}


function HistoryTab({ d, locale }: { d: DossierDetail; locale: Locale }) {
  const events = [
    ...d.timeline.map((s) => ({ at: s.at, title: t(stageLabelKey(s.stage)), caption: null as string | null })),
    ...d.activity.map((a) => ({ at: a.at, title: a.message, caption: a.who })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!events.length) return <EmptyState title={t('dossier.historyEmpty')} testID="dossier.history.empty" />;
  return (
    <Group testID="dossier.history">
      {events.map((e, i) => (
        <Row key={i} testID={`dossier.history.${i}`} title={e.title} caption={[e.caption, `${formatShortDate(e.at)} ${formatTime(e.at)}`].filter(Boolean).join(' · ')} last={i === events.length - 1} />
      ))}
    </Group>
  );
}


/** The Omra flag set by a pilgrim step (refused visa): who, when; the manager was alerted. */
function OmraAlert({ d, locale }: { d: DossierDetail; locale: Locale }) {
  const th = useTheme();
  const a = d.omraAlert!;
  const who = d.travelers.find((x) => x.id === a.travelerId)?.fullName ?? null;
  return (
    <View testID="dossier.omraAlert" accessibilityRole="alert" style={{ marginHorizontal: gutter, marginBottom: 14, padding: 14, borderRadius: radius.md, backgroundColor: th.plate, gap: 4 }}>
      <Pill label={t(a.kind === 'visa_refused' ? 'dossier.omraAlert.visa_refused' : 'dossier.omraAlert.other')} tone="red" />
      <Text style={[font.caption, { color: th.textSoft }]}>{[who, a.at ? formatShortDate(a.at) : null].filter(Boolean).join(' · ')}</Text>
    </View>
  );
}

/** Actions on the dossier (spec M5, M7): client validation, change, discount, cancellation, client. */
function DossierActions({ d }: { d: DossierDetail }) {
  const nav = useNavigation();
  const roles = useRoles();
  const go = (name: string) => (nav.navigate as (n: string, p: object) => void)(name, { id: d.summary.id });
  const open = !['cancelled', 'completed'].includes(d.reservation.status);
  return (
    <>
      <SectionLabel label={t('dossier.actions')} />
      <Group testID="dossier.actions">
        <Row testID="dossier.action.validation" title={t('dossier.validation')} caption={d.reservation.validation?.validatedAt ? t('validation.done') : t('validation.pending')} captionTone={d.reservation.validation?.validatedAt ? 'green' : 'amber'} onPress={() => go('Validation')} />
        {open ? <Row testID="dossier.action.change" title={t('dossier.change')} onPress={() => go('Change')} /> : null}
        {open && can(roles, 'giveDiscount') ? <Row testID="dossier.action.discount" title={t('dossier.discount')} onPress={() => go('Discount')} /> : null}
        {open && can(roles, 'cancelDossier') ? <Row testID="dossier.action.cancel" title={t('dossier.cancel')} captionTone="red" caption={null} onPress={() => go('Cancel')} last={!d.clientId} /> : null}
        {d.clientId ? <Row testID="dossier.action.client" title={t('dossier.clientCard')} caption={d.summary.clientName} onPress={() => (nav.navigate as (n: string, p: object) => void)('Client', { id: d.clientId })} last /> : null}
      </Group>
    </>
  );
}
