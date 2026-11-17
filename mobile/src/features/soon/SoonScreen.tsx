import { Text, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { Page } from '@/components/ui';
import { Icon } from '@/components/Icon';
import type { SoonFeature } from '@/lib/deeplink';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { font, gutter, radius, useTheme } from '@/theme';

/** Modules of lots 3 and 4: catalogue (3), cash desk and profitability (4). */
const LOT: Record<SoonFeature, number> = { catalogue: 3, cash: 4, profitability: 4 };

function SoonCard({ feature }: { feature: SoonFeature }) {
  const th = useTheme();
  return (
    <View testID={`soon.${feature}`} style={{ marginHorizontal: gutter, padding: 20, borderRadius: radius.lg, backgroundColor: th.plate, gap: 10, alignItems: 'flex-start' }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: th.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="clock" size={22} color={th.brandText} />
      </View>
      <Text style={[font.subtitle, { color: th.text }]}>{t('soon.title')}</Text>
      <Text style={[font.body, { color: th.muted }]}>{t('soon.lotBody', { lot: LOT[feature] })}</Text>
    </View>
  );
}

/** A module of a later lot reached by a link (pushed screen). */
export function SoonScreen() {
  useLocale();
  const { feature } = useRoute().params as { feature: SoonFeature };
  return (
    <Page testID="soon.screen" eyebrow={t('common.soon')} title={t(`soon.${feature}` as MessageKey)}>
      <SoonCard feature={feature} />
    </Page>
  );
}

