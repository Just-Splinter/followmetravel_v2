import { useState } from 'react';
import { Text, View } from 'react-native';
import { Figure, LinkButton, Pill } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import { t, type Locale } from '@/lib/i18n';
import { queue } from '@/lib/offline';
import type { QueuedPayment } from '@/lib/queue';
import { font, gutter, useTheme } from '@/theme';

/**
 * Payments waiting to be sent (mockup États › "En attente d'envoi"). One the server refused shows
 * why, with "Renvoyer" (an overpay is re-sent with the explicit confirmation) and "Supprimer".
 */
export function PendingList({ items, locale, testID }: { items: QueuedPayment[]; locale: Locale; testID: string }) {
  const th = useTheme();
  if (!items.length) return null;
  return (
    <View testID={testID} style={{ marginHorizontal: gutter, marginBottom: 14, borderRadius: 20, padding: 16, backgroundColor: th.brandSoft, gap: 8 }}>
      <Text style={[font.label, { color: th.amber }]}>{t('queue.title')}</Text>
      {items.map((p) => (
        <PendingItem key={p.id} p={p} locale={locale} testID={`${testID}.${p.id}`} />
      ))}
    </View>
  );
}

function PendingItem({ p, locale, testID }: { p: QueuedPayment; locale: Locale; testID: string }) {
  const th = useTheme();
  const [confirming, setConfirming] = useState(false);
  return (
    <View testID={testID} style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <Text style={[font.caption, { color: th.text, flex: 1 }]} numberOfLines={1}>
          {t(p.receipt ? 'queue.itemReceipt' : 'queue.item', { name: p.label.client })}
        </Text>
        <Figure style={{ fontSize: 13 }}>{formatMoney(p.body.amount, locale)}</Figure>
      </View>
      {p.error ? (
        <View style={{ gap: 4 }}>
          <Pill label={t('queue.failed', { reason: p.error.code === 'overpay' ? t('collect.overpay') : p.error.message || p.error.kind })} tone="red" />
          {confirming ? (
            <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
              <Text style={[font.caption, { color: th.text, flex: 1 }]}>{t('queue.discardConfirm')}</Text>
              <LinkButton title={t('common.cancel')} testID={`${testID}.discard.cancel`} onPress={() => setConfirming(false)} />
              <LinkButton title={t('queue.discard')} tone="danger" testID={`${testID}.discard.confirm`} onPress={() => void queue.discard(p.id)} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <LinkButton title={t('queue.retry')} testID={`${testID}.retry`} onPress={() => void queue.retry(p.id, p.error?.code === 'overpay' ? { confirmOverpay: true } : {})} />
              <LinkButton title={t('queue.discard')} tone="danger" testID={`${testID}.discard`} onPress={() => setConfirming(true)} />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}
