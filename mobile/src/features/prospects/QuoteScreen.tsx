import { useEffect, useState } from 'react';
import { Linking, Share, Text, TextInput, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { ApiError } from '@/api/client';
import { endpoints, keys } from '@/api/endpoints';
import { endpoints2 } from '@/api/endpoints2';
import { useQuoteOptions } from '@/api/queries2';
import type { Quote, RoomType } from '@/api/types';
import { toast } from '@/components/Sheet';
import { Button, ChoiceChips, EmptyState, ErrorState, errorMessage, FormLabel, Group, LinkButton, Page, Row, Segmented, SkeletonRows, Stepper, SumLine } from '@/components/ui';
import { formatDayMonth, formatMoney } from '@/lib/format';
import { buildQuoteRequest, paxOf, quoteProblem, type QuoteState } from '@/lib/quote';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { font, gutter, radius, useTheme } from '@/theme';

type Params = { prospectId?: string; packageId?: string; clientName?: string; phone?: string | null; email?: string | null };

/**
 * Devis en 1 minute (spec M4, mockup Devis): departure, formula, hotel, rooms and children; the
 * price, lines and PDF come from the server (POST /v1/quotes, same pricing as the site). Sent on
 * WhatsApp (24 h window) or by e-mail; the prefilled booking link can be shared.
 */
export function QuoteScreen() {
  const locale = useLocale();
  const th = useTheme();
  const qc = useQueryClient();
  const params = (useRoute().params ?? {}) as Params;
  const [packageId, setPackageId] = useState<string | null>(params.packageId ?? null);
  const [search, setSearch] = useState('');
  const options = useQuoteOptions(packageId);
  const [state, setState] = useState<QuoteState>({ prospectId: params.prospectId ?? null, packageId: packageId ?? '', departureFrom: null, categoryIndex: null, hotelIndex: null, rooms: { double: 1 }, children: 0 });
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const packages = useQuery({ queryKey: ['quote-packages', search], queryFn: () => endpoints.search(search), enabled: !packageId && search.trim().length >= 2 });

  // Defaults once the package is known: first open departure, first formula and hotel.
  useEffect(() => {
    const o = options.data;
    if (!o) return;
    setState((s) => ({
      ...s,
      packageId: o.packageId,
      departureFrom: s.departureFrom ?? o.departures.find((d) => !d.closed)?.from ?? null,
      categoryIndex: s.categoryIndex ?? (o.categories.length ? 0 : null),
      hotelIndex: s.hotelIndex ?? (o.categories[0]?.hotels.length ? 0 : null),
    }));
  }, [options.data]);

  const update = (patch: Partial<QuoteState>) => {
    setState((s) => ({ ...s, ...patch }));
    setQuote(null);
  };
  const problem = quoteProblem(state, options.data ?? null);
  const compute = async () => {
    if (problem) return setError(t(`quote.problem.${problem}` as MessageKey));
    setError(null);
    setBusy('compute');
    try {
      setQuote(await endpoints2.createQuote(buildQuoteRequest(state)));
      if (params.prospectId) void qc.invalidateQueries({ queryKey: keys.prospect(params.prospectId) });
    } catch (e) {
      setError(errorMessage(e) ?? (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const send = async (channel: 'whatsapp' | 'email') => {
    if (!quote) return;
    setBusy(channel);
    try {
      await endpoints2.sendQuote(quote.id, { channel, ...(channel === 'whatsapp' && params.phone ? { phone: params.phone } : {}), ...(channel === 'email' && params.email ? { email: params.email } : {}) });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('quote.sent'));
      if (params.prospectId) void qc.invalidateQueries({ queryKey: keys.prospect(params.prospectId) });
    } catch (e) {
      const closed = e instanceof ApiError && (e.code === 'wa_window_closed' || e.body.type === 'wa_window_closed');
      const message = closed ? t('quote.windowClosed') : (errorMessage(e) ?? t('error.generic'));
      setError(message);
      // The inline line sits under the result, often behind the footer: the error is also toasted.
      toast(message, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const o = options.data;
  const category = o && state.categoryIndex !== null ? o.categories[state.categoryIndex] : null;
  return (
    <Page
      testID="quote.screen"
      eyebrow={params.clientName ? t('quote.kicker', { name: params.clientName }) : t('quote.kickerNoClient')}
      title={o?.title ?? t('quote.choosePackage')}
      footer={
        o ? (
          quote ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button title={t('quote.pdf')} variant="tonal" testID="quote.footer.pdf" onPress={() => void Linking.openURL(quote.pdfUrl)} />
                </View>
                <View style={{ flex: 1.3 }}>
                  <Button title={t('quote.sendWhatsapp')} icon="whatsapp" loading={busy === 'whatsapp'} testID="quote.footer.whatsapp" onPress={() => void send('whatsapp')} />
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button title={t('quote.sendEmail')} variant="tonal" loading={busy === 'email'} testID="quote.footer.email" onPress={() => void send('email')} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button title={t('common.share')} variant="tonal" testID="quote.footer.share" onPress={() => void Share.share({ message: t('quote.shareMessage', { url: quote.bookingUrl }) })} />
                </View>
              </View>
            </View>
          ) : (
            <Button title={t('quote.compute')} loading={busy === 'compute'} testID="quote.footer.compute" onPress={() => void compute()} />
          )
        ) : undefined
      }
    >
      {!packageId ? (
        <View style={{ marginHorizontal: gutter, gap: 10 }}>
          <TextInput testID="quote.package.search" accessibilityLabel={t('quote.searchPackage')} placeholder={t('quote.searchPackage')} placeholderTextColor={th.muted} value={search} onChangeText={setSearch} style={[font.body, { height: 48, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, paddingHorizontal: 14, textAlign: 'auto' }]} />
          {packages.data?.packages.length ? (
            <Group style={{ marginHorizontal: 0 }} testID="quote.packages">
              {packages.data.packages.map((p, i) => (
                <Row key={p.id} testID={`quote.package.${p.id}`} title={p.title} onPress={() => setPackageId(p.id)} last={i === packages.data!.packages.length - 1} />
              ))}
            </Group>
          ) : packages.data ? (
            <Text style={[font.caption, { color: th.muted }]}>{t('quote.noPackage')}</Text>
          ) : null}
        </View>
      ) : !o ? (
        options.error ? <ErrorState error={options.error} onRetry={() => void options.refetch()} testID="quote.error" /> : <SkeletonRows count={4} avatar={false} testID="quote.loading" />
      ) : (
        <View style={{ marginHorizontal: gutter }}>
          <LinkButton title={t('quote.changePackage')} testID="quote.package.change" onPress={() => {
            setPackageId(null);
            setQuote(null);
            setState((s) => ({ ...s, departureFrom: null, categoryIndex: null, hotelIndex: null }));
          }} />
          <FormLabel>{t('quote.departure')}</FormLabel>
          {o.departures.length ? (
            <ChoiceChips
              label={t('quote.departure')}
              testID="quote.departure"
              value={state.departureFrom}
              onChange={(departureFrom) => update({ departureFrom })}
              options={o.departures.map((d) => ({ key: d.from, label: `${d.iso ? formatDayMonth(d.iso, locale) : d.from}${d.closed ? ` · ${t('quote.closed')}` : ''}`, disabled: d.closed }))}
            />
          ) : (
            <EmptyState title={t('departures.empty')} testID="quote.departures.empty" />
          )}
          {o.categories.length > 1 ? (
            <>
              <FormLabel>{t('quote.formula')}</FormLabel>
              <Segmented label={t('quote.formula')} testID="quote.formula" value={String(state.categoryIndex ?? 0)} onChange={(k) => update({ categoryIndex: Number(k), hotelIndex: o.categories[Number(k)]?.hotels.length ? 0 : null })} options={o.categories.map((c) => ({ key: String(c.index), label: c.label }))} />
            </>
          ) : null}
          {category && category.hotels.length > 1 ? (
            <>
              <FormLabel>{t('quote.hotel')}</FormLabel>
              <ChoiceChips label={t('quote.hotel')} testID="quote.hotel" value={String(state.hotelIndex ?? 0)} onChange={(k) => update({ hotelIndex: Number(k) })} options={category.hotels.map((h) => ({ key: String(h.index), label: h.name }))} />
            </>
          ) : null}
          <FormLabel>{t('quote.rooms')}</FormLabel>
          <View style={{ backgroundColor: th.plate, borderRadius: radius.md }}>
            {o.roomTypes.map((rt: RoomType) => (
              <Stepper key={rt} label={t(`quote.room.${rt}` as MessageKey)} testID={`quote.room.${rt}`} value={state.rooms[rt] ?? 0} max={10} onChange={(v) => update({ rooms: { ...state.rooms, [rt]: v } })} />
            ))}
            <Stepper label={t('quote.children')} testID="quote.children" value={state.children} max={10} onChange={(children) => update({ children })} />
          </View>
          <Text style={[font.caption, { color: th.muted, marginTop: 8 }]}>{t('quote.pax', { count: paxOf(state.rooms, state.children) })}</Text>
          {quote ? (
            <View testID="quote.result" style={{ marginTop: 16, backgroundColor: th.plate, borderRadius: radius.md, padding: 16 }}>
              {quote.lines.map((l, i) => (
                <SumLine key={i} label={l.label} value={formatMoney(l.amount, locale)} testID={`quote.line.${i}`} />
              ))}
              <View style={{ height: 1, backgroundColor: th.hairline, marginVertical: 6 }} />
              <SumLine label={t('quote.total')} value={formatMoney(quote.total, locale)} strong testID="quote.total" />
              <Text style={[font.small, { color: th.muted, marginTop: 6 }]}>{t('quote.serverPrice')}</Text>
            </View>
          ) : null}
          {error ? (
            <Text testID="quote.problem" accessibilityRole="alert" style={[font.caption, { color: th.red, marginTop: 12 }]}>
              {error}
            </Text>
          ) : null}
        </View>
      )}
    </Page>
  );
}
