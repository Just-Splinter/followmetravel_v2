import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useDossier, useDossiers, useToday } from '@/api/queries';
import type { DossierSummary, PaymentMethod } from '@/api/types';
import { Icon, type IconName } from '@/components/Icon';
import { Sheet, toast } from '@/components/Sheet';
import { Button, ConfirmCard, errorMessage, LinkButton, Pill, Segmented, SkeletonRows, Tap } from '@/components/ui';
import { checkAmount, receiptRequired, suggestedAmount } from '@/lib/amount';
import { formatMoney, formatNumber, formatShortDate, formatDayMonth, isoDay, parseAmount } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { keepReceipt, newClientRef, queue } from '@/lib/offline';
import type { SendError } from '@/lib/queue';
import { searchQuery } from '@/lib/phone';
import { useSession } from '@/lib/session';
import { font, fontFamily, radius, useTheme } from '@/theme';
import { closeCollect, useCollect, type CollectPreset } from './collectStore';
import { openRoute } from '@/lib/nav';
import { can } from '@/lib/permissions';

const ReceiptCamera = lazy(() => import('./ReceiptCamera'));
const METHODS: PaymentMethod[] = ['cash', 'transfer', 'card', 'cheque'];
const QUICK: { key: 'collect' | 'prospect' | 'quote' | 'passport'; icon: IconName }[] = [
  { key: 'collect', icon: 'cash' },
  { key: 'prospect', icon: 'userPlus' },
  { key: 'quote', icon: 'quote' },
  { key: 'passport', icon: 'passport' },
];

/**
 * Bouton + / Encaisser (spec M6, mockup Encaisser): quick actions, then the payment form. The
 * amount starts at the next instalment due; a transfer above the agency threshold needs the
 * receipt photo; an amount above the remaining due asks for an explicit confirmation in the
 * sheet. The payment goes through the offline queue with its idempotency key: offline, it waits
 * and leaves alone when the network returns (E-08).
 */
export function CollectSheet() {
  const { open, dossierId, preset } = useCollect();
  const [chosen, setChosen] = useState<string | null>(dossierId);
  useEffect(() => setChosen(dossierId), [dossierId, open]);
  if (!open) return null;
  return (
    <Sheet open onClose={closeCollect} testID="collect.sheet" label={t('collect.title')}>
      <QuickActions />
      {chosen ? <CollectForm dossierId={chosen} preset={chosen === dossierId ? preset : null} onChange={dossierId ? undefined : () => setChosen(null)} /> : <DossierPicker onPick={(d) => setChosen(d.id)} />}
    </Sheet>
  );
}

/** The other quick actions of the + (lot 2): new prospect, quote; a passport is scanned from its dossier. */
function quickAction(key: 'prospect' | 'quote' | 'passport') {
  closeCollect();
  if (key === 'prospect') openRoute({ name: 'NewProspect' } as never);
  else if (key === 'quote') openRoute({ name: 'Quote', params: {} } as never);
  else {
    openRoute({ name: 'Tabs', params: { screen: 'Dossiers', params: { stage: 'confirmed' } } });
    toast(t('collect.passportHint'));
  }
}

function QuickActions() {
  const th = useTheme();
  const roles = useSession()?.user.roles ?? [];
  const sales = can(roles, 'manageProspects');
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginBottom: 20 }}>
      {QUICK.map((a) => {
        const on = a.key === 'collect';
        const label = t(`collect.quick.${a.key}` as MessageKey);
        return (
          <Tap key={a.key} label={label} testID={`collect.quick.${a.key}`} selected={on} disabled={!on && !sales} onPress={() => !on && quickAction(a.key as 'prospect' | 'quote' | 'passport')} style={{ flex: 1 }}>
            <View style={{ alignItems: 'center', gap: 6 }}>
              <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: on ? th.brand : th.plate, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={a.icon} size={22} color={on ? '#FFFFFF' : th.text} />
              </View>
              <Text style={[font.small, { fontFamily: fontFamily.medium, color: on ? th.text : th.muted, textAlign: 'center' }]} numberOfLines={2}>
                {label}
              </Text>
            </View>
          </Tap>
        );
      })}
    </View>
  );
}

function Heading() {
  const th = useTheme();
  return (
    <>
      <Text style={[font.title, { color: th.text, marginBottom: 4 }]} accessibilityRole="header">
        {t('collect.title')}
      </Text>
      <Text style={[font.caption, { color: th.muted, marginBottom: 16 }]}>{t('collect.subtitle')}</Text>
    </>
  );
}

/** Choosing the dossier when the sheet opens from the dock: reservations with something due. */
function DossierPicker({ onPick }: { onPick: (d: DossierSummary) => void }) {
  const th = useTheme();
  const locale = useLocale();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setQ(text.trim().length >= 2 ? searchQuery(text) : ''), 250);
    return () => clearTimeout(id);
  }, [text]);
  const list = useDossiers({ q: q || null });
  const items = useMemo(() => (list.data?.pages.flatMap((p) => p.items) ?? []).filter((d) => d.kind === 'reservation' && d.total > d.paid && d.stage !== 'cancelled').slice(0, 8), [list.data]);
  return (
    <View testID="collect.picker">
      <Heading />
      <Text style={[font.label, { color: th.muted, marginBottom: 6 }]}>{t('collect.dossier')}</Text>
      <TextInput
        testID="collect.picker.search"
        accessibilityLabel={t('collect.chooseDossier')}
        value={text}
        onChangeText={setText}
        placeholder={t('collect.chooseHint')}
        placeholderTextColor={th.muted}
        autoCorrect={false}
        style={[font.body, { fontSize: 16, height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, marginBottom: 10, textAlign: 'auto' }]}
      />
      {list.isPending ? (
        <SkeletonRows count={3} testID="collect.picker.loading" />
      ) : list.error && !items.length ? (
        <Text style={[font.caption, { color: th.red }]}>{errorMessage(list.error) ?? t('state.errorTitle')}</Text>
      ) : items.length === 0 ? (
        <Text testID="collect.picker.empty" style={[font.caption, { color: th.muted }]}>
          {t('collect.noDossier')}
        </Text>
      ) : (
        <View style={{ backgroundColor: th.plate, borderRadius: 14, overflow: 'hidden' }}>
          {items.map((d, i) => (
            <Tap key={d.id} testID={`collect.picker.row.${d.id}`} label={`${d.clientName}, ${d.title}`} onPress={() => onPick(d)}>
              <View style={{ paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: i === items.length - 1 ? 0 : 1, borderBottomColor: th.hairline }}>
                <Text style={[font.bodyMedium, { color: th.text }]}>{[d.clientName, d.title, d.dateFrom ? formatDayMonth(d.dateFrom, locale) : null].filter(Boolean).join(' · ')}</Text>
                <Text style={[font.caption, { color: th.muted }]}>{t('collect.remainingLine', { amount: formatMoney(d.total - d.paid, locale) })}</Text>
              </View>
            </Tap>
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * `preset`: « Valider le reçu » of a pre-reservation — the amount the client declared, the
 * channel, and the client's receipt already on the server (no photo to take).
 */
function CollectForm({ dossierId, onChange, preset }: { dossierId: string; onChange?: () => void; preset?: CollectPreset | null }) {
  const th = useTheme();
  const locale = useLocale();
  const session = useSession();
  const today = useToday();
  const q = useDossier(dossierId);
  const finance = q.data?.finance;
  const summary = q.summary;
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>(preset?.method ?? 'cash');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overpay, setOverpay] = useState<{ remaining: number } | null>(null);

  // The form starts at the next amount due, as soon as it is known.
  useEffect(() => {
    if (!touched && preset?.amount) setText(formatNumber(preset.amount));
    else if (!touched && finance) {
      const s = suggestedAmount(finance);
      if (s) setText(formatNumber(s));
    }
  }, [finance, touched, preset?.amount]);

  const amount = parseAmount(text);
  const remaining = finance?.remaining ?? null;
  const check = checkAmount(amount, remaining);
  const threshold = today.data?.settings?.transferReceiptRequiredAbove ?? null;
  const needsReceipt = receiptRequired(method, amount, threshold);

  const submit = async (confirmOverpay = false) => {
    setError(null);
    if (check === 'invalid') return setError(t('collect.invalidAmount'));
    if (check === 'overpay' && !confirmOverpay) return setOverpay({ remaining: remaining ?? 0 });
    if (needsReceipt && !receipt && !preset) return setError(t('collect.receiptRequired', { amount: formatMoney(threshold, locale) }));
    if (!session) return;
    setBusy(true);
    try {
      const file = receipt && !preset ? await keepReceipt(receipt) : null;
      const out = await queue.submitPayment({
        id: newClientRef(),
        userId: session.user.id,
        reservationId: dossierId,
        body: { amount, method, date: isoDay(), note: '', confirmOverpay },
        receipt: preset ? { file: null, fileId: preset.receiptFileId } : file ? { file, fileId: null } : null,
        label: { client: summary?.clientName ?? '', title: summary?.title ?? '' },
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(out.status === 'sent' ? t('collect.saved') : t('collect.queued'));
      closeCollect();
    } catch (e) {
      const err = e as SendError;
      if (err.code === 'overpay') setOverpay({ remaining: err.remaining ?? remaining ?? 0 });
      else if (err.kind === 'validation' && method === 'transfer' && !receipt && !preset) setError(t('collect.receiptRequired', { amount: formatMoney(threshold ?? 0, locale) }));
      else setError(errorMessage(err) ?? (err.message || t('error.generic')));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setBusy(false);
    }
  };

  const status = check === 'settles' ? { label: t('collect.settles'), tone: 'green' as const } : check === 'overpay' ? { label: t('collect.overpay'), tone: 'amber' as const } : check === 'partial' ? { label: t('collect.partial'), tone: 'neutral' as const } : null;
  const next = finance?.next;

  return (
    <View testID="collect.form">
      <Heading />
      <Text style={[font.label, { color: th.muted, marginBottom: 6 }]}>{t('collect.dossier')}</Text>
      <Tap testID="collect.dossier.change" label={`${t('collect.dossier')} : ${summary?.clientName ?? ''}`} disabled={!onChange} onPress={onChange} style={{ marginBottom: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: th.plate, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 }}>
          <View style={{ flex: 1 }}>
            <Text style={[font.bodyMedium, { color: th.text }]} numberOfLines={1}>
              {summary ? [summary.clientName, summary.title, summary.dateFrom ? formatDayMonth(summary.dateFrom, locale) : null].filter(Boolean).join(' · ') : '…'}
            </Text>
            <Text testID="collect.dossier.remaining" style={[font.caption, { color: th.muted }]}>
              {finance
                ? next && next.remaining > 0
                  ? t('collect.remainingBefore', { amount: formatMoney(finance.remaining, locale), label: next.label.toLowerCase(), date: formatShortDate(next.dueDate) })
                  : t('collect.remainingLine', { amount: formatMoney(finance.remaining, locale) })
                : q.error
                  ? (errorMessage(q.error) ?? t('state.errorTitle'))
                  : '…'}
            </Text>
          </View>
          {onChange ? <Icon name="chevron" size={16} color={th.faint} /> : null}
        </View>
      </Tap>

      <Text style={[font.label, { color: th.muted, marginBottom: 6 }]}>{t('collect.amount')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, borderBottomWidth: 1, borderBottomColor: th.border, paddingBottom: 8, marginBottom: 14 }}>
        <TextInput
          testID="collect.amount.input"
          accessibilityLabel={t('collect.amountLabel')}
          // Prefilled with what is left to pay: selected on focus, so typing replaces it (a tap
          // in the middle used to leave digits behind: 100 typed over « 20 800 » gave 10 000).
          selectTextOnFocus
          value={text}
          onChangeText={(v) => {
            setTouched(true);
            setOverpay(null);
            setText(v);
          }}
          keyboardType="decimal-pad"
          style={[font.figureLg, { fontSize: 34, lineHeight: 40, color: th.text, minWidth: 120, padding: 0, textAlign: 'auto' }]}
        />
        <Text style={[font.body, { fontSize: 17, color: th.muted }]}>{t('common.currency')}</Text>
        <View style={{ flex: 1 }} />
        {status ? <Pill label={status.label} tone={status.tone} testID="collect.amount.status" /> : null}
      </View>

      <Text style={[font.label, { color: th.muted, marginBottom: 6 }]}>{t('collect.method')}</Text>
      <View style={{ marginBottom: 14 }}>
        <Segmented options={METHODS.map((m) => ({ key: m, label: t(`collect.method.${m}` as MessageKey) }))} value={method} onChange={setMethod} testID="collect.method" label={t('collect.method')} />
      </View>

      {preset ? (
        <View testID="collect.receipt.client" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: th.greenSoft, borderRadius: 14, padding: 12, marginBottom: 18 }}>
          <Icon name="receipt" size={22} color={th.green} />
          <View style={{ flex: 1 }}>
            <Text style={[font.bodyMedium, { color: th.text }]}>{t('collect.receipt.client')}</Text>
            <Text style={[font.caption, { color: th.muted }]}>{t('booking.validateHint')}</Text>
          </View>
        </View>
      ) : receipt ? (
        <View testID="collect.receipt.taken" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: th.greenSoft, borderRadius: 14, padding: 10, marginBottom: 18 }}>
          <Image source={{ uri: receipt }} style={{ width: 44, height: 44, borderRadius: 8 }} cachePolicy="none" />
          <Text style={[font.bodyMedium, { color: th.text, flex: 1 }]}>{t('collect.receiptTaken')}</Text>
          <LinkButton title={t('collect.receiptRemove')} tone="danger" onPress={() => setReceipt(null)} testID="collect.receipt.remove" />
        </View>
      ) : (
        <Tap testID="collect.receipt.capture" label={t(method === 'transfer' ? 'collect.receiptTransfer' : 'collect.receipt')} onPress={() => setCamera(true)} style={{ marginBottom: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: th.brandSoft, borderWidth: 1.5, borderStyle: 'dashed', borderColor: th.brand, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 }}>
            <Icon name="camera" size={22} color={th.brandText} />
            <View style={{ flex: 1 }}>
              <Text style={[font.bodyMedium, { color: th.text }]}>{t(method === 'transfer' ? 'collect.receiptTransfer' : 'collect.receipt')}</Text>
              <Text style={[font.caption, { color: needsReceipt ? th.amber : th.muted }]}>{needsReceipt ? t('collect.receiptRequired', { amount: formatMoney(threshold, locale) }) : t('collect.receiptHint')}</Text>
            </View>
          </View>
        </Tap>
      )}

      {overpay ? (
        <ConfirmCard
          testID="collect.overpay"
          title={t('collect.overpayTitle')}
          body={t('collect.overpayBody', { remaining: formatMoney(overpay.remaining, locale), amount: formatMoney(amount, locale) })}
          confirm={t('collect.overpayConfirm', { amount: formatMoney(amount, locale) })}
          onConfirm={() => void submit(true)}
          onCancel={() => setOverpay(null)}
          loading={busy}
        />
      ) : null}
      {error ? (
        <Text testID="collect.error" accessibilityRole="alert" style={[font.caption, { color: th.red, marginBottom: 10 }]}>
          {error}
        </Text>
      ) : null}
      {!overpay ? <Button title={check === 'invalid' ? t('collect.submitEmpty') : t('collect.submit', { amount: formatMoney(amount, locale) })} onPress={() => void submit(false)} loading={busy} testID="collect.submit.save" /> : null}

      {camera ? (
        <Suspense fallback={null}>
          <ReceiptCamera
            onClose={() => setCamera(false)}
            onDone={(uri) => {
              setReceipt(uri);
              setCamera(false);
            }}
          />
        </Suspense>
      ) : null}
    </View>
  );
}

