import { useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { endpoints, keys } from '@/api/endpoints';
import { useDeparture, useRoles, useUpcoming } from '@/api/queries';
import { toast } from '@/components/Sheet';
import { Button, ConfirmCard, EmptyState, ErrorState, errorMessage, Figure, Group, Page, Pill, ProgressBar, Row, SectionLabel, SkeletonRows } from '@/components/ui';
import { daysUntil, formatDayMonth, formatMoney } from '@/lib/format';
import { t, useLocale } from '@/lib/i18n';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme } from '@/theme';
import { departurePill } from './DeparturesScreen';

/**
 * Détail d'un départ: filling, travellers with passport and balance, and for the manager "Fermer
 * les ventes" (confirmed in the screen, then the departure is no longer bookable on the site).
 * A notification may carry only the package: the next departure of that package is opened.
 */
export function DepartureScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const params = useRoute().params as { packageId: string; from?: string };
  const upcoming = useUpcoming();
  const from = params.from ?? upcoming.data?.find((d) => d.packageId === params.packageId)?.start;
  const q = useDeparture(params.packageId, from);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const d = q.data;

  const toggleSales = async () => {
    if (!d || !from) return;
    setBusy(true);
    try {
      await endpoints.closeDeparture(params.packageId, from, !d.closed);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t(d.closed ? 'departures.reopenedToast' : 'departures.closedToast'));
      setConfirm(false);
      await Promise.all([qc.invalidateQueries({ queryKey: keys.departure(params.packageId, from) }), qc.invalidateQueries({ queryKey: keys.departures })]);
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const noDeparture = upcoming.data && !from;
  const notFound = noDeparture || (q.error as { kind?: string } | null)?.kind === 'not_found';
  if (notFound) {
    return (
      <Page testID="departure.screen">
        <EmptyState title={t('departures.notFound')} testID="departure.notFound" />
      </Page>
    );
  }
  const pill = d ? departurePill({ closed: d.closed, guaranteed: d.guaranteed, daysLeft: daysUntil(d.from) }) : null;
  const isAdmin = can(roles, 'closeDepartureSales');

  return (
    <Page
      testID="departure.screen"
      eyebrow={d ? `${formatDayMonth(d.from, locale)} → ${formatDayMonth(d.to, locale)}` : undefined}
      title={d?.title}
      footer={d && isAdmin && !confirm ? <Button title={t(d.closed ? 'departures.reopen' : 'departures.close')} onPress={() => setConfirm(true)} testID="departure.footer.sales" /> : undefined}
    >
      {!d ? (
        q.error || upcoming.error ? (
          <ErrorState error={q.error ?? upcoming.error} onRetry={() => void (from ? q.refetch() : upcoming.refetch())} testID="departure.error" />
        ) : (
          <SkeletonRows count={4} testID="departure.loading" />
        )
      ) : (
        <>
          {confirm ? (
            <ConfirmCard
              testID="departure.confirm"
              danger={!d.closed}
              title={t(d.closed ? 'departures.reopenTitle' : 'departures.closeTitle')}
              body={t(d.closed ? 'departures.reopenBody' : 'departures.closeBody')}
              confirm={t(d.closed ? 'departures.reopen' : 'departures.close')}
              onConfirm={() => void toggleSales()}
              onCancel={() => setConfirm(false)}
              loading={busy}
            />
          ) : null}
          <View testID="departure.summary" style={{ marginHorizontal: gutter, marginBottom: 18, backgroundColor: th.plate, borderRadius: radius.md, padding: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {pill ? <Pill label={pill.label} tone={pill.tone} /> : null}
              {d.guaranteed && !d.closed ? <Pill label={t('departures.guaranteed')} tone="green" /> : null}
              {d.missingPassports ? <Pill label={t('departures.missingPassports', { count: d.missingPassports })} tone="amber" /> : null}
              {d.unpaidBalances ? <Pill label={t('departures.unpaid', { count: d.unpaidBalances })} tone="brand" /> : null}
            </View>
            {d.capacity ? (
              <>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[font.caption, { color: th.textSoft }]}>{t('departures.filling')}</Text>
                  <Text style={[font.caption, { color: th.text, fontVariant: ['tabular-nums'] }]}>{t('departures.places', { sold: d.sold, capacity: d.capacity })}</Text>
                </View>
                <ProgressBar value={d.sold / d.capacity} color={th.ink} />
              </>
            ) : (
              <Text style={[font.caption, { color: th.textSoft }]}>{t('departures.placesOpen', { sold: d.sold })}</Text>
            )}
          </View>
          <Group testID="departure.links">
            <Row testID="departure.link.rooming" title={t('links.rooming')} onPress={() => (nav.navigate as (n: string, p: object) => void)('Rooming', { packageId: params.packageId, from: d.from, title: d.title })} />
            <Row testID="departure.link.trip" title={t('links.trips')} onPress={() => (nav.navigate as (n: string, p: object) => void)('Trip', { packageId: params.packageId, from: d.from })} last />
          </Group>
          <SectionLabel label={t('departures.travelers')} />
          {d.travelers.length === 0 ? (
            <EmptyState title={t('departures.noTravelers')} testID="departure.travelers.empty" />
          ) : (
            <Group testID="departure.travelers">
              {d.travelers.map((tr, i) => (
                <Row
                  key={`${tr.dossierId}-${i}`}
                  testID={`departure.traveler.${i}`}
                  title={tr.name}
                  caption={tr.passportOk ? t('departures.passportOk') : t('departures.passportMissing')}
                  captionTone={tr.passportOk ? 'green' : 'amber'}
                  trailing={tr.balanceDue > 0 ? <Figure>{formatMoney(tr.balanceDue, locale)}</Figure> : <Pill label={t('departures.balancePaid')} tone="green" />}
                  onPress={() => (nav.navigate as (n: string, p: object) => void)('Dossier', { id: tr.dossierId })}
                  last={i === d.travelers.length - 1}
                />
              ))}
            </Group>
          )}
        </>
      )}
    </Page>
  );
}
