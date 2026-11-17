import { lazy, Suspense, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { endpoints, keys } from '@/api/endpoints';
import { endpoints2, keys2 } from '@/api/endpoints2';
import { useDossier } from '@/api/queries';
import type { TravelerUpdate } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Button, ErrorState, errorMessage, Field, FormLabel, Page, Segmented, SkeletonRows } from '@/components/ui';
import { isoDay } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { cleanPassportNumber, passportIssue } from '@/lib/passport';
import { font, gutter, useTheme } from '@/theme';

const PassportCamera = lazy(() => import('./PassportCamera'));
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The PUT body: only what was typed, dates checked (AAAA-MM-JJ). Pure, tested. */
export function travelerUpdate(f: { fullName: string; type: 'adult' | 'child'; birthDate: string; phone: string; passportNumber: string; passportExpiry: string }): { ok: true; body: TravelerUpdate } | { ok: false; error: 'date' } {
  if ((f.birthDate && !ISO.test(f.birthDate)) || (f.passportExpiry && !ISO.test(f.passportExpiry))) return { ok: false, error: 'date' };
  const body: TravelerUpdate = { type: f.type };
  if (f.fullName.trim()) body.fullName = f.fullName.trim();
  if (f.birthDate) body.birthDate = f.birthDate;
  if (f.phone.trim()) body.phone = f.phone.trim();
  if (f.passportNumber.trim()) body.passportNumber = cleanPassportNumber(f.passportNumber);
  if (f.passportExpiry) body.passportExpiry = f.passportExpiry;
  return { ok: true, body };
}

/**
 * Voyageur (spec M5, mockup Voyageurs): edit, scan the passport (photo attached to the dossier,
 * nothing kept on the phone), validity checked against the return date. Screenshots blocked.
 * The full passport number is never loaded here: it is typed or stays masked.
 */
export function TravelerScreen() {
  useLocale();
  usePreventScreenCapture('traveler');
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const { dossierId, travelerId } = useRoute().params as { dossierId: string; travelerId: string | null };
  const q = useDossier(dossierId);
  const traveler = q.data?.travelers.find((x) => x.id === travelerId) ?? null;
  const index = q.data?.travelers.length ?? 0;
  const [f, setF] = useState({ fullName: traveler?.fullName ?? '', type: (traveler?.type ?? 'adult') as 'adult' | 'child', birthDate: '', phone: '', passportNumber: '', passportExpiry: traveler?.passport.expiry ?? '' });
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  // The dossier may arrive after the first render (not cached): fill what was not typed yet.
  useEffect(() => {
    if (!traveler) return;
    setF((x) => ({ ...x, fullName: x.fullName || traveler.fullName, type: x.fullName ? x.type : traveler.type, passportExpiry: x.passportExpiry || (traveler.passport.expiry ?? '') }));
  }, [traveler]);
  const id = travelerId ?? String(index);
  const travelEnd = q.data?.reservation.travelEnd ?? null;
  const issue = f.passportNumber || f.passportExpiry ? passportIssue({ number: f.passportNumber || traveler?.passport.masked, expiry: f.passportExpiry, travelEnd, today: isoDay() }) : traveler ? (traveler.passport.valid ? null : 'missing') : null;

  const save = async () => {
    const v = travelerUpdate(f);
    if (!v.ok) return setError(t('traveler.dateFormat'));
    setError(null);
    setBusy(true);
    try {
      await endpoints2.updateTraveler(dossierId, id, v.body);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('traveler.saved'));
      await qc.invalidateQueries({ queryKey: keys.dossier(dossierId) });
      nav.goBack();
    } catch (e) {
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };

  const scanned = async (uri: string) => {
    setCamera(false);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', { uri, name: 'passeport.jpg', type: 'image/jpeg' } as unknown as Blob);
      form.append('purpose', 'passport');
      form.append('reservationId', dossierId);
      const { id: fileId } = await endpoints.uploadFile(form);
      await endpoints2.attachDocument(dossierId, `passport:${id}`, fileId);
      toast(t('traveler.scanned'));
      void qc.invalidateQueries({ queryKey: keys2.documents(dossierId) });
    } catch (e) {
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      // Never kept on the phone (spec §8).
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      setBusy(false);
    }
  };

  return (
    <Page testID="traveler.screen" eyebrow={q.summary ? [q.summary.ref, q.summary.clientName].filter(Boolean).join(' · ') : undefined} title={traveler?.fullName ?? t('dossier.addTraveler')} footer={<Button title={t('common.save')} loading={busy} testID="traveler.footer.save" onPress={() => void save()} />}>
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="traveler.error" /> : <SkeletonRows count={4} avatar={false} testID="traveler.loading" />
      ) : (
        <View style={{ marginHorizontal: gutter, gap: 12 }}>
          <Button title={t('traveler.scan')} icon="passport" variant="tonal" testID="traveler.scan" onPress={() => setCamera(true)} />
          <Text style={[font.small, { color: th.muted }]}>{t('traveler.scanHint')}</Text>
          <Field label={t('traveler.fullName')} testID="traveler.fullName.input" value={f.fullName} onChangeText={set('fullName')} autoCapitalize="characters" />
          <FormLabel>{t('traveler.type')}</FormLabel>
          <Segmented label={t('traveler.type')} testID="traveler.type" value={f.type} onChange={(type) => setF((x) => ({ ...x, type }))} options={[{ key: 'adult', label: t('traveler.adult') }, { key: 'child', label: t('traveler.child') }]} />
          <Field label={t('traveler.birthDate')} testID="traveler.birthDate.input" value={f.birthDate} onChangeText={set('birthDate')} placeholder="1990-04-12" keyboardType="numbers-and-punctuation" />
          <Field label={t('traveler.passportNumber')} testID="traveler.passportNumber.input" value={f.passportNumber} onChangeText={(v) => set('passportNumber')(cleanPassportNumber(v))} placeholder={traveler?.passport.masked ?? ''} autoCapitalize="characters" autoCorrect={false} />
          <Field label={t('traveler.passportExpiry')} testID="traveler.passportExpiry.input" value={f.passportExpiry} onChangeText={set('passportExpiry')} placeholder="2031-03-01" keyboardType="numbers-and-punctuation" />
          <Field label={t('traveler.phone')} testID="traveler.phone.input" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
          <Text testID="traveler.validity" style={[font.captionMedium, { color: issue ? th.amber : th.green }]}>
            {issue ? t(`traveler.issue.${issue}` as MessageKey, { months: 6 }) : t('traveler.ok')}
          </Text>
          {error ? (
            <Text testID="traveler.problem" accessibilityRole="alert" style={[font.caption, { color: th.red }]}>
              {error}
            </Text>
          ) : null}
        </View>
      )}
      {camera ? (
        <Suspense fallback={null}>
          <PassportCamera onClose={() => setCamera(false)} onDone={(uri) => void scanned(uri)} />
        </Suspense>
      ) : null}
    </Page>
  );
}
