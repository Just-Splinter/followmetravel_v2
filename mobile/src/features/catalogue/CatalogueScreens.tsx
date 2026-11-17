import { useState } from 'react';
import { Linking, Share, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { endpoints } from '@/api/endpoints';
import { endpoints3, keys3 } from '@/api/endpoints3';
import { useRoles } from '@/api/queries';
import { useCatalogue, useRooming } from '@/api/queries3';
import type { CatalogueFilter, CatalogueItem, Rooming, RoomingTraveler } from '@/api/types';
import { Sheet, toast } from '@/components/Sheet';
import { Button, ChoiceChips, ConfirmCard, EmptyState, ErrorState, errorMessage, FormLabel, Group, LinkButton, Page, Pill, Row, SectionLabel, SkeletonRows, TextArea, Toggle } from '@/components/ui';
import { exportFileName, downloadAndShare } from '@/lib/files';
import { formatDayMonth, formatMoney, parseAmount } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { assignTraveler, roomsWithSpace } from '@/lib/ops';
import { can } from '@/lib/permissions';
import { font, gutter, radius, useTheme } from '@/theme';

const FILTERS: (CatalogueFilter | 'all')[] = ['all', 'published', 'draft', 'lastSeats', 'full'];
const go = (nav: unknown, name: string, params: object) => ((nav as { navigate: (n: string, p: object) => void }).navigate)(name, params);

/**
 * Catalogue léger (spec M13, mockup Catalogue): publish / unpublish, « Dernières places », a new
 * « dès » price (confirmed, audited; Omra prices are per formula), close a full departure, share.
 * Agents may only toggle « Dernières places »; accounting has no access (API matrix).
 */
export function CatalogueScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const roles = useRoles();
  const admin = can(roles, 'closeDepartureSales');
  const [filter, setFilter] = useState<CatalogueFilter | 'all'>('all');
  const q = useCatalogue(filter);
  const [price, setPrice] = useState<{ item: CatalogueItem; value: string; confirm: boolean } | null>(null);
  const [closing, setClosing] = useState<CatalogueItem | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(done);
      await qc.invalidateQueries({ queryKey: keys3.catalogueAll });
      return true;
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page testID="catalogue.screen" eyebrow={t('catalogue.kicker')} title={t('catalogue.title')} titleExtra={q.data ? <Text style={[font.count, { fontSize: 18, color: th.brandText, marginStart: 6 }]}>{q.data.length}</Text> : undefined}>
      <View style={{ marginHorizontal: gutter, marginBottom: 14 }}>
        <ChoiceChips label={t('catalogue.filter')} testID="catalogue.filter" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ key: f, label: t(`catalogue.filter.${f}` as MessageKey) }))} />
      </View>
      {!q.data ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="catalogue.error" /> : <SkeletonRows count={3} testID="catalogue.loading" />
      ) : q.data.length === 0 ? (
        <EmptyState title={t('catalogue.empty')} testID="catalogue.empty" />
      ) : (
        q.data.map((it) => {
          const full = !!it.nextDeparture?.capacity && it.nextDeparture.sold >= it.nextDeparture.capacity;
          return (
            <View key={it.id} testID={`catalogue.item.${it.id}`} style={{ marginHorizontal: gutter, marginBottom: 14, backgroundColor: th.plate, borderRadius: radius.md, padding: 16, gap: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={[font.subtitle, { color: th.text }]}>{it.title}</Text>
                  <Text style={[font.caption, { color: th.muted }]}>
                    {it.nextDeparture ? t('catalogue.next', { date: formatDayMonth(it.nextDeparture.from, locale), sold: it.nextDeparture.sold, capacity: it.nextDeparture.capacity ?? '∞' }) : t('catalogue.noDeparture')}
                  </Text>
                </View>
                <Pill label={it.status === 'published' ? t('omra.published') : t('omra.draft')} tone={it.status === 'published' ? 'green' : 'inset'} />
              </View>
              {admin ? <Row testID={`catalogue.item.${it.id}.published`} title={t('catalogue.publishedToggle')} trailing={<Toggle value={it.status === 'published'} label={t('catalogue.publishedToggle')} testID={`catalogue.item.${it.id}.published.toggle`} onChange={(v) => void run(() => endpoints3.patchCatalogue(it.id, { status: v ? 'published' : 'draft' }), t('notifications.saved'))} />} last /> : null}
              {can(roles, 'manageProspects') ? <Row testID={`catalogue.item.${it.id}.lastSeats`} title={t('omra.lastSeatsToggle')} trailing={<Toggle value={it.lastSeats} label={t('omra.lastSeatsToggle')} testID={`catalogue.item.${it.id}.lastSeats.toggle`} onChange={(v) => void run(() => endpoints3.patchCatalogue(it.id, { lastSeats: v }), t('notifications.saved'))} />} last /> : null}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={[font.figure, { color: th.text }]}>{it.fromPrice ? t('catalogue.fromPrice', { amount: formatMoney(it.fromPrice, locale) }) : '—'}</Text>
                <View style={{ flexDirection: 'row', gap: 14 }}>
                  {admin && it.kind === 'package' ? <LinkButton title={t('catalogue.changePrice')} testID={`catalogue.item.${it.id}.price`} onPress={() => setPrice({ item: it, value: String(it.fromPrice || ''), confirm: false })} /> : null}
                  {it.kind === 'omra' ? <LinkButton title={t('catalogue.openOmra')} testID={`catalogue.item.${it.id}.omra`} onPress={() => go(nav, 'Omra', { id: it.id })} /> : null}
                  <LinkButton title={t('common.share')} testID={`catalogue.item.${it.id}.share`} onPress={() => go(nav, 'ShareTrip', { id: it.id, title: it.title, from: it.nextDeparture?.from ?? null })} />
                </View>
              </View>
              {admin && full && !it.nextDeparture?.closed ? <Button title={t('catalogue.closeFull', { date: formatDayMonth(it.nextDeparture!.from, locale) })} variant="tonal" testID={`catalogue.item.${it.id}.close`} onPress={() => setClosing(it)} /> : null}
              {price?.item.id === it.id ? (
                price.confirm ? (
                  <ConfirmCard testID="catalogue.price.confirm" title={t('catalogue.priceTitle', { before: formatMoney(it.fromPrice, locale), after: formatMoney(parseAmount(price.value), locale) })} body={t('catalogue.priceBody')} confirm={t('omra.applyPrice')} loading={busy} onCancel={() => setPrice(null)} onConfirm={() => void run(() => endpoints3.setPrice(it.id, { newFromPrice: parseAmount(price.value), confirm: true }), t('omra.priceApplied')).then((ok) => ok && setPrice(null))} />
                ) : (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput testID="catalogue.price.input" accessibilityLabel={t('omra.newPrice')} keyboardType="decimal-pad" value={price.value} onChangeText={(value) => setPrice({ ...price, value })} style={[font.body, { flex: 1, height: 44, borderRadius: radius.sm, backgroundColor: th.bg, color: th.text, paddingHorizontal: 12, textAlign: 'auto' }]} />
                    <Button title={t('common.confirm')} testID="catalogue.price.next" disabled={!(parseAmount(price.value) > 0)} onPress={() => setPrice({ ...price, confirm: true })} />
                  </View>
                )
              ) : null}
              {closing?.id === it.id ? (
                <ConfirmCard testID="catalogue.close" danger title={t('departures.closeTitle')} body={t('departures.closeBody')} confirm={t('departures.close')} loading={busy} onCancel={() => setClosing(null)} onConfirm={() => void run(() => endpoints.closeDeparture(it.id, it.nextDeparture!.from, true), t('departures.closedToast')).then(() => setClosing(null))} />
              ) : null}
            </View>
          );
        })
      )}
      <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4 }]}>{t('catalogue.webOnly')}</Text>
    </Page>
  );
}

/** Partager un voyage (mockup Partager): a tracked short link, a message, WhatsApp / copy / story. */
export function ShareTripScreen() {
  useLocale();
  const th = useTheme();
  const { id, title, from } = useRoute().params as { id: string; title: string; from: string | null };
  const [message, setMessage] = useState(t('share.defaultMessage', { title }));
  const [busy, setBusy] = useState<string | null>(null);
  const share = async (channel: 'whatsapp' | 'link' | 'story') => {
    setBusy(channel);
    try {
      const res = await endpoints3.share(id, { channel, ...(from ? { departureFrom: from } : {}) });
      const text = `${message.trim()}\n${res.url}`;
      if (channel === 'whatsapp') await Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
      else if (channel === 'link') {
        await Clipboard.setStringAsync(res.url);
        toast(t('common.copied'));
      } else await Share.share({ message: text, url: res.imageUrl ?? res.url });
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Page testID="share.screen" eyebrow={t('catalogue.title')} title={t('share.title')}>
      <View style={{ marginHorizontal: gutter, gap: 10 }}>
        <Text style={[font.subtitle, { color: th.text }]}>{title}</Text>
        <FormLabel>{t('share.message')}</FormLabel>
        <TextArea label={t('share.message')} testID="share.message.input" value={message} onChangeText={setMessage} />
        <Button title={t('common.whatsapp')} icon="whatsapp" loading={busy === 'whatsapp'} testID="share.whatsapp" onPress={() => void share('whatsapp')} />
        <Button title={t('common.copy')} variant="tonal" loading={busy === 'link'} testID="share.link" onPress={() => void share('link')} />
        <Button title={t('share.story')} variant="tonal" loading={busy === 'story'} testID="share.story" onPress={() => void share('story')} />
        <Text style={[font.small, { color: th.muted }]}>{t('share.tracked')}</Text>
      </View>
    </Page>
  );
}

/**
 * Liste des chambres (spec M8, mockup Rooming): by hotel and room type, unassigned travellers
 * flagged and assigned here (saved, capacity checked by the API), export PDF / Excel, send.
 */
export function RoomingScreen() {
  useLocale();
  const th = useTheme();
  const qc = useQueryClient();
  const roles = useRoles();
  const { packageId, from, title } = useRoute().params as { packageId: string; from: string; title?: string };
  const q = useRooming(packageId, from);
  const [assigning, setAssigning] = useState<RoomingTraveler | null>(null);
  const [sending, setSending] = useState<{ supplier: 'hotel' | 'airline'; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const r = q.data;
  const editable = can(roles, 'editDossier');
  const assign = async (roomIndex: number) => {
    if (!r || !assigning) return;
    const next = assignTraveler(r, assigning, roomIndex);
    setAssigning(null);
    if (!next) return toast(t('rooming.full'), { tone: 'error' });
    setBusy(true);
    try {
      qc.setQueryData<Rooming>(keys3.rooming(packageId, from), await endpoints3.saveRooming(packageId, from, next.hotels));
      toast(t('notifications.saved'));
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const exportAs = async (format: 'pdf' | 'xlsx') => {
    try {
      await downloadAndShare(endpoints3.roomingExportPath(packageId, from, format), exportFileName('rooming', `${title ?? packageId}-${from}`, format));
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    }
  };
  const travelersCount = r ? r.hotels[0]?.rooms.reduce((s, x) => s + x.travelers.length, 0) ?? 0 : 0;
  return (
    <Page testID="rooming.screen" eyebrow={r ? t('rooming.kicker', { travelers: travelersCount + r.unassigned.length, rooms: r.hotels[0]?.rooms.length ?? 0 }) : title} title={t('rooming.title')}>
      {!r ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="rooming.error" /> : <SkeletonRows count={4} testID="rooming.loading" />
      ) : (
        <>
          {r.unassigned.length ? (
            <View testID="rooming.unassigned" style={{ marginHorizontal: gutter, marginBottom: 14, padding: 14, borderRadius: radius.md, backgroundColor: th.amberSoft, gap: 6 }}>
              <Text style={[font.bodyStrong, { color: th.amber }]}>{t('rooming.unassigned', { count: r.unassigned.length })}</Text>
              {r.unassigned.map((u) => (
                <View key={`${u.dossierId}:${u.travelerId}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[font.caption, { color: th.text }]}>{u.name}</Text>
                  {editable ? <LinkButton title={t('rooming.assign')} testID={`rooming.assign.${u.dossierId}.${u.travelerId}`} onPress={() => setAssigning(u)} /> : null}
                </View>
              ))}
            </View>
          ) : null}
          {r.hotels.length === 0 ? <EmptyState title={t('rooming.empty')} testID="rooming.empty" /> : null}
          {r.hotels.map((h, hi) => (
            <View key={`${h.name}-${hi}`}>
              <SectionLabel label={[h.city, h.name].filter(Boolean).join(' · ')} />
              <Group testID={`rooming.hotel.${hi}`}>
                {h.rooms.map((room, i) => (
                  <Row key={i} testID={`rooming.hotel.${hi}.room.${i}`} title={`${t(`omra.room.${room.type}` as MessageKey)} ${i + 1}`} caption={room.travelers.map((x) => x.name).join(' · ') || '—'} last={i === h.rooms.length - 1} />
                ))}
              </Group>
            </View>
          ))}
          <View style={{ marginHorizontal: gutter, gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button title={t('rooming.exportPdf')} variant="tonal" testID="rooming.export.pdf" onPress={() => void exportAs('pdf')} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={t('rooming.exportXlsx')} variant="tonal" testID="rooming.export.xlsx" onPress={() => void exportAs('xlsx')} />
              </View>
            </View>
            {editable ? (
              sending ? (
                <View testID="rooming.send.form" style={{ gap: 8 }}>
                  <ChoiceChips label={t('rooming.supplier')} testID="rooming.send.supplier" value={sending.supplier} onChange={(supplier) => setSending({ ...sending, supplier })} options={[{ key: 'hotel', label: t('rooming.hotel') }, { key: 'airline', label: t('rooming.airline') }]} />
                  <TextInput testID="rooming.send.email" accessibilityLabel={t('newProspect.email')} placeholder={t('newProspect.email')} placeholderTextColor={th.muted} keyboardType="email-address" autoCapitalize="none" value={sending.email} onChangeText={(email) => setSending({ ...sending, email })} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
                  <Button title={t('common.send')} loading={busy} disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sending.email)} testID="rooming.send.confirm" onPress={async () => {
                    setBusy(true);
                    try {
                      await endpoints3.sendRooming(packageId, from, sending);
                      toast(t('rooming.sent'));
                      setSending(null);
                    } catch (e) {
                      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
                    } finally {
                      setBusy(false);
                    }
                  }} />
                </View>
              ) : (
                <Button title={t('rooming.send')} testID="rooming.send" onPress={() => setSending({ supplier: 'hotel', email: '' })} />
              )
            ) : null}
          </View>
        </>
      )}
      <Sheet open={!!assigning} onClose={() => setAssigning(null)} testID="rooming.assignSheet" label={t('rooming.assign')}>
        <Text style={[font.title, { color: th.text, marginBottom: 12 }]}>{assigning?.name}</Text>
        <Group style={{ marginHorizontal: 0 }}>
          {r ? roomsWithSpace(r).map((x, i, arr) => <Row key={x.index} testID={`rooming.assignSheet.room.${x.index}`} title={`${t(`omra.room.${x.type}` as MessageKey)} ${x.index + 1}`} caption={x.names.join(' · ') || t('rooming.freePlaces', { count: x.free })} onPress={() => void assign(x.index)} last={i === arr.length - 1} />) : null}
        </Group>
      </Sheet>
    </Page>
  );
}
