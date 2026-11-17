import { useEffect, useRef } from 'react';
import { Linking, Text } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useMarkOpened, useProspect } from '@/api/queries';
import { Button, EmptyState, ErrorState, Group, IconButton, Page, Row, SectionLabel, SkeletonRows } from '@/components/ui';
import { toast } from '@/components/Sheet';
import { formatDayMonth, formatMoney } from '@/lib/format';
import { t, useLocale } from '@/lib/i18n';
import { formatPhone, whatsappDigits } from '@/lib/phone';
import { font, gutter, useTheme } from '@/theme';
import { sourceLabel } from './DossierRow';

/**
 * Prospect (lot 1, read-only): the request, the trips to suggest, call / WhatsApp. Opening it
 * marks it as opened for the team. The quote in one minute, notes and "perdu" arrive in lot 2.
 */
export function ProspectScreen() {
  const locale = useLocale();
  const th = useTheme();
  const { id } = useRoute().params as { id: string };
  const q = useProspect(id);
  const markOpened = useMarkOpened();
  const opened = useRef(false);
  const p = q.data;

  useEffect(() => {
    if (p?.isNew && !opened.current) {
      opened.current = true;
      void markOpened({ id: p.id, kind: 'prospect', isNew: true });
    }
  }, [p, markOpened]);

  if ((q.error as { kind?: string } | null)?.kind === 'not_found') {
    return (
      <Page testID="prospect.screen">
        <EmptyState title={t('prospect.notFound')} testID="prospect.notFound" />
      </Page>
    );
  }
  const wa = whatsappDigits(p?.phone);
  const r = p?.request;
  return (
    <Page
      testID="prospect.screen"
      eyebrow={p ? t('prospect.kicker', { source: sourceLabel(p.source) }) : undefined}
      title={p?.name}
      right={
        p?.phone ? (
          <>
            <IconButton name="phone" label={t('dossier.call')} testID="prospect.header.call" onPress={() => void Linking.openURL(`tel:${p.phone}`)} />
            {wa ? <IconButton name="whatsapp" tone="ink" label={t('dossier.whatsapp')} testID="prospect.header.whatsapp" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} /> : null}
          </>
        ) : undefined
      }
      footer={p ? <Button title={t('prospect.quote')} variant="tonal" onPress={() => toast(t('prospect.quoteSoon'))} testID="prospect.footer.quote" /> : undefined}
    >
      {!p ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="prospect.error" /> : <SkeletonRows count={4} avatar={false} testID="prospect.loading" />
      ) : (
        <>
          <SectionLabel label={t('prospect.request')} />
          <Group testID="prospect.request">
            {r?.destination ? <Row testID="prospect.request.destination" title={r.destination} caption={t('prospect.destination')} /> : null}
            {r?.dates ? <Row testID="prospect.request.dates" title={r.dates} caption={t('prospect.dates')} /> : null}
            {r?.pax ? <Row testID="prospect.request.pax" title={t('common.pax', { count: r.pax })} caption={t('prospect.pax')} /> : null}
            {r?.budget ? <Row testID="prospect.request.budget" title={formatMoney(r.budget, locale)} caption={t('prospect.budget')} /> : null}
            {p.phone ? <Row testID="prospect.request.phone" title={formatPhone(p.phone)} caption={p.email} /> : null}
            {r?.message ? <Row testID="prospect.request.message" title={r.message} caption={t('prospect.message')} last /> : null}
          </Group>
          {p.suggestions.length ? (
            <>
              <SectionLabel label={t('prospect.suggestions')} />
              <Group testID="prospect.suggestions">
                {p.suggestions.map((s, i) => (
                  <Row
                    key={s.packageId}
                    testID={`prospect.suggestion.${s.packageId}`}
                    title={s.title}
                    caption={s.fromPrice ? t('prospect.from', { amount: formatMoney(s.fromPrice, locale), date: s.nextDeparture ? formatDayMonth(s.nextDeparture, locale) : '—' }) : null}
                    last={i === p.suggestions.length - 1}
                  />
                ))}
              </Group>
            </>
          ) : null}
          <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4 }]}>{t('prospect.quoteSoon')}</Text>
        </>
      )}
    </Page>
  );
}
