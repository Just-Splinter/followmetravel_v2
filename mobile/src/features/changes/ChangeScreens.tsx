import { useEffect, useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { keys } from '@/api/endpoints';
import { endpoints2 } from '@/api/endpoints2';
import { useDossier, useRoles, useToday } from '@/api/queries';
import { useQuoteOptions } from '@/api/queries2';
import type { CancelPreview, ChangePreview, ChangeRequest, DiscountPreview, Settlement } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, ErrorState, errorMessage, FormLabel, Group, Page, Pill, Row, SectionLabel, Segmented, SkeletonRows, Stepper, SumLine, TextArea } from '@/components/ui';
import { cancelLines, changeDisplay, discountMath } from '@/lib/decisions';
import { formatDayMonth, formatMoney, formatPercent, formatShortDate, formatTime, parseAmount } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme } from '@/theme';

const useId = () => (useRoute().params as { id: string }).id;

function useAfterChange(id: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.dossier(id) }),
      qc.invalidateQueries({ queryKey: keys.dossiersAll }),
      qc.invalidateQueries({ queryKey: ['today'] }),
      qc.invalidateQueries({ queryKey: ['pipeline'] }),
    ]);
}

// ---------------------------------------------------------------- validation

/** Validation par le client (mockup Validation): sent, opened, validated, CGV; reminders. */
export function ValidationScreen() {
  useLocale();
  const th = useTheme();
  const id = useId();
  const roles = useRoles();
  const q = useDossier(id);
  const [busy, setBusy] = useState<string | null>(null);
  const v = q.data?.reservation.validation ?? null;
  const steps: { key: string; label: string; at: string | null; hint?: string }[] = [
    { key: 'sent', label: t('validation.sent'), at: v?.sentAt ?? null },
    { key: 'opened', label: t('validation.opened'), at: v?.openedAt ?? null },
    { key: 'validated', label: t('validation.validated'), at: v?.validatedAt ?? null, hint: t('validation.notYetRemind') },
    { key: 'cgv', label: t('validation.cgv'), at: v?.cgvAcceptedAt ?? null },
  ];
  const remind = async (channel: 'whatsapp' | 'email') => {
    setBusy(channel);
    try {
      await endpoints2.remindValidation(id, channel);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('validation.reminded'));
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const s = q.summary;
  return (
    <Page testID="validation.screen" eyebrow={s ? t('validation.kicker', { ref: s.ref ?? '', name: s.clientName }) : undefined} title={t('validation.title')}>
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="validation.error" /> : <SkeletonRows count={4} avatar={false} testID="validation.loading" />
      ) : (
        <>
          <View style={{ marginHorizontal: gutter, marginBottom: 12 }}>
            <Pill label={v?.validatedAt ? t('validation.done') : t('validation.pending')} tone={v?.validatedAt ? 'green' : 'amber'} testID="validation.status" />
          </View>
          <Group testID="validation.steps">
            {steps.map((st, i) => (
              <Row
                key={st.key}
                testID={`validation.step.${st.key}`}
                title={`${st.at ? '✓' : '○'} ${st.label}`}
                caption={st.at ? `${formatShortDate(st.at)} ${formatTime(st.at)}` : (st.hint ?? t('validation.notYet'))}
                captionTone={st.at ? 'green' : st.hint ? 'amber' : 'muted'}
                last={i === steps.length - 1}
              />
            ))}
          </Group>
          {!v?.validatedAt && can(roles, 'editDossier') ? (
            <>
              <SectionLabel label={t('validation.remind')} />
              <View style={{ flexDirection: 'row', gap: 8, marginHorizontal: gutter, marginBottom: 18 }}>
                <View style={{ flex: 1 }}>
                  <Button title={t('common.whatsapp')} icon="whatsapp" variant="tonal" loading={busy === 'whatsapp'} testID="validation.remind.whatsapp" onPress={() => void remind('whatsapp')} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button title={t('common.email')} variant="tonal" loading={busy === 'email'} testID="validation.remind.email" onPress={() => void remind('email')} />
                </View>
              </View>
            </>
          ) : null}
          {q.data.activity.length ? (
            <>
              <SectionLabel label={t('validation.history')} />
              <View testID="validation.history" style={{ marginHorizontal: gutter + 4, gap: 6 }}>
                {q.data.activity.slice(0, 8).map((a, i) => (
                  <Text key={i} style={[font.caption, { color: th.textSoft }]}>
                    {a.message} · {formatTime(a.at)}
                  </Text>
                ))}
              </View>
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- change

/** Modifier un dossier (spec M7, mockup Modifier): server preview (dryRun), then save. */
export function ChangeScreen() {
  const locale = useLocale();
  const th = useTheme();
  const id = useId();
  const nav = useNavigation();
  const roles = useRoles();
  const after = useAfterChange(id);
  const q = useDossier(id);
  const options = useQuoteOptions(q.data?.reservation.packageId);
  const [dateFrom, setDateFrom] = useState<string | null>(null);
  const [category, setCategory] = useState<number | null>(null);
  const [doubles, setDoubles] = useState<number | null>(null);
  const [children, setChildren] = useState<number | null>(null);
  const [preview, setPreview] = useState<ChangePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const r = q.data?.reservation;
  const currentChildren = q.data ? q.data.travelers.filter((x) => x.type === 'child').length : 0;
  const body: ChangeRequest | null = useMemo(() => {
    if (dateFrom === null && category === null && doubles === null && children === null) return null;
    return {
      dryRun: true,
      ...(dateFrom !== null ? { dateFrom } : {}),
      ...(category !== null ? { category } : {}),
      ...(doubles !== null ? { rooms: [{ type: 'double' as const, qty: doubles }] } : {}),
      ...(children !== null ? { children } : {}),
    };
  }, [dateFrom, category, doubles, children]);

  useEffect(() => {
    if (!body) {
      setPreview(null);
      return;
    }
    let live = true;
    setError(null);
    const timer = setTimeout(() => {
      endpoints2
        .change(id, body)
        .then((p) => live && setPreview(p))
        .catch((e) => live && (setPreview(null), setError(errorMessage(e) ?? (e as Error).message)));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, body]);

  const save = async () => {
    if (!body) return;
    setBusy(true);
    try {
      await endpoints2.change(id, { ...body, dryRun: false });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('change.saved'));
      await after();
      nav.goBack();
    } catch (e) {
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  const d = preview ? changeDisplay(preview, q.data?.finance.paid ?? 0) : null;
  const canSave = can(roles, 'editDossier');
  const s = q.summary;
  return (
    <Page
      testID="change.screen"
      eyebrow={s ? [s.ref, s.clientName].filter(Boolean).join(' · ') : undefined}
      title={t('change.title')}
      footer={
        canSave ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button title={t('common.cancel')} variant="tonal" testID="change.footer.cancel" onPress={() => nav.goBack()} />
            </View>
            <View style={{ flex: 1.6 }}>
              <Button title={t('change.save')} disabled={!preview} loading={busy} testID="change.footer.save" onPress={() => void save()} />
            </View>
          </View>
        ) : undefined
      }
    >
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="change.error" /> : <SkeletonRows count={4} avatar={false} testID="change.loading" />
      ) : (
        <View style={{ marginHorizontal: gutter }}>
          {!canSave ? <Text style={[font.caption, { color: th.amber, marginBottom: 8 }]}>{t('change.previewOnly')}</Text> : null}
          <FormLabel>{t('change.departure')}</FormLabel>
          {options.data ? (
            <ChoiceChips
              label={t('change.departure')}
              testID="change.departure"
              value={dateFrom ?? r?.dateFrom ?? null}
              onChange={(v) => setDateFrom(v === r?.dateFrom ? null : v)}
              options={options.data.departures.map((x) => ({ key: x.from, label: x.iso ? formatDayMonth(x.iso, locale) : x.from, disabled: x.closed && x.from !== r?.dateFrom }))}
            />
          ) : options.isPending ? (
            <SkeletonRows count={1} avatar={false} testID="change.options.loading" />
          ) : null}
          {options.data && options.data.categories.length > 1 ? (
            <>
              <FormLabel>{t('change.formula')}</FormLabel>
              <ChoiceChips label={t('change.formula')} testID="change.formula" value={String(category ?? options.data.categories.findIndex((c) => c.label === r?.category))} onChange={(k) => setCategory(Number(k))} options={options.data.categories.map((c) => ({ key: String(c.index), label: c.label }))} />
            </>
          ) : null}
          <FormLabel>{t('change.travelers')}</FormLabel>
          <View style={{ backgroundColor: th.plate, borderRadius: radius.md }}>
            <Stepper label={t('quote.room.double')} testID="change.doubles" value={doubles ?? Math.max(1, Math.ceil((r!.totalPax - currentChildren) / 2))} min={1} max={10} onChange={setDoubles} />
            <Stepper label={t('quote.children')} testID="change.children" value={children ?? currentChildren} max={10} onChange={setChildren} />
          </View>
          {d ? (
            <View testID="change.preview" style={{ marginTop: 16, backgroundColor: th.plate, borderRadius: radius.md, padding: 16 }}>
              <SumLine label={t('change.before')} value={formatMoney(d.before, locale)} testID="change.before" />
              <SumLine label={t('change.after')} value={formatMoney(d.after, locale)} strong testID="change.after" />
              <SumLine label={t('change.delta')} value={`${d.delta > 0 ? '+ ' : ''}${formatMoney(d.delta, locale)}`} tone={d.sign === 'up' ? 'amber' : d.sign === 'down' ? 'green' : undefined} testID="change.delta" />
              <SumLine label={t('change.paid')} value={formatMoney(d.paid, locale)} testID="change.paid" />
              <Text style={[font.small, { color: th.green, marginTop: 6 }]}>✓ {t('change.verified')}</Text>
            </View>
          ) : (
            <Text testID="change.hint" style={[font.caption, { color: th.muted, marginTop: 14 }]}>
              {t('change.noChange')}
            </Text>
          )}
          {error ? (
            <Text testID="change.problem" accessibilityRole="alert" style={[font.caption, { color: th.red, marginTop: 12 }]}>
              {error}
            </Text>
          ) : null}
        </View>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- cancel

const CANCEL_REASONS = ['personal', 'health', 'visa', 'dates', 'other'] as const;

/**
 * Annulation (spec M7, mockup Annulation): reason, settlement, the server's fees and amounts
 * (dryRun), then a second confirmation in the screen. An agent may only create a request.
 */
export function CancelScreen() {
  const locale = useLocale();
  const th = useTheme();
  const id = useId();
  const nav = useNavigation();
  const after = useAfterChange(id);
  const q = useDossier(id);
  const [reason, setReason] = useState<(typeof CANCEL_REASONS)[number] | null>(null);
  const [other, setOther] = useState('');
  const [settlement, setSettlement] = useState<Settlement>('refund');
  const [refund, setRefund] = useState('');
  const [preview, setPreview] = useState<CancelPreview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const refundAmount = settlement === 'partial' ? parseAmount(refund) : undefined;

  useEffect(() => {
    let live = true;
    endpoints2
      .cancel(id, { dryRun: true, settlement, ...(refundAmount !== undefined && Number.isFinite(refundAmount) ? { refundAmount } : {}) })
      .then((p) => live && (setPreview(p), setError(null)))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [id, settlement, refundAmount]);

  const reasonText = reason === 'other' ? other.trim() : reason ? t(`cancel.reason.${reason}` as MessageKey) : '';
  const submit = async () => {
    setBusy(true);
    try {
      const res = await endpoints2.cancel(id, { dryRun: false, reason: reasonText, settlement, ...(refundAmount !== undefined && Number.isFinite(refundAmount) ? { refundAmount } : {}) });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(res.applied ? t('cancel.done') : t('cancel.requested'));
      await after();
      nav.goBack();
    } catch (e) {
      setError(e);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };
  const s = q.summary;
  const pct = preview ? formatPercent(preview.feePercent, locale) : '';
  return (
    <Page
      testID="cancel.screen"
      eyebrow={s ? [s.ref, s.title].filter(Boolean).join(' · ') : undefined}
      title={t('cancel.title')}
      footer={
        preview && !confirming ? (
          <Button
            title={t('cancel.confirm')}
            variant="danger"
            testID="cancel.footer.confirm"
            onPress={() => {
              if (!reasonText) return toast(t('cancel.needReason'), { tone: 'error' });
              setConfirming(true);
            }}
          />
        ) : undefined
      }
    >
      <View style={{ marginHorizontal: gutter }}>
        <FormLabel>{t('cancel.reason')}</FormLabel>
        <ChoiceChips label={t('cancel.reason')} testID="cancel.reason" value={reason} onChange={setReason} options={CANCEL_REASONS.map((k) => ({ key: k, label: t(`cancel.reason.${k}` as MessageKey) }))} />
        {reason === 'other' ? <TextInput testID="cancel.reason.other" accessibilityLabel={t('cancel.reasonOther')} placeholder={t('cancel.reasonOther')} placeholderTextColor={th.muted} value={other} onChangeText={setOther} style={[font.body, { marginTop: 8, height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} /> : null}
        <FormLabel>{t('cancel.settlement')}</FormLabel>
        <Segmented label={t('cancel.settlement')} testID="cancel.settlement" value={settlement} onChange={setSettlement} options={(['refund', 'credit', 'partial'] as Settlement[]).map((k) => ({ key: k, label: t(`cancel.settlement.${k}` as MessageKey) }))} />
        {settlement === 'partial' ? <TextInput testID="cancel.refund.input" accessibilityLabel={t('cancel.refundAmount')} placeholder={t('cancel.refundAmount')} placeholderTextColor={th.muted} keyboardType="decimal-pad" value={refund} onChangeText={setRefund} style={[font.body, { marginTop: 8, height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} /> : null}
      </View>
      {error && !preview ? (
        <View style={{ marginTop: 16 }}>
          <ErrorState error={error} testID="cancel.error" />
        </View>
      ) : null}
      {preview ? (
        <>
          <SectionLabel label={t('cancel.conditions')} />
          <View testID="cancel.preview" style={{ marginHorizontal: gutter, backgroundColor: th.plate, borderRadius: radius.md, padding: 16, marginBottom: 14 }}>
            <Text testID="cancel.tier" style={[font.bodyMedium, { color: th.text, marginBottom: 8 }]}>
              {preview.daysBefore !== null && preview.daysBefore >= 0 ? t('cancel.tier', { days: preview.daysBefore, pct }) : t('cancel.tierPast', { pct })}
            </Text>
            {preview.tiers?.length ? (
              <View testID="cancel.tiers" style={{ marginBottom: 10, gap: 2 }}>
                {preview.tiers.map((tier) => {
                  const on = !!preview.appliedTier && preview.appliedTier.daysBefore === tier.daysBefore && preview.appliedTier.feePercent === tier.feePercent;
                  return (
                    <Text key={`${tier.daysBefore}-${tier.feePercent}`} testID={`cancel.tiers.${tier.daysBefore}${on ? '.applied' : ''}`} style={[on ? font.bodyStrong : font.caption, { color: on ? th.text : th.textSoft }]}>
                      {`${on ? '› ' : ''}${t(tier.daysBefore > 0 ? 'cancel.tierRow' : 'cancel.tierRowLast', { days: tier.daysBefore, pct: formatPercent(tier.feePercent, locale) })}`}
                    </Text>
                  );
                })}
                {preview.policySource ? <Text style={[font.small, { color: th.muted, marginTop: 4 }]}>{t(preview.policySource === 'package' ? 'cancel.policy.package' : 'cancel.policy.agency')}</Text> : null}
              </View>
            ) : null}
            {cancelLines(preview).map((l) => (
              <SumLine key={l.key} label={t(`cancel.line.${l.key}` as MessageKey)} value={`${l.negative ? '− ' : ''}${formatMoney(l.amount, locale)}`} tone={l.negative ? 'red' : undefined} strong={l.key === 'refund'} testID={`cancel.line.${l.key}`} />
            ))}
            {preview.creditExpiresAt ? <Text style={[font.small, { color: th.muted }]}>{t('cancel.creditUntil', { date: formatShortDate(preview.creditExpiresAt) })}</Text> : null}
          </View>
          <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4, marginBottom: 6 }]}>{t('cancel.seats')}</Text>
          {preview.refundAmount > 0 ? <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4, marginBottom: 12 }]}>{t('cancel.refundLater')}</Text> : null}
          {error ? (
            <Text testID="cancel.problem" accessibilityRole="alert" style={[font.caption, { color: th.red, marginHorizontal: gutter + 4 }]}>
              {errorMessage(error) ?? t('error.generic')}
            </Text>
          ) : null}
          {confirming ? (
            <ConfirmCard
              testID="cancel.confirm"
              danger
              title={t('cancel.confirmTitle')}
              body={t('cancel.confirmBody', { fee: formatMoney(preview.fee, locale), settlement: t(`cancel.settlement.${settlement}` as MessageKey) })}
              confirm={t('cancel.confirm')}
              loading={busy}
              onConfirm={() => void submit()}
              onCancel={() => setConfirming(false)}
            />
          ) : null}
        </>
      ) : !error ? (
        <SkeletonRows count={3} avatar={false} testID="cancel.loading" />
      ) : null}
    </Page>
  );
}

// ---------------------------------------------------------------- discount

const DISCOUNT_REASONS = ['loyalty', 'group', 'mistake', 'other'] as const;

/**
 * Geste commercial (spec M7, mockup Remise): amount or percent, reason; within the caller's
 * ceiling it is applied, beyond it becomes a request for the manager (the server decides).
 */
export function DiscountScreen() {
  const locale = useLocale();
  const th = useTheme();
  const id = useId();
  const nav = useNavigation();
  const after = useAfterChange(id);
  const q = useDossier(id);
  const today = useToday();
  const [mode, setMode] = useState<'amount' | 'percent'>('amount');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState<(typeof DISCOUNT_REASONS)[number] | null>(null);
  const [other, setOther] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const total = q.data?.finance.total ?? q.summary?.total ?? 0;
  // Input check only (positive, not above the total): amounts, ceiling and outcome come from the server.
  const m = discountMath({ mode, value: parseAmount(value), total, ceiling: null });
  const typed = m.valid && m.amount > 0;
  const [preview, setPreview] = useState<DiscountPreview | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    if (!typed) return;
    let live = true;
    const timer = setTimeout(() => {
      endpoints2
        .discountPreview(id, mode === 'percent' ? { percent: parseAmount(value) } : { amount: m.amount })
        .then((p) => live && setPreview(p))
        .catch((e) => live && setPreviewError(e));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, mode, value, typed, m.amount]);
  const ceiling = preview ? preview.ceiling : today.data?.settings?.discountCeilingPercent;
  const action = preview?.action ?? null;
  const reasonText = reason === 'other' ? other.trim() : reason ? t(`discount.reason.${reason}` as MessageKey) : '';
  const submit = async () => {
    if (!typed) return setError(t('discount.invalid'));
    if (!preview || action === 'forbidden') return setError(t('discount.forbidden'));
    if (!reasonText) return setError(t('discount.needReason'));
    setError(null);
    setBusy(true);
    try {
      const res = await endpoints2.discount(id, mode === 'percent' ? { percent: parseAmount(value), reason: reasonText } : { amount: m.amount, reason: reasonText });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(res.applied ? t('discount.applied') : t('discount.requested'));
      await after();
      nav.goBack();
    } catch (e) {
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  const s = q.summary;
  return (
    <Page
      testID="discount.screen"
      eyebrow={s ? [s.clientName, s.ref, formatMoney(total, locale)].filter(Boolean).join(' · ') : undefined}
      title={t('discount.title')}
      footer={<Button title={action === 'request' ? t('discount.request') : t('discount.apply')} disabled={!preview || action === 'forbidden'} loading={busy} testID="discount.footer.submit" onPress={() => void submit()} />}
    >
      <View style={{ marginHorizontal: gutter }}>
        <FormLabel>{t('discount.mode')}</FormLabel>
        <Segmented label={t('discount.mode')} testID="discount.mode" value={mode} onChange={setMode} options={[{ key: 'amount', label: t('discount.amount') }, { key: 'percent', label: t('discount.percent') }]} />
        <FormLabel>{t('discount.value')}</FormLabel>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, borderBottomWidth: 1, borderBottomColor: th.border, paddingBottom: 8 }}>
          <TextInput testID="discount.value.input" accessibilityLabel={t('discount.value')} value={value} onChangeText={setValue} keyboardType="decimal-pad" style={[font.figureLg, { fontSize: 32, lineHeight: 38, color: th.text, minWidth: 100, padding: 0, textAlign: 'auto' }]} />
          <Text style={[font.body, { color: th.muted }]}>{mode === 'percent' ? '%' : t('common.currency')}</Text>
        </View>
        {preview ? <Text testID="discount.equals" style={[font.caption, { color: th.textSoft, marginTop: 6 }]}>{t('discount.equals', { amount: formatMoney(preview.amount, locale), pct: formatPercent(preview.percent, locale) })}{preview.cumulativePercent > preview.percent ? ` · ${t('discount.cumulative', { pct: formatPercent(preview.cumulativePercent, locale) })}` : ''}</Text> : null}
        <Text testID="discount.ceiling" style={[font.caption, { color: action === 'request' ? th.amber : action === 'forbidden' ? th.red : th.muted, marginTop: 4 }]}>
          {ceiling === null || ceiling === undefined ? t('discount.noCeiling') : t('discount.ceiling', { pct: formatPercent(ceiling, locale) })}
          {action === 'request' ? ` · ${t('discount.needsApproval')}` : action === 'forbidden' ? ` · ${t('discount.forbidden')}` : ''}
        </Text>
        {previewError ? <Text testID="discount.previewError" accessibilityRole="alert" style={[font.caption, { color: th.red, marginTop: 4 }]}>{errorMessage(previewError) ?? t('error.generic')}</Text> : null}
        <FormLabel>{t('discount.reason')}</FormLabel>
        <ChoiceChips label={t('discount.reason')} testID="discount.reason" value={reason} onChange={setReason} options={DISCOUNT_REASONS.map((k) => ({ key: k, label: t(`discount.reason.${k}` as MessageKey) }))} />
        {reason === 'other' ? <View style={{ marginTop: 8 }}><TextArea label={t('discount.reasonOther')} testID="discount.reason.other" value={other} onChangeText={setOther} /></View> : null}
        <View style={{ marginTop: 16, backgroundColor: th.plate, borderRadius: radius.md, padding: 16 }}>
          <SumLine label={t('discount.newTotal')} value={preview ? formatMoney(preview.totalAfter, locale) : typed ? '…' : formatMoney(total, locale)} strong testID="discount.newTotal" />
          <Text style={[font.small, { color: th.muted, marginTop: 6 }]}>{t('discount.journal')}</Text>
        </View>
        {error ? (
          <Text testID="discount.problem" accessibilityRole="alert" style={[font.caption, { color: th.red, marginTop: 12 }]}>
            {error}
          </Text>
        ) : null}
      </View>
    </Page>
  );
}
