import { lazy, Suspense, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { ApiError } from '@/api/client';
import { endpoints } from '@/api/endpoints';
import { endpoints3, keys3 } from '@/api/endpoints3';
import { useRoles } from '@/api/queries';
import { useOmra, usePilgrims } from '@/api/queries3';
import type { OmraProgram, Pilgrim, PilgrimStep, PilgrimsResponse, RoomKind } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, EmptyState, ErrorState, errorMessage, Group, LinkButton, Page, Pill, ProgressBar, Row, SectionLabel, Segmented, SkeletonRows, Toggle } from '@/components/ui';
import { formatDayMonth, formatMoney, formatShortDate, parseAmount, ratio } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { PILGRIM_CHECKS, pilgrimDone, pilgrimDoneCount, sortPilgrims, STEP_STATUSES } from '@/lib/ops';
import { can } from '@/lib/permissions';
import { openPrivateFile } from '@/lib/files';

const StepCamera = lazy(() => import('../payments/ReceiptCamera'));
/** Steps that carry a document: sent to the private bucket with the step as `purpose`. */
const FILE_STEPS: PilgrimStep[] = ['photo', 'visa', 'vaccine'];
/**
 * The « manager alerted » announcement: only when this change is the refusal of the visa. The API's
 * `alert` stays true as long as the dossier is flagged (any later step change returns it). Pure, tested.
 */
export const announcesRefusal = (step: PilgrimStep, status: string, alert: boolean) => alert && step === 'visa' && status === 'refused';

/** Status recorded with a document (the visa keeps its own status). Pure, tested. */
export const statusWithFile = (step: PilgrimStep, current: string) => (step === 'visa' ? current : 'received');
/** The upload of a step's photo: private bucket, `purpose` = the step (vaccine, photo, visa). Pure, tested. */
export function stepUploadForm(step: PilgrimStep, uri: string, dossierId: string): FormData {
  const form = new FormData();
  form.append('file', { uri, name: `${step}.jpg`, type: 'image/jpeg' } as unknown as Blob);
  form.append('purpose', step);
  form.append('reservationId', dossierId);
  return form;
}
import { font, gutter, radius, useTheme } from '@/theme';

const ROOMS: RoomKind[] = ['quad', 'triple', 'double', 'single'];

/**
 * Programme Omra (spec M9, mockup OmraProgramme): formulas with their seats and prices, « Dernières
 * places », closing a formula, a last-minute price (confirmed, audited, existing dossiers keep
 * theirs), the departures and their pilgrims. Manager only for changes.
 */
export function OmraProgramScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const { id } = useRoute().params as { id: string };
  const q = useOmra(id);
  const admin = can(roles, 'closeDepartureSales');
  const [closing, setClosing] = useState<OmraProgram['formulas'][number] | null>(null);
  const [pricing, setPricing] = useState<{ formulaId: string; room: RoomKind; value: string } | null>(null);
  const [confirmPrice, setConfirmPrice] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = q.data;
  const save = async (fn: () => Promise<OmraProgram>, done: string) => {
    setBusy(true);
    try {
      qc.setQueryData(keys3.omra(id), await fn());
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
  const formula = pricing && p ? p.formulas.find((f) => f.id === pricing.formulaId) : null;
  const newPrice = pricing ? parseAmount(pricing.value) : NaN;
  return (
    <Page testID="omra.screen" eyebrow={p ? t('omra.kicker', { year: String(p.hijriYear ?? '') }) : undefined} title={p?.title}>
      {!p ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="omra.error" /> : <SkeletonRows count={4} avatar={false} testID="omra.loading" />
      ) : (
        <>
          <View style={{ marginHorizontal: gutter, marginBottom: 14, flexDirection: 'row', gap: 8 }}>
            <Pill label={p.status === 'published' ? t('omra.published') : t('omra.draft')} tone={p.status === 'published' ? 'green' : 'inset'} testID="omra.status" />
            {p.lastSeats ? <Pill label={t('omra.lastSeats')} tone="brand" /> : null}
          </View>
          <SectionLabel label={t('omra.formulas')} />
          <Group testID="omra.formulas">
            {p.formulas.map((f, i) => {
              const min = Math.min(...Object.values(f.prices).filter((v): v is number => typeof v === 'number' && v > 0));
              return (
                <Row
                  key={f.id}
                  testID={`omra.formula.${f.id}`}
                  title={f.tierLabel}
                  caption={[f.makkah, f.madinah].filter(Boolean).join(' · ') + (Number.isFinite(min) ? ` · ${t('omra.from', { amount: formatMoney(min, locale) })}` : '')}
                  trailing={<View style={{ alignItems: 'flex-end', gap: 4 }}>{f.closed ? <Pill label={t('omra.closed')} tone="red" /> : <Text style={[font.captionMedium, { color: th.text }]}>{t('omra.sold', { count: f.sold })}</Text>}{admin ? <LinkButton title={f.closed ? t('omra.reopen') : t('omra.close')} testID={`omra.formula.${f.id}.toggle`} onPress={() => (f.closed ? void save(() => endpoints3.patchFormula(id, f.id, { closed: false }), t('omra.reopened')) : setClosing(f))} /> : null}</View>}
                  last={i === p.formulas.length - 1}
                />
              );
            })}
          </Group>
          {closing ? (
            <ConfirmCard testID="omra.closeFormula" danger title={t('omra.closeTitle', { name: closing.tierLabel })} body={t('omra.closeBody')} confirm={t('omra.close')} loading={busy} onCancel={() => setClosing(null)} onConfirm={() => void save(() => endpoints3.patchFormula(id, closing.id, { closed: true }), t('omra.closedToast')).then(() => setClosing(null))} />
          ) : null}
          {admin ? (
            <>
              <SectionLabel label={t('omra.sales')} />
              <Group testID="omra.sales">
                <Row testID="omra.lastSeats" title={t('omra.lastSeatsToggle')} caption={t('omra.lastSeatsHint')} trailing={<Toggle value={p.lastSeats} label={t('omra.lastSeatsToggle')} testID="omra.lastSeats.toggle" onChange={(v) => void save(() => endpoints3.patchOmra(id, { lastSeats: v }), t('notifications.saved'))} />} />
                <Row testID="omra.price" title={t('omra.lastMinutePrice')} caption={t('omra.lastMinuteHint')} trailing={<LinkButton title={t('common.edit')} testID="omra.price.edit" onPress={() => setPricing({ formulaId: p.formulas.find((f) => !f.closed)?.id ?? p.formulas[0].id, room: 'quad', value: '' })} />} last />
              </Group>
              {pricing && formula ? (
                <View testID="omra.priceForm" style={{ marginHorizontal: gutter, marginBottom: 14, gap: 10 }}>
                  <ChoiceChips label={t('omra.formulas')} testID="omra.price.formula" value={pricing.formulaId} onChange={(formulaId) => setPricing({ ...pricing, formulaId })} options={p.formulas.filter((f) => !f.closed).map((f) => ({ key: f.id, label: f.tierLabel }))} />
                  <Segmented compact label={t('omra.room')} testID="omra.price.room" value={pricing.room} onChange={(room) => setPricing({ ...pricing, room })} options={ROOMS.filter((r) => formula.prices[r]).map((r) => ({ key: r, label: t(`omra.room.${r}` as MessageKey) }))} />
                  <Text style={[font.caption, { color: th.textSoft }]}>{t('omra.currentPrice', { amount: formatMoney(formula.prices[pricing.room] ?? 0, locale) })}</Text>
                  <TextInput testID="omra.price.input" accessibilityLabel={t('omra.newPrice')} placeholder={t('omra.newPrice')} placeholderTextColor={th.muted} keyboardType="decimal-pad" value={pricing.value} onChangeText={(value) => setPricing({ ...pricing, value })} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
                  {confirmPrice && Number.isFinite(newPrice) ? (
                    <ConfirmCard
                      testID="omra.price.confirm"
                      title={t('omra.priceConfirmTitle', { name: formula.tierLabel, before: formatMoney(formula.prices[pricing.room] ?? 0, locale), after: formatMoney(newPrice, locale) })}
                      body={t('omra.priceConfirmBody')}
                      confirm={t('omra.applyPrice')}
                      loading={busy}
                      onCancel={() => setConfirmPrice(false)}
                      onConfirm={() =>
                        void save(() => endpoints3.patchFormula(id, formula.id, { prices: { ...formula.prices, [pricing.room]: newPrice }, confirm: true }), t('omra.priceApplied')).then((ok) => {
                          if (ok) setPricing(null);
                          setConfirmPrice(false);
                        })
                      }
                    />
                  ) : (
                    <Button title={t('omra.applyPrice')} testID="omra.price.apply" disabled={!(newPrice > 0)} onPress={() => setConfirmPrice(true)} />
                  )}
                </View>
              ) : null}
            </>
          ) : null}
          <SectionLabel label={t('omra.departures')} />
          <Group testID="omra.departures">
            {p.departures.map((d, i) => (
              <Row
                key={d.id}
                testID={`omra.departure.${d.from}`}
                title={`${formatDayMonth(d.from, locale)}${d.to ? ` → ${formatDayMonth(d.to, locale)}` : ''}`}
                caption={d.capacity ? t('departures.places', { sold: d.sold, capacity: d.capacity }) : t('departures.placesOpen', { sold: d.sold })}
                onPress={() => (nav.navigate as (n: string, x: object) => void)('Pilgrims', { programId: id, from: d.from, title: p.title })}
                last={i === p.departures.length - 1}
              />
            ))}
          </Group>
        </>
      )}
    </Page>
  );
}

/** The group of a departure (mockup Groupe › étapes): « 38 visas acceptés sur 41 », who blocks. */
export function PilgrimsScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const { programId, from, title } = useRoute().params as { programId: string; from: string; title?: string };
  const q = usePilgrims(programId, from);
  const d = q.data;
  return (
    <Page testID="pilgrims.screen" eyebrow={[title, formatDayMonth(from, locale)].filter(Boolean).join(' · ')} title={t('omra.group')}>
      {!d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="pilgrims.error" /> : <SkeletonRows count={4} testID="pilgrims.loading" />
      ) : d.pilgrims.length === 0 ? (
        <EmptyState title={t('departures.noTravelers')} testID="pilgrims.empty" />
      ) : (
        <>
          <GroupSummary s={d.summary} />
          <Group testID="pilgrims.list">
            {sortPilgrims(d.pilgrims).map((pl, i) => (
              <Row
                key={`${pl.dossierId}:${pl.travelerId}`}
                testID={`pilgrims.row.${pl.dossierId}.${pl.travelerId}`}
                title={pl.name}
                caption={t('omra.stepsDone', { done: pilgrimDoneCount(pl), total: PILGRIM_CHECKS.length })}
                captionTone={pilgrimDoneCount(pl) === PILGRIM_CHECKS.length ? 'green' : 'amber'}
                trailing={pl.steps.visa?.status === 'refused' ? <Pill label={t('omra.visa.refused')} tone="red" /> : null}
                onPress={() => (nav.navigate as (n: string, x: object) => void)('Pilgrim', { programId, from, dossierId: pl.dossierId, travelerId: pl.travelerId })}
                last={i === d.pilgrims.length - 1}
              />
            ))}
          </Group>
          <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4 }]}>{t('omra.groupHint')}</Text>
        </>
      )}
    </Page>
  );
}

function GroupSummary({ s }: { s: PilgrimsResponse['summary'] }) {
  const th = useTheme();
  return (
    <View testID="pilgrims.summary" style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.plate, borderRadius: radius.md, padding: 16, gap: 8 }}>
      <Text style={[font.subtitle, { color: th.text }]}>{t('omra.visasAccepted', { accepted: s.visaAccepted, total: s.total })}</Text>
      <ProgressBar value={ratio(s.visaAccepted, s.total)} color={th.green} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {s.visaPending ? <Pill label={t('omra.visaPending', { count: s.visaPending })} tone="amber" /> : null}
        {s.visaRefused ? <Pill label={t('omra.visaRefusedCount', { count: s.visaRefused })} tone="red" /> : null}
        {s.passportMissing ? <Pill label={t('departures.missingPassports', { count: s.passportMissing })} tone="amber" /> : null}
        {s.vaccineMissing ? <Pill label={t('omra.vaccineMissing', { count: s.vaccineMissing })} tone="amber" /> : null}
        {s.photoMissing ? <Pill label={t('omra.photoMissing', { count: s.photoMissing })} tone="amber" /> : null}
      </View>
    </View>
  );
}

/**
 * Étapes d'un pèlerin (mockup Pelerin): passport, photo, visa, vaccine, briefing, payment. Each
 * step is set here (audited by the API); a refused visa alerts the manager and flags the dossier.
 */
export function PilgrimScreen() {
  const locale = useLocale();
  const th = useTheme();
  const qc = useQueryClient();
  const roles = useRoles();
  const { programId, from, dossierId, travelerId } = useRoute().params as { programId: string; from: string; dossierId: string; travelerId: string };
  const q = usePilgrims(programId, from);
  const pl = q.data?.pilgrims.find((x) => x.dossierId === dossierId && x.travelerId === travelerId) ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [camera, setCamera] = useState<PilgrimStep | null>(null);
  const editable = can(roles, 'editDossier');
  const setStep = async (step: PilgrimStep, status: string, photoUri?: string) => {
    if (!pl) return;
    setBusy(step);
    try {
      let fileId: string | undefined;
      if (photoUri) {
        // Vaccine certificate, photo, visa: a sensitive document, private bucket (400 file_not_private otherwise).
        fileId = (await endpoints.uploadFile(stepUploadForm(step, photoUri, dossierId))).id;
        await FileSystem.deleteAsync(photoUri, { idempotent: true }).catch(() => undefined);
      }
      const res = await endpoints3.pilgrimStep(dossierId, travelerId, { step, status, at: new Date().toISOString(), ...(fileId ? { fileId } : {}) });
      qc.setQueryData<PilgrimsResponse>(keys3.pilgrims(programId, from), (old) => (old ? { ...old, pilgrims: old.pilgrims.map((x) => (x.dossierId === dossierId && x.travelerId === travelerId ? { ...x, steps: res.steps } : x)) } : old));
      void qc.invalidateQueries({ queryKey: keys3.pilgrims(programId, from) });
      // `alert` stays true while the dossier is flagged: announce it only for the refusal itself.
      const refusal = announcesRefusal(step, status, res.alert);
      toast(refusal ? t('omra.alertSent') : t('notifications.saved'), refusal ? { tone: 'error' } : {});
    } catch (e) {
      toast(e instanceof ApiError ? (errorMessage(e) ?? e.message) : t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const done = pl ? pilgrimDone(pl) : null;
  return (
    <Page testID="pilgrim.screen" eyebrow={formatDayMonth(from, locale)} title={pl?.name}>
      {!pl ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="pilgrim.error" /> : q.data ? <EmptyState title={t('error.notFound')} testID="pilgrim.notFound" /> : <SkeletonRows count={5} avatar={false} testID="pilgrim.loading" />
      ) : (
        <>
          <Text testID="pilgrim.progress" style={[font.bodyMedium, { color: th.text, marginHorizontal: gutter + 4, marginBottom: 10 }]}>
            {t('omra.stepsDone', { done: pilgrimDoneCount(pl), total: PILGRIM_CHECKS.length })}
          </Text>
          <Group testID="pilgrim.steps">
            <Row testID="pilgrim.step.passport" title={`${done!.passport ? '✓' : '○'} ${t('omra.step.passport')}`} caption={done!.passport ? t('traveler.ok') : t('traveler.issue.missing')} captionTone={done!.passport ? 'green' : 'amber'} />
            {(['photo', 'visa', 'vaccine', 'briefing'] as PilgrimStep[]).map((step) => {
              const s = pl.steps[step] as { status?: string; submittedAt?: string | null; decidedAt?: string | null; at?: string | null; fileId?: string | null } | undefined;
              const status = s?.status ?? STEP_STATUSES[step][0];
              const date = s?.decidedAt ?? s?.submittedAt ?? s?.at ?? null;
              return (
                <View key={step} testID={`pilgrim.step.${step}`} style={{ paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: th.hairline, gap: 8 }}>
                  <Text style={[font.bodyMedium, { color: th.text }]}>{`${done![step as 'photo'] ? '✓' : '○'} ${t(`omra.step.${step}` as MessageKey)}`}</Text>
                  <Text style={[font.caption, { color: status === 'refused' ? th.red : th.muted }]}>
                    {t(`omra.${step}.${status}` as MessageKey)}
                    {date ? ` · ${formatShortDate(date)}` : ''}
                  </Text>
                  {editable ? <ChoiceChips label={t(`omra.step.${step}` as MessageKey)} testID={`pilgrim.step.${step}.status`} value={status} onChange={(v) => busy !== step && v !== status && void setStep(step, v)} options={STEP_STATUSES[step].map((k) => ({ key: k, label: t(`omra.${step}.${k}` as MessageKey) }))} /> : null}
                  {FILE_STEPS.includes(step) && (s?.fileId || editable) ? (
                    <View style={{ flexDirection: 'row', gap: 16 }}>
                      {s?.fileId ? <LinkButton title={t('omra.file.open')} testID={`pilgrim.step.${step}.file`} onPress={() => void openPrivateFile(s.fileId!, dossierId).catch((e) => toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' }))} /> : null}
                      {editable ? <LinkButton title={t(s?.fileId ? 'omra.file.replace' : `omra.file.capture.${step}` as MessageKey)} testID={`pilgrim.step.${step}.capture`} onPress={() => busy !== step && setCamera(step)} /> : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
            <Row testID="pilgrim.step.balance" title={`${done!.balance ? '✓' : '○'} ${t('omra.step.balance')}`} caption={pl.balanceDue > 0 ? t('dossier.remaining', { amount: formatMoney(pl.balanceDue, locale) }) : t('pay.settled')} captionTone={pl.balanceDue > 0 ? 'amber' : 'green'} last />
          </Group>
        </>
      )}
      {camera ? (
        <Suspense fallback={null}>
          <StepCamera
            onClose={() => setCamera(null)}
            onDone={(uri) => {
              const step = camera;
              setCamera(null);
              const current = (pl?.steps[step] as { status?: string } | undefined)?.status ?? STEP_STATUSES[step][0];
              void setStep(step, statusWithFile(step, current), uri);
            }}
          />
        </Suspense>
      ) : null}
    </Page>
  );
}

