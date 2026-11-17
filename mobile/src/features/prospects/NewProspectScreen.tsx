import { useState } from 'react';
import { Text, View } from 'react-native';
import { StackActions, useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { keys } from '@/api/endpoints';
import { endpoints2 } from '@/api/endpoints2';
import type { ProspectInput } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Button, errorMessage, Field, Page, Stepper, TextArea } from '@/components/ui';
import { t, useLocale } from '@/lib/i18n';
import { normalizeMoroccanPhone } from '@/lib/phone';
import { font, gutter, useTheme } from '@/theme';

/** Validates and builds POST /v1/mobile/prospects (name and a phone or an e-mail). Pure, tested. */
export function prospectInput(f: { name: string; phone: string; email: string; destination: string; dates: string; pax: number; budget: string; message: string }): { ok: true; body: ProspectInput } | { ok: false; error: 'name' | 'contact' } {
  const name = f.name.trim();
  if (!name) return { ok: false, error: 'name' };
  const phone = f.phone.trim() ? (normalizeMoroccanPhone(f.phone) ?? f.phone.trim()) : null;
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? f.email.trim().toLowerCase() : null;
  if (!phone && !email) return { ok: false, error: 'contact' };
  const opt = (v: string) => (v.trim() ? v.trim() : null);
  return { ok: true, body: { name, phone, email, destination: opt(f.destination), dates: opt(f.dates), pax: f.pax > 0 ? f.pax : null, budget: opt(f.budget), message: opt(f.message) } };
}

/** « Nouveau prospect » from the + (spec M4): manual entry, assigned to its author by the API. */
export function NewProspectScreen() {
  useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', phone: '', email: '', destination: '', dates: '', pax: 2, budget: '', message: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    const v = prospectInput(f);
    if (!v.ok) return setError(t(v.error === 'name' ? 'newProspect.needName' : 'newProspect.needContact'));
    setError(null);
    setBusy(true);
    try {
      const p = await endpoints2.createProspect(v.body);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(p.existing ? t('newProspect.existing') : t('newProspect.saved'));
      void qc.invalidateQueries({ queryKey: keys.dossiersAll });
      void qc.invalidateQueries({ queryKey: ['pipeline'] });
      (nav as unknown as { dispatch: (a: unknown) => void }).dispatch(StackActions.replace('Prospect', { id: p.id }));
    } catch (e) {
      setError(errorMessage(e) ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page testID="newProspect.screen" eyebrow={t('newProspect.kicker')} title={t('newProspect.title')} footer={<Button title={t('newProspect.save')} loading={busy} onPress={() => void save()} testID="newProspect.footer.save" />}>
      <View style={{ marginHorizontal: gutter, gap: 12 }}>
        <Field label={t('newProspect.name')} testID="newProspect.name.input" value={f.name} onChangeText={set('name')} autoCapitalize="words" />
        <Field label={t('newProspect.phone')} testID="newProspect.phone.input" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        <Field label={t('newProspect.email')} testID="newProspect.email.input" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
        <Field label={t('newProspect.destination')} testID="newProspect.destination.input" value={f.destination} onChangeText={set('destination')} />
        <Field label={t('newProspect.dates')} testID="newProspect.dates.input" value={f.dates} onChangeText={set('dates')} />
        <View style={{ backgroundColor: th.plate, borderRadius: 14 }}>
          <Stepper label={t('newProspect.pax')} testID="newProspect.pax" value={f.pax} min={0} max={50} onChange={(pax) => setF((x) => ({ ...x, pax }))} />
        </View>
        <Field label={t('newProspect.budget')} testID="newProspect.budget.input" value={f.budget} onChangeText={set('budget')} keyboardType="numeric" />
        <TextArea label={t('newProspect.message')} testID="newProspect.message.input" value={f.message} onChangeText={set('message')} />
        {error ? (
          <Text testID="newProspect.error" accessibilityRole="alert" style={[font.caption, { color: th.red }]}>
            {error}
          </Text>
        ) : null}
      </View>
    </Page>
  );
}
