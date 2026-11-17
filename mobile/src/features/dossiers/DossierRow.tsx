import { memo } from 'react';
import { Text, View } from 'react-native';
import type { DossierSummary } from '@/api/types';
import { Avatar, Figure, Pill, Row } from '@/components/ui';
import { formatDayMonth, formatNumber } from '@/lib/format';
import { hasMessage, t, type Locale, type MessageKey } from '@/lib/i18n';
import { PAYMENT_STATE_TONE, paymentState, SOURCE_TONE } from '@/lib/stages';
import { font, useTheme } from '@/theme';

export function sourceLabel(source: string) {
  const key = `source.${source}`;
  return hasMessage(key) ? t(key) : source;
}

/** The caption of a dossier row: trip · date · travellers (prospect: source first). */
export function dossierCaption(d: DossierSummary, locale: Locale) {
  const parts = d.kind === 'prospect' ? [sourceLabel(d.source), d.title] : [d.title];
  if (d.dateFrom) parts.push(formatDayMonth(d.dateFrom, locale));
  if (d.pax) parts.push(t('common.pax', { count: d.pax }));
  return parts.filter(Boolean).join(' · ');
}

/**
 * One dossier in a list (mockup Dossiers): initials, name with the orange "new" dot, caption,
 * amount and a state pill. Memoised: lists of 500 dossiers scroll at 60 fps (spec §7).
 */
export const DossierRow = memo(function DossierRow({ d, locale, last, onPress, onPressIn, testPrefix = 'dossiers' }: { d: DossierSummary; locale: Locale; last?: boolean; onPress: (d: DossierSummary) => void; onPressIn?: (d: DossierSummary) => void; testPrefix?: string }) {
  const th = useTheme();
  const state = paymentState(d);
  const pill = state !== 'none' ? { label: t(`pay.${state}` as MessageKey), tone: PAYMENT_STATE_TONE[state] } : d.kind === 'prospect' ? { label: sourceLabel(d.source), tone: SOURCE_TONE[d.source] ?? 'inset' } : null;
  const amount = d.total > 0 ? (d.kind === 'prospect' ? t('dossiers.estimate', { amount: formatNumber(d.total) }) : formatNumber(d.total)) : null;
  return (
    <Row
      testID={`${testPrefix}.row.${d.id}`}
      title={d.clientName}
      label={[d.clientName, d.isNew ? t('dossiers.newDot') : null, dossierCaption(d, locale), pill?.label].filter(Boolean).join(', ')}
      titleNode={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={[font.bodyMedium, { color: th.text, flexShrink: 1 }]} numberOfLines={1}>
            {d.clientName}
          </Text>
          {d.isNew ? <View testID={`${testPrefix}.row.${d.id}.new`} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: th.brand }} /> : null}
        </View>
      }
      caption={dossierCaption(d, locale)}
      highlight={d.isNew}
      leading={<Avatar name={d.clientName} />}
      trailing={
        <View style={{ alignItems: 'flex-end', gap: 3 }}>
          {amount ? <Figure>{amount}</Figure> : null}
          {pill ? <Pill label={pill.label} tone={pill.tone} /> : null}
        </View>
      }
      onPress={() => onPress(d)}
      onPressIn={onPressIn ? () => onPressIn(d) : undefined}
      last={last}
    />
  );
});
