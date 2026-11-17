import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '@/lib/i18n';
import { useOffline, usePendingPayments } from '@/lib/offline';
import { font, radius, useTheme } from '@/theme';
import { Icon } from './Icon';

/**
 * The discreet banner of spec M16 (mockup États): offline, with the number of payments that will
 * leave when the network returns; online with something still waiting, the count alone.
 */
export function OfflineBanner() {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const offline = useOffline();
  const pending = usePendingPayments().filter((p) => !p.error).length;
  if (!offline && !pending) return null;
  const text = offline ? t('offline.banner', { count: pending }) : t('offline.pending', { count: pending });
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: insets.top + 2, start: 0, end: 0, alignItems: 'center' }}>
      <View testID="app.offline.banner" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 34, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: th.banner, maxWidth: '92%' }}>
        <Icon name={offline ? 'offline' : 'sync'} size={16} color={th.onBanner} />
        <Text style={[font.captionMedium, { color: th.onBanner, flexShrink: 1 }]} numberOfLines={1}>
          {text}
        </Text>
      </View>
    </View>
  );
}
