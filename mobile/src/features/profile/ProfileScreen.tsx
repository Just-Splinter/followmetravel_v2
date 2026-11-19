import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { APP_VERSION } from '@/api/client';
import { endpoints, keys, stale } from '@/api/endpoints';
import type { Device } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Avatar, Button, ConfirmCard, ErrorState, errorMessage, Group, LinkButton, Page, Row, SectionLabel, Segmented, SkeletonRows, Toggle } from '@/components/ui';
import { formatShortDate, formatTime, dayBucket } from '@/lib/format';
import { directionPending, setLocaleSaved, t, useLocale, type Locale } from '@/lib/i18n';
import { reloadApp } from '@/lib/reload';

/** Language change: texts at once; when the reading direction changes, the app restarts now. */
async function changeLanguage(l: Locale) {
  await setLocaleSaved(l);
  if (directionPending()) await reloadApp();
}
import { biometricKind, biometricLabel, setBiometric, setLockDelay, useLock, type BiometricKind } from '@/lib/lock';
import { LOCK_DELAYS, type LockDelay } from '@/lib/lockPolicy';
import { usePendingPayments } from '@/lib/offline';
import { primaryRole } from '@/lib/permissions';
import { signOut, useSession } from '@/lib/session';
import { font, fontFamily, gutter, setThemePreference, useTheme, useThemePreference, type ThemePreference } from '@/theme';
import { PendingList } from '../payments/PendingList';
import { PassportJournal, SignatureRow } from './ProfileExtras';

function lastSeen(d: Device) {
  if (!d.lastSeenAt) return null;
  const b = dayBucket(d.lastSeenAt);
  const when = b === 'today' ? formatTime(d.lastSeenAt) : b === 'yesterday' ? t('common.yesterdayAt', { time: formatTime(d.lastSeenAt) }) : formatShortDate(d.lastSeenAt);
  return t('profile.lastSeen', { when });
}

/**
 * Profil (spec M1 / M15, mockup Profil): language (RTL at next launch), theme, Face ID and lock
 * delay, connected devices with remote sign-out, what waits to be sent, sign-out with an
 * in-screen confirmation that says what will be erased.
 */
export function ProfileScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const session = useSession();
  const pref = useThemePreference();
  const lock = useLock();
  const pending = usePendingPayments();
  const [kind, setKind] = useState<BiometricKind | null | undefined>(undefined);
  const [revoking, setRevoking] = useState<Device | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const devices = useQuery({ queryKey: keys.devices, queryFn: endpoints.devices, staleTime: stale.devices });
  useEffect(() => {
    void biometricKind().then(setKind);
  }, []);
  const role = primaryRole(session?.user.roles);
  const method = biometricLabel(kind ?? null);

  const revoke = async () => {
    if (!revoking) return;
    setBusy(true);
    try {
      await endpoints.revokeDevice(revoking.id);
      toast(t('profile.revoked'));
      setRevoking(null);
      await qc.invalidateQueries({ queryKey: keys.devices });
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page testID="profile.screen">
      <View style={{ paddingHorizontal: gutter, paddingBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Avatar name={session?.user.name ?? ''} size={56} tone="ink" />
        <View style={{ flex: 1 }}>
          <Text style={[font.title, { fontSize: 26, lineHeight: 30, color: th.text }]} accessibilityRole="header">
            {session?.user.name}
          </Text>
          <Text style={[font.caption, { color: th.muted }]}>{role ? t(`profile.role.${role}`) : ''}</Text>
          {/* Compte ouvert sur l'appareil (téléphone partagé, plusieurs rôles) ; les E2E s'en servent pour réutiliser la session. */}
          {session?.user.email ? (
            <Text testID="profile.account.email" style={[font.caption, { color: th.muted, writingDirection: 'ltr' }]} numberOfLines={1}>
              {session.user.email}
            </Text>
          ) : null}
        </View>
      </View>

      <SectionLabel label={t('profile.display')} />
      <Group testID="profile.display">
        <Row
          testID="profile.language"
          title={t('profile.language')}
          caption={directionPending() ? t('profile.rtlNotice') : null}
          captionTone="amber"
          trailing={<Segmented compact tone="inset" label={t('profile.language')} testID="profile.language" value={locale} onChange={(l: Locale) => void changeLanguage(l)} options={[{ key: 'fr', label: t('profile.french') }, { key: 'ar', label: t('profile.arabic') }]} />}
        />
        <Row
          testID="profile.theme"
          title={t('profile.theme')}
          trailing={<Segmented compact tone="inset" label={t('profile.theme')} testID="profile.theme" value={pref} onChange={(p: ThemePreference) => setThemePreference(p)} options={[{ key: 'system', label: t('profile.theme.system') }, { key: 'light', label: t('profile.theme.light') }, { key: 'dark', label: t('profile.theme.dark') }]} />}
        />
        <Row testID="profile.notifications" title={t('profile.notifications')} onPress={() => nav.navigate('Notifications' as never)} />
        <SignatureRow />
      </Group>

      <SectionLabel label={t('profile.security')} />
      <Group testID="profile.security">
        <Row
          testID="profile.biometric"
          title={t('profile.biometric', { method })}
          caption={kind === null ? t('profile.biometricUnavailable') : null}
          trailing={<Toggle value={lock.enabled} disabled={!kind} label={t('profile.biometric', { method })} onChange={(v) => void setBiometric(v)} testID="profile.biometric.toggle" />}
        />
        {lock.enabled ? (
          <Row
            testID="profile.lockDelay"
            title={t('profile.lockAfter')}
            trailing={<Segmented compact tone="inset" label={t('profile.lockAfter')} testID="profile.lockDelay" value={String(lock.delay) as `${LockDelay}`} onChange={(v) => setLockDelay(Number(v) as LockDelay)} options={LOCK_DELAYS.map((d) => ({ key: String(d) as `${LockDelay}`, label: t('profile.lockMinutes', { count: d }) }))} />}
          />
        ) : null}
        {!devices.data ? null : devices.data.map((d, i) => (
          <Row
            key={d.id}
            testID={`profile.device.${d.id}`}
            title={d.name}
            caption={d.current ? t('profile.thisDevice') : lastSeen(d)}
            trailing={d.current ? null : <LinkButton title={t('profile.revoke')} onPress={() => setRevoking(d)} testID={`profile.device.${d.id}.revoke`} />}
            last={i === devices.data!.length - 1}
          />
        ))}
      </Group>
      {devices.isPending ? <SkeletonRows count={2} avatar={false} testID="profile.devices.loading" /> : devices.error && !devices.data ? <ErrorState error={devices.error} onRetry={() => void devices.refetch()} testID="profile.devices.error" /> : null}
      {revoking ? (
        <ConfirmCard testID="profile.revoke" danger title={t('profile.revokeTitle', { name: revoking.name })} body={t('profile.revokeBody')} confirm={t('profile.revoke')} onConfirm={() => void revoke()} onCancel={() => setRevoking(null)} loading={busy} />
      ) : null}

      <PassportJournal />

      <PendingList items={pending} locale={locale} testID="profile.pending" />

      <View style={{ paddingHorizontal: gutter, gap: 12 }}>
        {leaving ? null : <Button title={t('profile.logout')} variant="danger" onPress={() => setLeaving(true)} testID="profile.logout.button" />}
      </View>
      {leaving ? (
        <ConfirmCard
          testID="profile.logout"
          danger
          title={t('profile.logoutTitle')}
          body={[t('profile.logoutBody'), pending.length ? t('profile.logoutPending', { count: pending.length }) : null].filter(Boolean).join(' ')}
          confirm={t('profile.logout')}
          onConfirm={() => void signOut('user')}
          onCancel={() => setLeaving(false)}
        />
      ) : null}
      <Text style={[font.small, { fontFamily: fontFamily.regular, color: th.muted, textAlign: 'center', marginTop: 16 }]}>{t('profile.version', { version: APP_VERSION })}</Text>
    </Page>
  );
}
