import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { Button } from '@/components/ui';
import { Sheet } from '@/components/Sheet';
import { t, useLocale } from '@/lib/i18n';
import { biometricKind, biometricLabel, lockState, markBiometricOffered, setBiometric, unlock, useLock, type BiometricKind } from '@/lib/lock';
import { signOut, useSession } from '@/lib/session';
import { font, gutter, useTheme } from '@/theme';

const LOGO = require('../../../assets/logo.png');

/**
 * The lock (mockup Connexion › "Continuer avec Face ID"): an opaque layer over the app while it
 * is locked. Face ID is asked at once; the person can also leave for another account.
 */
export function LockScreen() {
  useLocale();
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const session = useSession();
  const [kind, setKind] = useState<BiometricKind | null>(null);
  useEffect(() => {
    void biometricKind().then(setKind);
    void unlock();
  }, []);
  return (
    <View testID="lock.screen" style={[StyleSheet.absoluteFill, { backgroundColor: th.bg, paddingTop: insets.top + 84, paddingBottom: insets.bottom + 32, paddingHorizontal: gutter + 4 }]}>
      <Image source={LOGO} style={{ height: 44, width: 60 }} contentFit="contain" accessibilityLabel="Follow Me Travel" />
      <Text style={[font.label, { color: th.muted, marginTop: 40 }]}>{t('lock.kicker')}</Text>
      <Text style={[font.hero, { fontSize: 40, lineHeight: 44, color: th.text, marginTop: 8, marginBottom: 6 }]} accessibilityRole="header">
        {t('lock.title', { name: session?.user.name ?? '' })}
      </Text>
      <Text style={[font.body, { color: th.muted, marginBottom: 28 }]}>{t('lock.body')}</Text>
      <Button title={t('lock.unlock', { method: biometricLabel(kind) })} icon="faceid" onPress={() => void unlock()} testID="lock.biometric.unlock" />
      <View style={{ flex: 1 }} />
      <Button title={t('lock.other')} variant="tonal" onPress={() => void signOut('user')} testID="lock.signout.button" />
    </View>
  );
}

/**
 * After the first sign-in (E-01): offers to unlock with Face ID / fingerprint, once per account,
 * only when the phone has biometrics enrolled.
 */
export function BiometricOffer() {
  const th = useTheme();
  const lock = useLock();
  const [kind, setKind] = useState<BiometricKind | null>(null);
  useEffect(() => {
    if (!lockState().offered) void biometricKind().then(setKind);
  }, []);
  const open = !!kind && !lock.offered;
  if (!open) return null;
  const method = biometricLabel(kind);
  return (
    <Sheet open onClose={markBiometricOffered} testID="login.biometric.sheet" label={t('login.biometricTitle', { method })}>
      <Text style={[font.title, { color: th.text, marginBottom: 6 }]}>{t('login.biometricTitle', { method })}</Text>
      <Text style={[font.body, { color: th.muted, marginBottom: 20 }]}>{t('login.biometricBody')}</Text>
      <View style={{ gap: 10 }}>
        <Button title={t('login.biometricEnable')} icon="faceid" onPress={() => void setBiometric(true).then((ok) => !ok && markBiometricOffered())} testID="login.biometric.enable" />
        <Button title={t('login.biometricSkip')} variant="tonal" onPress={markBiometricOffered} testID="login.biometric.skip" />
      </View>
    </Sheet>
  );
}
