import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { endpoints2, keys2 } from '@/api/endpoints2';
import { useRoles } from '@/api/queries';
import { usePassportJournal, usePrefs } from '@/api/queries2';
import { toast } from '@/components/Sheet';
import { Button, errorMessage, Group, LinkButton, Row, SectionLabel, TextArea } from '@/components/ui';
import { dayBucket, formatShortDate, formatTime } from '@/lib/format';
import { t } from '@/lib/i18n';
import { can } from '@/lib/permissions';

/** The account prefs are replaced as a whole by the API (PATCH): the signature is merged in. Pure, tested. */
export function withSignature(prefs: Record<string, unknown> | undefined, signature: string): Record<string, unknown> {
  return { ...(prefs ?? {}), messageSignature: signature.trim() };
}

/** Signature added to the messages sent from the app (account prefs `messageSignature`). */
export function SignatureRow() {
  const qc = useQueryClient();
  const prefs = usePrefs();
  const current = typeof prefs.data?.messageSignature === 'string' ? prefs.data.messageSignature : '';
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(current), [current]);
  const save = async () => {
    setBusy(true);
    try {
      const fresh = await endpoints2.prefs().catch(() => prefs.data ?? {});
      const next = withSignature(fresh, value);
      await endpoints2.savePrefs(next);
      qc.setQueryData(keys2.prefs, next);
      toast(t('profile.signatureSaved'));
      setEditing(false);
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  if (editing) {
    return (
      <View testID="profile.signature.form" style={{ padding: 16, gap: 10 }}>
        <TextArea label={t('profile.signature')} testID="profile.signature.input" value={value} onChangeText={setValue} />
        <Button title={t('common.save')} loading={busy} testID="profile.signature.save" onPress={() => void save()} />
      </View>
    );
  }
  return (
    <Row
      testID="profile.signature"
      title={t('profile.signature')}
      caption={current ? `« ${current} »` : t('profile.signatureEmpty')}
      trailing={<LinkButton title={t('common.edit')} testID="profile.signature.edit" onPress={() => setEditing(true)} />}
      last
    />
  );
}

/** Passports shown in clear (audit `passport_viewed`): the manager sees everyone's, the others their own (spec §8). */
export function PassportJournal() {
  const roles = useRoles();
  const allowed = can(roles, 'viewPassportJournal');
  const q = usePassportJournal(allowed);
  if (!allowed) return null;
  const entries = q.data?.entries ?? [];
  return (
    <>
      <SectionLabel label={t(roles?.includes('admin') ? 'profile.journal' : 'profile.journalMine')} />
      <Group testID="profile.journal">
        {entries.length === 0 ? (
          <Row testID="profile.journal.empty" title={q.error ? (errorMessage(q.error) ?? t('state.errorTitle')) : t('profile.journalEmpty')} last />
        ) : (
          entries.slice(0, 5).map((e, i) => {
            const b = dayBucket(e.at);
            const when = b === 'today' ? `${t('notifications.today')} ${formatTime(e.at)}` : b === 'yesterday' ? t('common.yesterdayAt', { time: formatTime(e.at) }) : `${formatShortDate(e.at)} ${formatTime(e.at)}`;
            return <Row key={e.id} testID={`profile.journal.${e.id}`} title={`${e.userName ?? '—'} · ${e.message ?? e.action}`} caption={when} last={i === Math.min(entries.length, 5) - 1} />;
          })
        )}
      </Group>
    </>
  );
}
