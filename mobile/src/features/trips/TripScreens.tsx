import { useMemo, useState } from 'react';
import { Linking, Platform, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { endpoints3, keys3 } from '@/api/endpoints3';
import { useRoles } from '@/api/queries';
import { useChatOverview } from '@/api/queries2';
import { useActiveTrips, useIncidents, useTrip, useTripReturn, useTripTravelers } from '@/api/queries3';
import type { BroadcastResult, Incident, IncidentKind, TripDetail } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, EmptyState, ErrorState, errorMessage, Group, LinkButton, Page, Pill, Row, SectionLabel, SkeletonRows, TextArea } from '@/components/ui';
import { allowedTemplates } from '@/lib/chat';
import { formatDayMonth, formatMoney, formatShortDate, formatStamp, formatTime, isoDay } from '@/lib/format';
import { hasMessage, t, useLocale, type MessageKey } from '@/lib/i18n';
import { mapsUrl, nextFlightIndex, rollCallBody, travelerKey } from '@/lib/ops';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme, type Tone } from '@/theme';

const KINDS: IncidentKind[] = ['flight_delay', 'baggage', 'health', 'hotel', 'other'];
const STATUS_TONE: Record<Incident['status'], Tone> = { open: 'red', handled: 'amber', closed: 'green' };
const stamp = (iso: string) => formatStamp(iso, new Date(), { minutes: (count) => t('common.minutes', { count }), yesterday: (time) => t('common.yesterdayAt', { time }) });
const go = (nav: unknown, name: string, params: object) => ((nav as { navigate: (n: string, p: object) => void }).navigate)(name, params);
/** Makkah / Madinah translated (Omra stages), any other city as entered. */
const cityLabel = (city: string | null | undefined) => (city ? (hasMessage(`trips.city.${city}`) ? t(`trips.city.${city}` as MessageKey) : city) : null);
const span = (from: string | null | undefined, to: string | null | undefined) => (from && to ? `${formatShortDate(from)} → ${formatShortDate(to)}` : from ? formatShortDate(from) : to ? formatShortDate(to) : null);

/** Vols du départ (saisis au dashboard), le prochain mis en avant tant que le groupe n'est pas rentré. */
function FlightsSection({ trip }: { trip: TripDetail }) {
  const flights = trip.flights ?? [];
  const next = nextFlightIndex(flights, trip.to, isoDay());
  return (
    <>
      <SectionLabel label={t('trips.flights')} />
      {flights.length ? (
        <Group testID="trip.flights">
          {flights.map((f, i) => (
            <Row
              key={`${f.number ?? ''}-${f.date ?? ''}-${i}`}
              testID={`trip.flight.${i}`}
              title={[f.number, f.route].filter(Boolean).join(' · ') || t('common.unknown')}
              caption={[f.date ? formatShortDate(f.date) : null, f.dep || f.arr ? `${f.dep || '—'} → ${f.arr || '—'}` : null].filter(Boolean).join(' · ') || null}
              highlight={i === next}
              trailing={i === next ? <Pill label={t('trips.nextFlight')} tone="brand" testID={`trip.flight.${i}.next`} /> : undefined}
              last={i === flights.length - 1}
            />
          ))}
        </Group>
      ) : (
        <EmptyState title={t('trips.noFlights')} body={t('trips.toComplete')} testID="trip.flights.empty" />
      )}
    </>
  );
}

/** Hôtels par étape : le séjour en cours marqué, appel et plan quand le catalogue les donne. */
function StaysSection({ trip }: { trip: TripDetail }) {
  const stays = trip.stays ?? [];
  return (
    <>
      <SectionLabel label={t('trips.hotels')} />
      {stays.length ? (
        <Group testID="trip.stays">
          {stays.map((st, i) => {
            const actions = [
              st.phone ? <LinkButton key="call" title={t('common.call')} testID={`trip.stay.${i}.call`} onPress={() => void Linking.openURL(`tel:${st.phone}`)} /> : null,
              st.address ? <LinkButton key="map" title={t('trips.openMap')} testID={`trip.stay.${i}.map`} onPress={() => void Linking.openURL(mapsUrl(Platform.OS, st.hotel, st.address!))} /> : null,
            ].filter(Boolean);
            return (
              <Row
                key={`${st.city ?? ''}-${st.from ?? ''}-${i}`}
                testID={`trip.stay.${i}`}
                title={[cityLabel(st.city), st.hotel].filter(Boolean).join(' · ') || t('common.unknown')}
                caption={[span(st.from, st.to), st.stars ? '★'.repeat(st.stars) : null, st.address].filter(Boolean).join(' · ') || null}
                highlight={!!st.current}
                trailing={st.current || actions.length ? (
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    {st.current ? <Pill label={t('trips.stayNow')} tone="brand" testID={`trip.stay.${i}.current`} /> : null}
                    {actions}
                  </View>
                ) : undefined}
                last={i === stays.length - 1}
              />
            );
          })}
        </Group>
      ) : (
        <EmptyState title={t('trips.noHotels')} body={t('trips.toComplete')} testID="trip.stays.empty" />
      )}
    </>
  );
}

/** En voyage (spec M10, mockup EnVoyage): the groups abroad today, their day and open incidents. */
export function ActiveTripsScreen() {
  useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const q = useActiveTrips();
  const total = (q.data ?? []).reduce((s, x) => s + x.travelers, 0);
  return (
    <Page testID="trips.screen" eyebrow={q.data?.length ? t('trips.kicker', { groups: q.data.length, travelers: total }) : undefined} title={t('trips.title')}>
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="trips.error" /> : <SkeletonRows count={2} testID="trips.loading" />
      ) : q.data.length === 0 ? (
        <EmptyState title={t('trips.empty')} body={t('trips.emptyBody')} testID="trips.empty" />
      ) : (
        <Group testID="trips.list">
          {q.data.map((tr, i) => (
            <Row
              key={`${tr.packageId}-${tr.from}`}
              testID={`trips.row.${tr.packageId}`}
              title={tr.title}
              caption={`${t('trips.travelers', { count: tr.travelers })} · ${t('trips.day', { day: tr.day, nights: tr.nights })}`}
              trailing={tr.openIncidents ? <Pill label={t('trips.openIncidents', { count: tr.openIncidents })} tone="red" /> : <Pill label={`J${tr.day}`} tone="green" />}
              onPress={() => go(nav, 'Trip', { packageId: tr.packageId, from: tr.from })}
              last={i === q.data!.length - 1}
            />
          ))}
        </Group>
      )}
      <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4 }]}>{t('trips.hint')}</Text>
    </Page>
  );
}

/**
 * Groupe sur place + incidents + message groupé (mockups Groupe, EnVoyage): the stay, the guide,
 * the morning roll call, incidents with their status, one approved template to the whole group
 * (dry run first: recipients and those without consent).
 */
export function TripScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const { packageId, from } = useRoute().params as { packageId: string; from: string };
  const q = useTrip(packageId, from);
  // The departure's travellers (GET …/travelers), loaded when the roll call starts.
  const incidents = useIncidents(packageId, from);
  const overview = useChatOverview(can(roles, 'useMessages'));
  const [absent, setAbsent] = useState<Set<string>>(new Set());
  const [rollCall, setRollCall] = useState(false);
  const [newIncident, setNewIncident] = useState<{ kind: IncidentKind; title: string; detail: string } | null>(null);
  const [broadcast, setBroadcast] = useState<{ template: string | null; preview: BroadcastResult | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const roster = useTripTravelers(packageId, from, rollCall);
  const travelers = useMemo(() => roster.data ?? [], [roster.data]);
  const templates = allowedTemplates(overview.data?.templates ?? [], { marketingStatus: null, utilityOptIn: true }).filter((x) => x.category === 'UTILITY');
  const d = q.data;
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(done);
      return true;
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const toggle = (key: string) => setAbsent((s) => {
    const next = new Set(s);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  return (
    <Page testID="trip.screen" eyebrow={d ? (d.day ? t('trips.day', { day: d.day, nights: d.nights }) : `${formatDayMonth(d.from, locale)} → ${formatDayMonth(d.to, locale)}`) : undefined} title={d?.title}>
      {!d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="trip.error" /> : <SkeletonRows count={4} testID="trip.loading" />
      ) : (
        <>
          <Group testID="trip.stay">
            {d.currentStay ? <Row testID="trip.stay.current" title={[cityLabel(d.currentStay.city), d.currentStay.hotel].filter(Boolean).join(' · ')} caption={d.currentStay.from && d.currentStay.to ? span(d.currentStay.from, d.currentStay.to) : null} /> : null}
            <Row testID="trip.guide" title={d.guide ? d.guide.name : t('trips.noGuide')} caption={t('trips.guide')} trailing={d.guide?.phone ? <LinkButton title={t('common.call')} testID="trip.guide.call" onPress={() => void Linking.openURL(`tel:${d.guide!.phone}`)} /> : null} />
            <Row testID="trip.travelers" title={t('trips.travelers', { count: d.travelers })} caption={d.rollCalls[0] ? t('trips.lastRollCall', { present: d.rollCalls[0].present, total: d.travelers, time: formatTime(d.rollCalls[0].at) }) : null} last />
          </Group>

          <FlightsSection trip={d} />
          <StaysSection trip={d} />

          <SectionLabel label={t('trips.rollCall')} action={rollCall ? undefined : { title: t('trips.startRollCall'), testID: 'trip.rollCall.start', onPress: () => setRollCall(true) }} />
          {rollCall ? (
            <>
              {roster.error ? <ErrorState error={roster.error} onRetry={() => void roster.refetch()} testID="trip.rollCall.error" /> : !roster.data ? <SkeletonRows count={4} avatar={false} testID="trip.rollCall.loading" /> : null}
              <Group testID="trip.rollCall">
                {travelers.map((tr, i) => {
                  const key = travelerKey(tr);
                  const isAbsent = absent.has(key);
                  return <Row key={key} testID={`trip.rollCall.${key}`} title={tr.name} caption={isAbsent ? t('trips.absent') : t('trips.present')} captionTone={isAbsent ? 'red' : 'green'} trailing={<LinkButton title={isAbsent ? t('trips.markPresent') : t('trips.markAbsent')} tone={isAbsent ? 'brand' : 'danger'} testID={`trip.rollCall.${key}.toggle`} onPress={() => toggle(key)} />} last={i === travelers.length - 1} />;
                })}
              </Group>
              <View style={{ marginHorizontal: gutter, marginBottom: 18 }}>
                <Button title={t('trips.validateRollCall', { present: travelers.length - absent.size, total: travelers.length })} loading={busy} testID="trip.rollCall.validate" onPress={() => void run(() => endpoints3.rollCall(packageId, from, rollCallBody(absent).absent), t('trips.rollCallSaved')).then((ok) => ok && (setRollCall(false), setAbsent(new Set()), void qc.invalidateQueries({ queryKey: keys3.trip(packageId, from) })))} />
              </View>
            </>
          ) : d.rollCalls[0]?.absent.length ? (
            <Text testID="trip.rollCall.absent" style={[font.caption, { color: th.red, marginHorizontal: gutter + 4, marginBottom: 14 }]}>
              {t('trips.absentList', { names: d.rollCalls[0].absent.join(', ') })}
            </Text>
          ) : null}

          <SectionLabel label={t('trips.incidents')} action={newIncident ? undefined : { title: t('trips.report'), testID: 'trip.incident.new', onPress: () => setNewIncident({ kind: 'flight_delay', title: '', detail: '' }) }} />
          {newIncident ? (
            <View testID="trip.incident.form" style={{ marginHorizontal: gutter, marginBottom: 14, gap: 8 }}>
              <ChoiceChips label={t('trips.incidentKind')} testID="trip.incident.kind" value={newIncident.kind} onChange={(kind) => setNewIncident({ ...newIncident, kind })} options={KINDS.map((k) => ({ key: k, label: t(`trips.kind.${k}` as MessageKey) }))} />
              <TextInput testID="trip.incident.title" accessibilityLabel={t('trips.incidentTitle')} placeholder={t('trips.incidentTitle')} placeholderTextColor={th.muted} value={newIncident.title} onChangeText={(title) => setNewIncident({ ...newIncident, title })} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
              <TextArea label={t('trips.incidentDetail')} testID="trip.incident.detail" value={newIncident.detail} onChangeText={(detail) => setNewIncident({ ...newIncident, detail })} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button title={t('common.cancel')} variant="tonal" testID="trip.incident.cancel" onPress={() => setNewIncident(null)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button title={t('trips.report')} loading={busy} disabled={!newIncident.title.trim()} testID="trip.incident.save" onPress={() => void run(() => endpoints3.createIncident(packageId, from, { kind: newIncident.kind, title: newIncident.title.trim(), detail: newIncident.detail.trim() }), t('trips.incidentSaved')).then((ok) => ok && (setNewIncident(null), void qc.invalidateQueries({ queryKey: keys3.incidents(packageId, from) })))} />
                </View>
              </View>
            </View>
          ) : null}
          {incidents.data?.length ? (
            <Group testID="trip.incidents">
              {incidents.data.map((inc, i) => (
                <Row
                  key={inc.id}
                  testID={`trip.incident.${inc.id}`}
                  title={inc.title}
                  caption={[inc.detail, stamp(inc.createdAt)].filter(Boolean).join(' · ')}
                  trailing={
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <Pill label={t(`trips.status.${inc.status}` as MessageKey)} tone={STATUS_TONE[inc.status]} />
                      {inc.status !== 'closed' ? <LinkButton title={inc.status === 'open' ? t('trips.markHandled') : t('trips.markClosed')} testID={`trip.incident.${inc.id}.next`} onPress={() => void run(() => endpoints3.updateIncident(packageId, from, inc.id, { status: inc.status === 'open' ? 'handled' : 'closed' }), t('notifications.saved')).then(() => qc.invalidateQueries({ queryKey: keys3.incidents(packageId, from) }))} /> : null}
                    </View>
                  }
                  last={i === incidents.data!.length - 1}
                />
              ))}
            </Group>
          ) : incidents.data ? (
            <EmptyState title={t('trips.noIncident')} testID="trip.incidents.empty" />
          ) : null}

          {can(roles, 'useMessages') ? (
            <>
              <SectionLabel label={t('trips.broadcast')} />
              {broadcast ? (
                <View testID="trip.broadcast" style={{ marginHorizontal: gutter, marginBottom: 14, gap: 8 }}>
                  {templates.length ? <ChoiceChips label={t('conversation.templates')} testID="trip.broadcast.template" value={broadcast.template} onChange={(template) => setBroadcast({ template, preview: null })} options={templates.map((x) => ({ key: x.name, label: x.name }))} /> : <Text style={[font.caption, { color: th.muted }]}>{t('conversation.noTemplate')}</Text>}
                  {broadcast.preview ? (
                    <ConfirmCard
                      testID="trip.broadcast.confirm"
                      title={t('trips.broadcastTitle', { count: broadcast.preview.recipients })}
                      body={broadcast.preview.withoutConsent ? t('trips.withoutConsent', { count: broadcast.preview.withoutConsent }) : undefined}
                      confirm={t('common.send')}
                      loading={busy}
                      onCancel={() => setBroadcast(null)}
                      onConfirm={() => void run(() => endpoints3.broadcast(packageId, from, { templateName: broadcast.template!, dryRun: false }), t('trips.broadcastSent')).then((ok) => ok && setBroadcast(null))}
                    />
                  ) : (
                    <Button title={t('trips.preview')} disabled={!broadcast.template} loading={busy} testID="trip.broadcast.preview" onPress={async () => {
                      setBusy(true);
                      try {
                        setBroadcast({ ...broadcast, preview: await endpoints3.broadcast(packageId, from, { templateName: broadcast.template!, dryRun: true }) });
                      } catch (e) {
                        toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
                      } finally {
                        setBusy(false);
                      }
                    }} />
                  )}
                </View>
              ) : (
                <View style={{ marginHorizontal: gutter, marginBottom: 14 }}>
                  <Button title={t('trips.notifyGroup', { count: d.travelers })} variant="tonal" icon="whatsapp" testID="trip.broadcast.open" onPress={() => setBroadcast({ template: templates[0]?.name ?? null, preview: null })} />
                </View>
              )}
            </>
          ) : null}

          <SectionLabel label={t('trips.emergency')} />
          <Group testID="trip.emergency">
            {d.emergency.map((e, i) => (
              <Row key={`${e.label}-${i}`} testID={`trip.emergency.${i}`} title={e.label} caption={e.phone} trailing={<LinkButton title={t('common.call')} testID={`trip.emergency.${i}.call`} onPress={() => void Linking.openURL(`tel:${e.phone}`)} />} last={i === d.emergency.length - 1} />
            ))}
          </Group>
          <Group testID="trip.links">
            <Row testID="trip.link.rooming" title={t('rooming.title')} onPress={() => go(nav, 'Rooming', { packageId, from, title: d.title })} />
            <Row testID="trip.link.return" title={t('return.title')} onPress={() => go(nav, 'TripReturn', { packageId, from, title: d.title })} last />
          </Group>
        </>
      )}
    </Page>
  );
}

/** Retour (spec M10, mockup Retour): review requests, recent reviews, next trip offer (consent checked). */
export function TripReturnScreen() {
  const locale = useLocale();
  const th = useTheme();
  const roles = useRoles();
  const { packageId, from, title } = useRoute().params as { packageId: string; from: string; title?: string };
  const q = useTripReturn(packageId, from);
  const overview = useChatOverview(can(roles, 'useMessages'));
  const marketing = (overview.data?.templates ?? []).filter((x) => x.status === 'APPROVED' && x.category === 'MARKETING');
  const [offer, setOffer] = useState<{ packageId: string; template: string | null; preview: BroadcastResult | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const send = async (dryRun: boolean) => {
    if (!offer?.template) return;
    setBusy(true);
    try {
      const res = await endpoints3.offer(packageId, from, { packageId: offer.packageId, templateName: offer.template, dryRun });
      if (dryRun) setOffer({ ...offer, preview: res });
      else {
        toast(t('trips.broadcastSent'));
        setOffer(null);
      }
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page testID="return.screen" eyebrow={title} title={t('return.title')}>
      {!d ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="return.error" /> : <SkeletonRows count={3} testID="return.loading" />
      ) : (
        <>
          <View testID="return.stats" style={{ flexDirection: 'row', gap: 8, marginHorizontal: gutter, marginBottom: 18 }}>
            {[
              [String(d.reviewRequests.sent), t('return.sent')],
              [String(d.reviewRequests.reviews), t('return.reviews')],
              [d.reviewRequests.average !== null ? `${String(d.reviewRequests.average).replace('.', locale === 'fr' ? ',' : '.')} ★` : '—', t('return.average')],
            ].map(([v, l]) => (
              <View key={l} style={{ flex: 1, backgroundColor: th.plate, borderRadius: radius.md, padding: 12 }}>
                <Text style={[font.figure, { color: th.text }]}>{v}</Text>
                <Text style={[font.small, { color: th.muted }]}>{l}</Text>
              </View>
            ))}
          </View>
          <SectionLabel label={t('return.recent')} />
          {d.recentReviews.length ? (
            <Group testID="return.reviews">
              {d.recentReviews.map((r, i) => (
                <Row key={r.id} testID={`return.review.${r.id}`} title={`${r.author} · ${'★'.repeat(Math.round(r.rating))}`} caption={`« ${r.text} »`} captionTone={r.rating <= 3 ? 'amber' : 'muted'} trailing={r.url ? <LinkButton title={t('return.reply')} testID={`return.review.${r.id}.reply`} onPress={() => void Linking.openURL(r.url!)} /> : null} last={i === d.recentReviews.length - 1} />
              ))}
            </Group>
          ) : (
            <EmptyState title={t('return.noReviews')} testID="return.reviews.empty" />
          )}
          <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4, marginTop: -12, marginBottom: 14 }]}>{t('return.replyOnGoogle')}</Text>
          {d.suggestions.length && can(roles, 'useMessages') ? (
            <>
              <SectionLabel label={t('return.nextTrip')} />
              <Group testID="return.suggestions">
                {d.suggestions.map((s, i) => (
                  <Row key={s.packageId} testID={`return.suggestion.${s.packageId}`} title={s.title} caption={s.fromPrice ? t('prospect.from', { amount: formatMoney(s.fromPrice, locale), date: s.nextDeparture ? formatDayMonth(s.nextDeparture, locale) : '—' }) : null} onPress={() => setOffer({ packageId: s.packageId, template: marketing[0]?.name ?? null, preview: null })} last={i === d.suggestions.length - 1} />
                ))}
              </Group>
              {offer ? (
                <View testID="return.offer" style={{ marginHorizontal: gutter, gap: 8 }}>
                  {marketing.length ? <ChoiceChips label={t('conversation.templates')} testID="return.offer.template" value={offer.template} onChange={(template) => setOffer({ ...offer, template, preview: null })} options={marketing.map((x) => ({ key: x.name, label: x.name }))} /> : <Text style={[font.caption, { color: th.muted }]}>{t('conversation.noTemplate')}</Text>}
                  {offer.preview ? (
                    <ConfirmCard testID="return.offer.confirm" title={t('trips.broadcastTitle', { count: offer.preview.recipients })} body={offer.preview.withoutConsent ? t('trips.withoutConsent', { count: offer.preview.withoutConsent }) : undefined} confirm={t('common.send')} loading={busy} onCancel={() => setOffer(null)} onConfirm={() => void send(false)} />
                  ) : (
                    <Button title={t('trips.preview')} disabled={!offer.template} loading={busy} testID="return.offer.preview" onPress={() => void send(true)} />
                  )}
                </View>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}

