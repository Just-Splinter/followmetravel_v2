import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { keys } from '@/api/endpoints';
import { endpoints4 } from '@/api/endpoints4';
import { useRoles, useToday } from '@/api/queries';
import type { BookingDetail, DossierDetail, PaymentProof } from '@/api/types';
import { Sheet, toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, errorMessage, Field, FormLabel, LinkButton, Pill, Stepper, TextArea } from '@/components/ui';
import { ageMinutes, bookingActions, bookingBadge, cancelKey, countdownOf, DECLINE_REASONS, formatDuration, offerDefaults, partyLine, pendingProofs, proofMethodLabel, proofPaymentMethod, REJECT_REASONS, roomsLine, stepDeadline, triggerLabel } from '@/lib/booking';
import { openPrivateFile } from '@/lib/files';
import { formatMoney, formatNumber, formatShortDate, formatTime, parseAmount } from '@/lib/format';
import { t, type Locale, type MessageKey } from '@/lib/i18n';
import { font, fontFamily, gutter, radius, space, useTheme } from '@/theme';
import { openCollect } from '../payments/collectStore';

/** A clock for countdowns: re-renders every 30 s while the panel is on screen. */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** After an action: the dossier, the lists and Aujourd'hui are read again from the API. */
function useRefresh(id: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.dossier(id) }),
      qc.invalidateQueries({ queryKey: keys.dossiersAll }),
      qc.invalidateQueries({ queryKey: ['today'] }),
      qc.invalidateQueries({ queryKey: ['pipeline'] }),
    ]);
}

/** A refused action: its reason; a dossier that moved on meanwhile is reloaded at once. */
function failed(e: unknown, refresh: () => Promise<unknown>) {
  const code = (e as { code?: string | null })?.code;
  if (code === 'invalid_step' || code === 'offer_changed' || code === 'offer_expired' || code === 'payment_expired') void refresh();
  toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
}

type Dialog = 'offer' | 'alternative' | 'decline' | { reject: string } | null;

/**
 * « Pré-réservation » block of a dossier (docs/parcours-reservation.md §9), driven by
 * `booking`: what the client asked, the step and its countdown, and the actions of the step —
 * send the offer as requested, propose another price, decline, record the payment, check the
 * client's receipt (see it, validate = record the payment, refuse), send a message again. The
 * advisor often does this on the phone with the client: one screen, defaults prefilled.
 */
export function BookingPanel({ d, locale }: { d: DossierDetail; locale: Locale }) {
  const th = useTheme();
  const roles = useRoles();
  const now = useNow();
  const refresh = useRefresh(d.summary.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const b = d.booking;
  if (!b) return null;
  const id = d.summary.id;
  const badge = bookingBadge(b);
  const actions = bookingActions(b, roles);
  const deadline = stepDeadline(b);
  const countdown = countdownOf(deadline, now);
  const proofs = pendingProofs(b);
  const otherProofs = b.paymentProofs.filter((p) => !proofs.includes(p));
  const age = ageMinutes(b.receivedAt, now);
  const lateReview = b.step === 'review' && (b.reviewOverdue || (!!b.reviewDueAt && Date.parse(b.reviewDueAt) <= now));
  const alertHours = offerDefaults(b).reviewAlertHours;

  return (
    <View testID="dossier.booking" accessibilityLabel={t('booking.title')} style={{ marginHorizontal: gutter, marginBottom: 14, padding: space.lg, borderRadius: radius.lg, backgroundColor: th.plate, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={[font.label, { color: th.muted }]} accessibilityRole="header">
          {t('booking.title')}
        </Text>
        {badge ? <Pill label={badge.label} tone={badge.tone} testID={`dossier.booking.step.${badge.key}`} /> : null}
      </View>

      {b.step === 'review' ? (
        <Text testID="dossier.booking.age" accessibilityRole={lateReview ? 'alert' : undefined} style={[font.caption, { color: lateReview ? th.red : th.textSoft, fontFamily: lateReview ? fontFamily.semibold : fontFamily.regular }]}>
          {`${t('booking.receivedAgo', { duration: formatDuration(age) })} · ${lateReview ? t('booking.reviewLate', { hours: alertHours }) : t('booking.reviewHint', { hours: alertHours })}`}
        </Text>
      ) : null}

      {deadline && countdown ? (
        <Text testID="dossier.booking.countdown" accessibilityRole="timer" accessibilityLiveRegion="polite" style={[font.caption, { color: countdown.expired ? th.muted : countdown.urgent ? th.red : th.amber, fontFamily: fontFamily.semibold }]}>
          {`${b.step === 'offer' ? t('booking.acceptBy', { date: formatShortDate(deadline), time: formatTime(deadline) }) : t('booking.payBy', { amount: formatMoney(b.deposit, locale), date: formatShortDate(deadline), time: formatTime(deadline) })} · ${countdown.expired ? t('booking.expired') : t('booking.left', { duration: formatDuration(countdown.minutes) })}`}
        </Text>
      ) : null}
      {b.step === 'payment_review' ? (
        <Text testID="dossier.booking.paused" style={[font.caption, { color: th.textSoft }]}>
          {t('booking.proofWait')}
        </Text>
      ) : null}
      {b.cancellation ? (
        <Text testID="dossier.booking.reason" style={[font.caption, { color: th.text }]}>
          <Text style={{ fontFamily: fontFamily.semibold }}>{t(cancelKey(b.cancellation.reason))}</Text>
          {b.cancellation.note ? ` — ${b.cancellation.note}` : ''}
          {b.cancellation.at ? ` · ${formatShortDate(b.cancellation.at)} ${formatTime(b.cancellation.at)}` : ''}
        </Text>
      ) : null}

      <RequestBlock b={b} locale={locale} />
      {b.offer ? <OfferSent b={b} locale={locale} /> : null}

      {proofs.map((p) => (
        <ProofCard key={p.id} p={p} dossierId={id} locale={locale} onValidate={() => openCollect(id, { amount: p.amount, method: proofPaymentMethod(p.method), receiptFileId: p.fileId })} onReject={() => setDialog({ reject: p.id })} />
      ))}
      {otherProofs.map((p) => (
        <Text key={p.id} testID={`dossier.booking.proof.${p.id}`} style={[font.small, { color: th.muted }]}>
          {[p.at ? t('booking.proofLine', { date: formatShortDate(p.at), time: formatTime(p.at) }) : null, p.amount ? formatMoney(p.amount, locale) : null, p.status === 'rejected' ? t('booking.proof.rejected', { reason: p.reason ?? '—' }) : t('booking.proof.accepted')].filter(Boolean).join(' · ')}
        </Text>
      ))}

      {actions.includes('offer') ? (
        <View style={{ gap: 8, marginTop: 4 }}>
          <Button title={t('booking.action.offer')} onPress={() => setDialog('offer')} testID="dossier.booking.action.offer" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button title={t('booking.action.alternative')} variant="tonal" onPress={() => setDialog('alternative')} testID="dossier.booking.action.alternative" />
            </View>
            <View style={{ flex: 1 }}>
              <Button title={t('booking.action.decline')} variant="danger" onPress={() => setDialog('decline')} testID="dossier.booking.action.decline" />
            </View>
          </View>
        </View>
      ) : actions.includes('decline') ? (
        <View style={{ alignItems: 'flex-start' }}>
          <LinkButton title={t('booking.action.decline')} tone="danger" onPress={() => setDialog('decline')} testID="dossier.booking.action.decline" />
        </View>
      ) : null}
      {actions.includes('collect') ? <Button title={t('booking.action.collect')} variant={proofs.length ? 'tonal' : 'ink'} onPress={() => openCollect(id)} testID="dossier.booking.action.collect" /> : null}
      {actions.includes('resend') ? <Resend b={b} dossierId={id} refresh={refresh} /> : null}

      {dialog === 'offer' || dialog === 'alternative' ? <OfferSheet d={d} b={b} alternative={dialog === 'alternative'} locale={locale} onClose={() => setDialog(null)} refresh={refresh} /> : null}
      {dialog === 'decline' ? <ReasonSheet kind="decline" d={d} b={b} onClose={() => setDialog(null)} refresh={refresh} /> : null}
      {dialog && typeof dialog === 'object' ? <ReasonSheet kind="reject" proofId={dialog.reject} d={d} b={b} onClose={() => setDialog(null)} refresh={refresh} /> : null}
    </View>
  );
}

/** What the client asked for, as sent from the site (an alternative does not change it). */
function RequestBlock({ b, locale }: { b: BookingDetail; locale: Locale }) {
  const th = useTheme();
  const r = b.request;
  const stay = [r.hotelName && r.hotelName !== r.formula ? r.hotelName : null, r.formula || null].filter(Boolean).join(' · ');
  const rooms = roomsLine(r.places ?? r.rooms);
  const lines: { key: string; text: string; tone?: string }[] = [
    { key: 'stay', text: [stay, rooms].filter(Boolean).join(' — ') },
    { key: 'party', text: partyLine(r.party) },
    { key: 'total', text: t('booking.requestTotal', { amount: formatMoney(r.total, locale) }) },
    ...(r.supplements.length ? [{ key: 'supplements', text: r.supplements.map((s) => `${s.label} × ${s.persons}`).join(', ') }] : []),
    ...(r.departureSupplement ? [{ key: 'departureSupplement', text: t('booking.departureSupplement', { amount: formatMoney(r.departureSupplement, locale) }) }] : []),
    ...(r.wholeRoom ? [{ key: 'wholeRoom', text: t('booking.wholeRoom') }] : []),
    ...(r.onRequest ? [{ key: 'onRequest', text: t('booking.onRequest'), tone: th.amber }] : []),
    ...(r.notes ? [{ key: 'note', text: t('booking.clientNote', { note: r.notes }) }] : []),
  ].filter((l) => l.text);
  return (
    <View testID="dossier.booking.request" style={{ gap: 3, paddingTop: 4 }}>
      <Text style={[font.captionMedium, { color: th.text }]}>{t('booking.request')}</Text>
      {lines.map((l) => (
        <Text key={l.key} testID={`dossier.booking.request.${l.key}`} style={[font.caption, { color: l.tone ?? th.textSoft }]}>
          {l.text}
        </Text>
      ))}
    </View>
  );
}

function OfferSent({ b, locale }: { b: BookingDetail; locale: Locale }) {
  const th = useTheme();
  const o = b.offer!;
  return (
    <View testID="dossier.booking.offerSent" style={{ gap: 3, paddingTop: 4 }}>
      <Text style={[font.captionMedium, { color: th.text }]}>
        {t('booking.offerSent', { version: o.version, amount: formatMoney(o.total, locale) })}
        {o.alternative ? ` · ${t('booking.offerAlternative')}` : ''}
      </Text>
      {o.changes.map((c, i) => (
        <Text key={i} style={[font.caption, { color: th.textSoft }]}>
          {c}
        </Text>
      ))}
      {o.note ? <Text style={[font.caption, { color: th.textSoft }]}>{t('booking.offerNote', { note: o.note })}</Text> : null}
      {o.acceptedAt ? <Text style={[font.caption, { color: th.green }]}>{t('booking.offerAccepted', { date: formatShortDate(o.acceptedAt), time: formatTime(o.acceptedAt) })}</Text> : null}
    </View>
  );
}

/** A receipt the client deposited: see it (signed link, audited), validate it, or refuse it. */
function ProofCard({ p, dossierId, locale, onValidate, onReject }: { p: PaymentProof; dossierId: string; locale: Locale; onValidate: () => void; onReject: () => void }) {
  const th = useTheme();
  const [opening, setOpening] = useState(false);
  const view = async () => {
    setOpening(true);
    try {
      await openPrivateFile(p.fileId, dossierId);
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setOpening(false);
    }
  };
  const caption = [p.amount ? formatMoney(p.amount, locale) : t('booking.proofNoAmount'), proofMethodLabel(p.method), p.at ? t('booking.proofLine', { date: formatShortDate(p.at), time: formatTime(p.at) }) : null].filter(Boolean).join(' · ');
  return (
    <View testID={`dossier.booking.proof.${p.id}`} style={{ backgroundColor: th.amberSoft, borderRadius: radius.md, padding: 12, gap: 8 }}>
      <View>
        <Text style={[font.bodyMedium, { color: th.text }]}>{t('booking.proofs')}</Text>
        <Text style={[font.caption, { color: th.textSoft }]}>{caption}</Text>
      </View>
      <LinkButton title={t('booking.proof.view')} onPress={() => void (opening ? undefined : view())} testID={`dossier.booking.proof.${p.id}.view`} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button title={t('booking.proof.validate')} onPress={onValidate} testID={`dossier.booking.proof.${p.id}.validate`} label={`${t('booking.proof.validate')} : ${caption}`} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={t('booking.proof.reject')} variant="danger" onPress={onReject} testID={`dossier.booking.proof.${p.id}.reject`} label={`${t('booking.proof.reject')} : ${caption}`} />
        </View>
      </View>
    </View>
  );
}

/** « Renvoyer le message »: the message of the step (a choice when there are several), confirmed. */
function Resend({ b, dossierId, refresh }: { b: BookingDetail; dossierId: string; refresh: () => Promise<unknown> }) {
  const [chosen, setChosen] = useState<string>(b.resend[0]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const trigger = b.resend.includes(chosen) ? chosen : b.resend[0];
  const send = async () => {
    setBusy(true);
    try {
      const out = await endpoints4.resend(dossierId, trigger);
      if (out?.sent === false) toast(t('booking.resendFailed', { reason: out.reason ?? '—' }), { tone: 'error' });
      else toast(t('booking.resent'));
      setConfirming(false);
    } catch (e) {
      failed(e, refresh);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 8 }}>
      {b.resend.length > 1 ? <ChoiceChips options={b.resend.map((k) => ({ key: k, label: triggerLabel(k) }))} value={trigger} onChange={setChosen} testID="dossier.booking.resend.choice" label={t('booking.action.resend')} /> : null}
      {confirming ? (
        <View style={{ marginHorizontal: -gutter }}>
          <ConfirmCard testID="dossier.booking.resendConfirm" title={t('booking.resendTitle', { label: triggerLabel(trigger) })} body={t('booking.resendBody')} confirm={t('booking.resendConfirm')} loading={busy} onConfirm={() => void send()} onCancel={() => setConfirming(false)} />
        </View>
      ) : (
        <View style={{ alignItems: 'flex-start' }}>
          <LinkButton title={b.resend.length > 1 ? t('booking.action.resend') : `${t('booking.action.resend')} · ${triggerLabel(trigger)}`} onPress={() => setConfirming(true)} testID="dossier.booking.resend" />
        </View>
      )}
    </View>
  );
}

/**
 * « Envoyer l'offre » (as requested) or « Proposer une alternative » (another total). Delays in
 * opening hours, prefilled with the agency's; a note for the client; a confirmation before the
 * message leaves.
 */
function OfferSheet({ d, b, alternative, locale, onClose, refresh }: { d: DossierDetail; b: BookingDetail; alternative: boolean; locale: Locale; onClose: () => void; refresh: () => Promise<unknown> }) {
  const th = useTheme();
  const today = useToday();
  const defaults = offerDefaults(b, today.data?.settings);
  const [acceptHours, setAcceptHours] = useState(defaults.acceptHours);
  const [payHours, setPayHours] = useState(defaults.payHours);
  const [note, setNote] = useState('');
  const [totalText, setTotalText] = useState(formatNumber(b.request.total || d.finance.total || 0));
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const total = parseAmount(totalText);
  const prefix = 'booking.offer';

  const check = () => {
    setError(null);
    if (alternative) {
      if (!Number.isFinite(total) || total <= 0) return setError(t('booking.offer.totalInvalid'));
      if (Math.round(total) === Math.round(b.request.total)) return setError(t('booking.offer.sameTotal'));
    }
    setConfirming(true);
  };
  const send = async () => {
    setBusy(true);
    try {
      await endpoints4.sendOffer(d.summary.id, { acceptHours, payHours, note, ...(alternative ? { total } : {}) });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t(alternative ? 'booking.offer.sentAlt' : 'booking.offer.sent'));
      onClose();
      await refresh();
    } catch (e) {
      setConfirming(false);
      failed(e, refresh);
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      testID={`${prefix}.sheet`}
      label={t(alternative ? 'booking.offer.titleAlt' : 'booking.offer.title')}
      footer={!confirming ? <Button title={t(alternative ? 'booking.offer.submitAlt' : 'booking.offer.submit')} onPress={check} testID={`${prefix}.submit`} /> : undefined}
    >
      <Text style={[font.title, { color: th.text, marginBottom: 4 }]} accessibilityRole="header">
        {t(alternative ? 'booking.offer.titleAlt' : 'booking.offer.title')}
      </Text>
      <Text style={[font.caption, { color: th.muted, marginBottom: 8 }]}>{t(alternative ? 'booking.offer.helpAlt' : 'booking.offer.help')}</Text>
      <Text style={[font.caption, { color: th.textSoft, marginBottom: 6 }]}>{t('booking.requestTotal', { amount: formatMoney(b.request.total, locale) })}</Text>
      {alternative ? (
        <View style={{ marginTop: 8 }}>
          <Field label={t('booking.offer.total')} testID={`${prefix}.total`} value={totalText} onChangeText={(v) => setTotalText(v)} keyboardType="number-pad" selectTextOnFocus />
        </View>
      ) : null}
      <FormLabel>{t('booking.offer.hoursCaption')}</FormLabel>
      <View style={{ backgroundColor: th.bg, borderRadius: radius.md }}>
        <Stepper label={t('booking.offer.acceptHours')} caption={`${acceptHours} h`} value={acceptHours} onChange={setAcceptHours} min={1} max={72} testID={`${prefix}.acceptHours`} />
        <Stepper label={t('booking.offer.payHours')} caption={`${payHours} h`} value={payHours} onChange={setPayHours} min={1} max={240} testID={`${prefix}.payHours`} />
      </View>
      <FormLabel>{t('booking.offer.note')}</FormLabel>
      <TextArea label={t('booking.offer.note')} testID={`${prefix}.note`} value={note} onChangeText={setNote} maxLength={1000} />
      {error ? (
        <Text testID={`${prefix}.error`} accessibilityRole="alert" style={[font.caption, { color: th.red, marginTop: 10 }]}>
          {error}
        </Text>
      ) : null}
      {confirming ? (
        <View style={{ marginTop: 14, marginHorizontal: -gutter }}>
          <ConfirmCard
            testID={`${prefix}.confirm`}
            title={t('booking.offer.confirmTitle', { name: d.summary.clientName })}
            body={`${alternative ? `${formatMoney(total, locale)} · ` : ''}${t('booking.offer.confirmBody', { accept: acceptHours, pay: payHours })}`}
            confirm={t(alternative ? 'booking.offer.submitAlt' : 'booking.offer.submit')}
            loading={busy}
            onConfirm={() => void send()}
            onCancel={() => setConfirming(false)}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

/** « Refuser » the pre-reservation, or « Refuser le reçu » (with a new payment delay): a reason for the client. */
function ReasonSheet({ kind, proofId, d, b, onClose, refresh }: { kind: 'decline' | 'reject'; proofId?: string; d: DossierDetail; b: BookingDetail; onClose: () => void; refresh: () => Promise<unknown> }) {
  const th = useTheme();
  const today = useToday();
  const [reason, setReason] = useState('');
  const [preset, setPreset] = useState<string | null>(null);
  const [payHours, setPayHours] = useState(b.offer?.payHours || offerDefaults(b, today.data?.settings).payHours);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const prefix = `booking.${kind}`;
  const presets = (kind === 'decline' ? DECLINE_REASONS : REJECT_REASONS).map((k) => ({ key: k as string, label: t(`booking.${kind}.reason.${k}` as MessageKey) }));

  const check = () => {
    setError(null);
    if (!reason.trim()) return setError(t('booking.reasonRequired'));
    setConfirming(true);
  };
  const send = async () => {
    setBusy(true);
    try {
      if (kind === 'decline') await endpoints4.decline(d.summary.id, reason);
      else await endpoints4.rejectProof(d.summary.id, proofId!, reason, payHours);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t(kind === 'decline' ? 'booking.declined' : 'booking.rejected'));
      onClose();
      await refresh();
    } catch (e) {
      setConfirming(false);
      failed(e, refresh);
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} testID={`${prefix}.sheet`} label={t(`booking.${kind}.title` as MessageKey)} footer={!confirming ? <Button title={t(`booking.${kind}.submit` as MessageKey)} variant="danger" onPress={check} testID={`${prefix}.submit`} /> : undefined}>
      <Text style={[font.title, { color: th.text, marginBottom: 4 }]} accessibilityRole="header">
        {t(`booking.${kind}.title` as MessageKey)}
      </Text>
      <Text style={[font.caption, { color: th.muted, marginBottom: 8 }]}>{t(`booking.${kind}.help` as MessageKey)}</Text>
      <FormLabel>{t(`booking.${kind}.reason` as MessageKey)}</FormLabel>
      <ChoiceChips
        options={presets}
        value={preset}
        onChange={(k) => {
          setPreset(k);
          setReason(presets.find((p) => p.key === k)?.label ?? '');
        }}
        testID={`${prefix}.preset`}
        label={t(`booking.${kind}.reason` as MessageKey)}
      />
      <View style={{ marginTop: 10 }}>
        <TextArea label={t(`booking.${kind}.reason` as MessageKey)} testID={`${prefix}.reason`} value={reason} onChangeText={setReason} maxLength={500} />
      </View>
      {kind === 'reject' ? (
        <>
          <FormLabel>{t('booking.offer.hoursCaption')}</FormLabel>
          <View style={{ backgroundColor: th.bg, borderRadius: radius.md }}>
            <Stepper label={t('booking.reject.payHours')} caption={`${payHours} h`} value={payHours} onChange={setPayHours} min={1} max={240} testID={`${prefix}.payHours`} />
          </View>
        </>
      ) : null}
      {error ? (
        <Text testID={`${prefix}.error`} accessibilityRole="alert" style={[font.caption, { color: th.red, marginTop: 10 }]}>
          {error}
        </Text>
      ) : null}
      {confirming ? (
        <View style={{ marginTop: 14, marginHorizontal: -gutter }}>
          <ConfirmCard
            testID={`${prefix}.confirm`}
            danger
            title={kind === 'decline' ? t('booking.decline.confirmTitle', { name: d.summary.clientName }) : t('booking.reject.confirmTitle')}
            body={kind === 'decline' ? t('booking.decline.confirmBody') : t('booking.reject.confirmBody', { hours: payHours })}
            confirm={t(`booking.${kind}.submit` as MessageKey)}
            loading={busy}
            onConfirm={() => void send()}
            onCancel={() => setConfirming(false)}
          />
        </View>
      ) : null}
    </Sheet>
  );
}
