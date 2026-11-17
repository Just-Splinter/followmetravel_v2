import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Button, Field, LinkButton, PasswordField } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { t, useLocale } from '@/lib/i18n';
import { consumeEndReason, signIn, signInErrorKey } from '@/lib/session';
import { font, gutter, radius, useTheme } from '@/theme';

const LOGO = require('../../../assets/logo.png');

/**
 * Connexion (mockup): e-mail + password of the existing staff accounts. A wrong password says so
 * without telling whether the account exists. A phone signed out by the server says why.
 */
export function LoginScreen() {
  useLocale();
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);

  useEffect(() => {
    const reason = consumeEndReason();
    if (reason) setNotice(t(reason === 'revoked' ? 'session.revoked' : 'session.expired'));
  }, []);

  const submit = async () => {
    if (!email.trim() || !password) {
      setError(t('login.fillBoth'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      setError(t(signInErrorKey(e)));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView testID="login.screen" behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: th.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, paddingHorizontal: gutter + 4 }}>
        <Image source={LOGO} style={{ height: 44, width: 60 }} contentFit="contain" accessibilityLabel="Follow Me Travel" />
        <Text style={[font.label, { color: th.muted, marginTop: 40 }]}>{t('login.kicker')}</Text>
        <Text style={[font.hero, { fontSize: 40, lineHeight: 44, color: th.text, marginTop: 8, marginBottom: 6 }]} accessibilityRole="header">
          {t('login.title')}
        </Text>
        <Text style={[font.body, { color: th.muted, marginBottom: 28 }]}>{t('login.subtitle')}</Text>

        {notice ? (
          <View testID="login.notice" accessibilityRole="alert" style={{ backgroundColor: th.amberSoft, borderRadius: radius.sm, padding: 12, marginBottom: 14 }}>
            <Text style={[font.caption, { color: th.amber }]}>{notice}</Text>
          </View>
        ) : null}

        <View style={{ gap: 14 }}>
          <Field label={t('login.email')} testID="login.email.input" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" returnKeyType="next" />
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={[font.label, { color: th.muted }]}>{t('login.password')}</Text>
              <LinkButton title={t('login.forgot')} onPress={() => setForgot((v) => !v)} testID="login.forgot.toggle" />
            </View>
            <PasswordField label={t('login.password')} testID="login.password.input" value={password} onChangeText={setPassword} autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={submit} />
          </View>
          {forgot ? (
            <Text testID="login.forgot.help" style={[font.caption, { color: th.muted }]}>
              {t('login.forgotHelp')}
            </Text>
          ) : null}
          {error ? (
            <Text testID="login.error" accessibilityRole="alert" style={[font.caption, { color: th.red }]}>
              {error}
            </Text>
          ) : null}
          <View style={{ marginTop: 8 }}>
            <Button title={t('login.submit')} onPress={submit} loading={busy} testID="login.submit.button" />
          </View>
        </View>

        <View style={{ flex: 1, minHeight: 32 }} />
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: th.plate, borderRadius: 16, padding: 14 }}>
          <Icon name="shield" size={18} color={th.muted} />
          <Text style={[font.caption, { color: th.muted, flex: 1 }]}>{t('login.lostPhone')}</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
