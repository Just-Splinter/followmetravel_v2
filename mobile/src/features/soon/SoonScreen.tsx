import { Text, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useToday } from '@/api/queries';
import { Masthead, Page, ProgressBar } from '@/components/ui';
import { DOCK_SPACE } from '@/components/Dock';
import { Icon } from '@/components/Icon';
import type { SoonFeature } from '@/lib/deeplink';
import { formatMoney, formatPercent, ratio } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { font, gutter, radius, useTheme } from '@/theme';

const LOT: Record<SoonFeature, number> = { messages: 2, pilotage: 2, myFigures: 2, approvals: 2, client: 2, catalogue: 3, cash: 4 };

function SoonCard({ feature }: { feature: SoonFeature }) {
  const th = useTheme();
  return (
    <View testID={`soon.${feature}`} style={{ marginHorizontal: gutter, padding: 20, borderRadius: radius.lg, backgroundColor: th.plate, gap: 10, alignItems: 'flex-start' }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: th.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="clock" size={22} color={th.brandText} />
      </View>
      <Text style={[font.subtitle, { color: th.text }]}>{t('soon.title')}</Text>
      <Text style={[font.body, { color: th.muted }]}>{t('soon.body', { lot: LOT[feature] })}</Text>
    </View>
  );
}

/** A module of a later lot reached by a link or a notification (pushed screen). */
export function SoonScreen() {
  useLocale();
  const { feature } = useRoute().params as { feature: SoonFeature };
  return (
    <Page testID="soon.screen" eyebrow={t('common.soon')} title={t(`soon.${feature}` as MessageKey)}>
      <SoonCard feature={feature} />
    </Page>
  );
}

/** A tab of a later lot (Messages, Pilotage, Caisse): the dock stays complete from lot 1. */
export function SoonTab({ feature }: { feature: SoonFeature }) {
  useLocale();
  const th = useTheme();
  return (
    <View testID={`tab.${feature}.screen`} style={{ flex: 1, backgroundColor: th.bg, paddingBottom: DOCK_SPACE }}>
      <Masthead testID={`tab.${feature}.header`} kicker={t('common.soon')} title={t(`soon.${feature}` as MessageKey)} />
      <SoonCard feature={feature} />
    </View>
  );
}

export const MessagesTab = () => <SoonTab feature="messages" />;
export const PilotageTab = () => <SoonTab feature="pilotage" />;
export const CashTab = () => <SoonTab feature="cash" />;

/** Mes chiffres (agent): the personal objective from Aujourd'hui (never the agency's money). */
export function MyFiguresTab() {
  const locale = useLocale();
  const th = useTheme();
  const q = useToday();
  const mine = q.data?.mine;
  const progress = ratio(mine?.achieved, mine?.objective);
  return (
    <View testID="tab.myFigures.screen" style={{ flex: 1, backgroundColor: th.bg }}>
      <Masthead testID="tab.myFigures.header" kicker={t('soon.myFiguresBody')} title={t('soon.myFigures')} />
      {mine && mine.objective ? (
        <View testID="myFigures.objective" style={{ marginHorizontal: gutter, marginBottom: 18, padding: 18, borderRadius: 22, backgroundColor: th.plate, gap: 8 }}>
          <Text style={[font.figure, { fontSize: 26, lineHeight: 30, color: th.text }]}>{formatMoney(mine.achieved, locale)}</Text>
          <Text style={[font.caption, { color: th.muted }]}>{t('today.objectiveOf', { amount: formatMoney(mine.objective, locale) })} · {formatPercent(progress * 100, locale)}</Text>
          <ProgressBar value={progress} />
        </View>
      ) : null}
      <SoonCard feature="myFigures" />
    </View>
  );
}
