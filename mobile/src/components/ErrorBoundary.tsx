import { Component, type ReactNode } from 'react';
import { ScrollView, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '@/lib/i18n';
import { captureError } from '@/lib/sentry';
import { font, gutter, space, useTheme } from '@/theme';
import { Button } from './ui';

/**
 * In a release build a render error closes the app without a word. This shows a calm screen
 * instead (no personal data, no stack in production) and lets the person carry on.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    // Scrubbed before sending (src/lib/scrub.ts); off without a DSN.
    captureError(error);
  }

  render() {
    if (this.state.error) return <CrashScreen error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}

function CrashScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView testID="app.crash" style={{ flex: 1, backgroundColor: th.bg }} contentContainerStyle={{ paddingTop: insets.top + space.xxl, paddingBottom: insets.bottom + space.xl, paddingHorizontal: gutter, gap: space.lg }}>
      <Text style={[font.title, { color: th.text }]}>{t('crash.title')}</Text>
      <Text style={[font.body, { color: th.textSoft }]}>{t('crash.body')}</Text>
      {__DEV__ ? (
        <Text selectable style={[font.caption, { color: th.muted }]} numberOfLines={12}>
          {error.message}
        </Text>
      ) : null}
      <Button title={t('common.retry')} onPress={onRetry} testID="app.crash.retry" />
    </ScrollView>
  );
}
