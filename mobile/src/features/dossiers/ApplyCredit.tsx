import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { keys } from '@/api/endpoints';
import { endpoints3, keys3 } from '@/api/endpoints3';
import { useRoles } from '@/api/queries';
import { toast } from '@/components/Sheet';
import { Button, ConfirmCard, errorMessage, LinkButton } from '@/components/ui';
import { t } from '@/lib/i18n';
import { newClientRef } from '@/lib/offline';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme } from '@/theme';

/** "av-2026-0002 " → "AV-2026-0002" (an id is kept as typed). Pure, tested. */
export const normalizeCreditRef = (v: string) => (/^av[-\s]?\d{4}[-\s]?\d{1,6}$/i.test(v.trim()) ? v.trim().toUpperCase().replace(/\s+/g, '-') : v.trim());

/**
 * Use a credit note (avoir) on this dossier (manager and accounting, idempotent). The API checks
 * the client, the expiry, what is left and what is due (409 credit_other_client, credit_used,
 * credit_expired, nothing_due); the payment is recorded with the method « credit », never as cash.
 */
export function ApplyCredit({ dossierId }: { dossierId: string }) {
  const th = useTheme();
  const qc = useQueryClient();
  const roles = useRoles();
  const [open, setOpen] = useState(false);
  const [ref, setRef] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientRef] = useState(newClientRef);
  if (!can(roles, 'viewAgencyTakings')) return null;
  const apply = async () => {
    setBusy(true);
    try {
      await endpoints3.applyCredit(normalizeCreditRef(ref), dossierId, clientRef);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('credit.applied'));
      setOpen(false);
      setConfirm(false);
      setRef('');
      await Promise.all([qc.invalidateQueries({ queryKey: keys.dossier(dossierId) }), qc.invalidateQueries({ queryKey: keys3.cashAll }), qc.invalidateQueries({ queryKey: ['credits'] })]);
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <View style={{ marginHorizontal: gutter + 4, marginBottom: 12 }}>
        <LinkButton title={t('credit.use')} testID="dossier.credit.open" onPress={() => setOpen(true)} />
      </View>
    );
  }
  return (
    <View testID="dossier.credit" style={{ marginHorizontal: gutter, marginBottom: 14, gap: 8 }}>
      <Text style={[font.bodyStrong, { color: th.text }]}>{t('credit.use')}</Text>
      <TextInput testID="dossier.credit.input" accessibilityLabel={t('credit.number')} placeholder="AV-2026-0001" placeholderTextColor={th.muted} autoCapitalize="characters" value={ref} onChangeText={setRef} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
      {confirm ? (
        <ConfirmCard testID="dossier.credit.confirm" title={t('credit.confirmTitle', { number: normalizeCreditRef(ref) })} body={t('credit.confirmBody')} confirm={t('credit.apply')} loading={busy} onCancel={() => setConfirm(false)} onConfirm={() => void apply()} />
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button title={t('common.cancel')} variant="tonal" testID="dossier.credit.cancel" onPress={() => setOpen(false)} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title={t('credit.apply')} disabled={!ref.trim()} testID="dossier.credit.next" onPress={() => setConfirm(true)} />
          </View>
        </View>
      )}
    </View>
  );
}
