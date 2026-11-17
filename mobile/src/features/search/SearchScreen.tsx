import { useEffect, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { endpoints, keys, stale } from '@/api/endpoints';
import { usePrefetchDossier } from '@/api/queries';
import type { DossierSummary } from '@/api/types';
import { Icon } from '@/components/Icon';
import { toast } from '@/components/Sheet';
import { Avatar, EmptyState, ErrorState, Group, LinkButton, Row, SectionLabel, SkeletonRows, Tap } from '@/components/ui';
import { formatDayMonth } from '@/lib/format';
import { t, useLocale } from '@/lib/i18n';
import { highlight, maskPhone, searchQuery } from '@/lib/phone';
import { font, fontFamily, gutter, radius, useTheme } from '@/theme';

const RECENT_KEY = 'fmt.recent-searches';
const MAX_RECENT = 6;

/** Recent searches: newest first, no duplicates, six at most (pure, tested). */
export function pushRecent(list: string[], q: string): string[] {
  const v = q.trim();
  if (v.length < 2) return list;
  return [v, ...list.filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, MAX_RECENT);
}

/**
 * Recherche globale (spec M3, mockup Recherche): name, phone with or without 0 / +212, FMT
 * reference, trip, in one call to /v1/search. A Moroccan number is sent in E.164 so "0612…" and
 * "+212 612…" find the same client (E-04). A client opens their dossiers.
 */
export function SearchScreen() {
  const locale = useLocale();
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const nav = useNavigation();
  const prefetch = usePrefetchDossier();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    void AsyncStorage.getItem(RECENT_KEY)
      .then((raw) => setRecent(raw ? (JSON.parse(raw) as string[]) : []))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const id = setTimeout(() => setQ(text.trim().length >= 2 ? searchQuery(text) : ''), 250);
    return () => clearTimeout(id);
  }, [text]);

  const res = useQuery({ queryKey: keys.search(q), queryFn: () => endpoints.search(q), enabled: q.length >= 2, staleTime: stale.search });

  const remember = () => {
    const next = pushRecent(recent, text);
    setRecent(next);
    void AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next)).catch(() => undefined);
  };
  const go = (name: string, params: object) => {
    remember();
    (nav.navigate as (n: string, p: object) => void)(name, params);
  };
  const openDossier = (d: DossierSummary) => go(d.kind === 'prospect' ? 'Prospect' : 'Dossier', { id: d.id });
  const marked = (s: string) =>
    highlight(s, text).map((p, i) =>
      p.match ? (
        <Text key={i} style={{ backgroundColor: th.brandSoft, color: th.brandText }}>
          {p.text}
        </Text>
      ) : (
        p.text
      ),
    );
  const data = res.data;
  const empty = data && !data.clients.length && !data.dossiers.length && !data.packages.length;

  return (
    <View testID="search.screen" style={{ flex: 1, backgroundColor: th.bg }}>
      <View style={{ paddingTop: insets.top + 10, paddingHorizontal: gutter, paddingBottom: 14, flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, borderRadius: radius.pill, backgroundColor: th.plate, paddingHorizontal: 14 }}>
          <Icon name="search" size={18} color={th.muted} />
          <TextInput
            testID="search.query.input"
            accessibilityLabel={t('search.placeholder')}
            placeholder={t('search.placeholder')}
            placeholderTextColor={th.muted}
            value={text}
            onChangeText={setText}
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            onSubmitEditing={remember}
            style={[font.bodyMedium, { flex: 1, fontSize: 16, color: th.text, textAlign: 'auto' }]}
          />
        </View>
        <Tap testID="search.header.cancel" label={t('search.cancel')} onPress={() => nav.goBack()} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={[font.bodyStrong, { fontSize: 14, color: th.text }]}>{t('search.cancel')}</Text>
        </Tap>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        {q.length < 2 ? null : res.isPending ? (
          <SkeletonRows count={3} testID="search.loading" />
        ) : res.error && !data ? (
          <ErrorState error={res.error} onRetry={() => void res.refetch()} testID="search.error" />
        ) : empty ? (
          <EmptyState title={t('search.noResults', { q: text.trim() })} body={t('search.hint')} testID="search.empty" />
        ) : data ? (
          <>
            {data.clients.length ? (
              <>
                <SectionLabel label={t('search.clients', { count: data.clients.length })} />
                <Group testID="search.clients">
                  {data.clients.map((c, i) => (
                    <Row
                      key={c.id}
                      testID={`search.client.${c.id}`}
                      title={c.name}
                      titleNode={<Text style={[font.bodyMedium, { color: th.text }]}>{marked(c.name)}</Text>}
                      caption={c.phone ? maskPhone(c.phone) : null}
                      leading={<Avatar name={c.name} size={34} />}
                      onPress={() => go('Tabs', { screen: 'Dossiers', params: { q: c.phone ? searchQuery(c.phone) : c.name } })}
                      last={i === data.clients.length - 1}
                    />
                  ))}
                </Group>
              </>
            ) : null}
            {data.dossiers.length ? (
              <>
                <SectionLabel label={t('search.dossiers', { count: data.dossiers.length })} />
                <Group testID="search.dossiers">
                  {data.dossiers.map((d, i) => (
                    <Row
                      key={d.id}
                      testID={`search.dossier.${d.id}`}
                      title={d.ref ?? d.clientName}
                      titleNode={<Text style={[font.bodyMedium, { color: th.text }]}>{marked(d.ref ?? d.clientName)}</Text>}
                      caption={[d.clientName, d.title, d.dateFrom ? formatDayMonth(d.dateFrom, locale) : null].filter(Boolean).join(' · ')}
                      onPressIn={() => d.kind === 'reservation' && prefetch(d.id)}
                      onPress={() => openDossier(d)}
                      last={i === data.dossiers.length - 1}
                    />
                  ))}
                </Group>
              </>
            ) : null}
            {data.packages.length ? (
              <>
                <SectionLabel label={t('search.trips', { count: data.packages.length })} />
                <Group testID="search.trips">
                  {data.packages.map((p, i) => (
                    <Row key={p.id} testID={`search.trip.${p.id}`} title={p.title} titleNode={<Text style={[font.bodyMedium, { color: th.text }]}>{marked(p.title)}</Text>} onPress={() => toast(t('search.tripSoon'))} last={i === data.packages.length - 1} />
                  ))}
                </Group>
              </>
            ) : null}
          </>
        ) : null}

        {recent.length ? (
          <>
            <View style={{ marginHorizontal: gutter + 4, marginBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={[font.label, { color: th.muted }]}>{t('search.recent')}</Text>
              <LinkButton
                title={t('search.clear')}
                testID="search.recent.clear"
                onPress={() => {
                  setRecent([]);
                  void AsyncStorage.removeItem(RECENT_KEY).catch(() => undefined);
                }}
              />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginHorizontal: gutter }}>
              {recent.map((r, i) => (
                <Tap key={r} testID={`search.recent.${i}`} label={r} onPress={() => setText(r)} style={{ height: 36, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: th.plate, justifyContent: 'center' }}>
                  <Text style={[font.captionMedium, { fontFamily: fontFamily.medium, color: th.text }]}>{r}</Text>
                </Tap>
              ))}
            </View>
          </>
        ) : null}
        <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4, marginTop: 14 }]}>{t('search.hint')}</Text>
      </ScrollView>
    </View>
  );
}
