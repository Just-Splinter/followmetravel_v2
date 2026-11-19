import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useCounts, useDossiers, usePrefetchDossier, useRoles } from '@/api/queries';
import type { DossierFilter, DossierSummary, Stage } from '@/api/types';
import { DOCK_SPACE } from '@/components/Dock';
import { Chip, EmptyState, ErrorState, IconButton, LinkButton, Masthead, SectionLabel, SkeletonRows, StaleLine, Tap } from '@/components/ui';
import { formatNumber, formatTime } from '@/lib/format';
import { t, useLocale } from '@/lib/i18n';
import type { DossiersParams } from '@/lib/deeplink';
import { useOffline } from '@/lib/offline';
import { defaultDossierFilter } from '@/lib/permissions';
import { activeTotal, STAGES, stagePluralKey } from '@/lib/stages';
import { isStaleShown } from '@/lib/viewState';
import { font, gutter, useTheme } from '@/theme';
import { DossierRow } from './DossierRow';

const FILTERS: DossierFilter[] = ['prereservation', 'mine', 'new', 'overdue'];
const FILTER_LABEL = { prereservation: 'dossiers.filterPrereservation', mine: 'dossiers.filterMine', new: 'dossiers.filterNew', overdue: 'dossiers.filterOverdue' } as const;

/**
 * Dossiers (spec M3, mockup Dossiers): the pipeline from prospect to completed trip. Counts per
 * stage, filters "à moi / nouveaux / retards" (agents start on "à moi"), cursor pages of 30,
 * newest unopened first. The search button opens the global search. « Pré-réservations »: the
 * site's requests in progress, to review first (oldest at the top, late ones in red), then the
 * receipts to check, then offers and deposits by deadline (order of the API).
 */
export function DossiersScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const route = useRoute();
  const params = (route.params ?? {}) as DossiersParams;
  const roles = useRoles();
  const [stage, setStage] = useState<Stage | null>(params.stage ?? null);
  const [filter, setFilter] = useState<DossierFilter | null>(params.filter ?? defaultDossierFilter(roles));
  const [q, setQ] = useState<string | null>(params.q ?? null);
  const offline = useOffline();

  // A link from Aujourd'hui, a notification or the search lands with its own selection.
  useEffect(() => {
    if (params.stage !== undefined || params.filter !== undefined || params.q !== undefined) {
      setStage(params.stage ?? null);
      setFilter(params.filter ?? null);
      setQ(params.q ?? null);
    }
  }, [params.stage, params.filter, params.q]);

  const counts = useCounts(filter === 'mine');
  const list = useDossiers({ stage, filter, q });
  const prefetch = usePrefetchDossier();
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const [refreshing, setRefreshing] = useState(false);

  const open = useCallback((d: DossierSummary) => (nav.navigate as (n: string, p: object) => void)(d.kind === 'prospect' ? 'Prospect' : 'Dossier', { id: d.id }), [nav]);
  const pressIn = useCallback((d: DossierSummary) => d.kind === 'reservation' && prefetch(d.id), [prefetch]);
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([list.refetch(), counts.refetch()]).catch(() => undefined);
    setRefreshing(false);
  };

  const header = (
    <View>
      <Masthead
        testID="dossiers.header"
        kicker={t('dossiers.kicker')}
        title={t('dossiers.title')}
        count={counts.data ? formatNumber(activeTotal(counts.data)) : null}
        right={<IconButton name="search" label={t('dossiers.search')} testID="dossiers.header.search" onPress={() => nav.navigate('Search' as never)} />}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={t('dossiers.stages')} contentContainerStyle={{ gap: 8, paddingHorizontal: gutter, paddingBottom: 12 }}>
        {STAGES.map((s) => {
          const on = stage === s;
          const n = counts.data?.[s];
          return (
            <Tap key={s} testID={`dossiers.stage.${s}`} role="tab" selected={on} label={`${t(stagePluralKey(s))}${n !== undefined ? `, ${n}` : ''}`} onPress={() => setStage(on ? null : s)} style={{ minWidth: 74, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 16, backgroundColor: on ? th.ink : th.plate }}>
              <Text style={[font.figure, { color: on ? th.onInk : th.text }]}>{n !== undefined ? formatNumber(n) : '·'}</Text>
              <Text style={[font.small, { fontFamily: font.captionMedium.fontFamily, color: on ? th.onInkSoft : th.muted }]}>{t(stagePluralKey(s))}</Text>
            </Tap>
          );
        })}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: gutter, paddingBottom: 18, flexWrap: 'wrap' }}>
        {FILTERS.map((f) => (
          <Chip key={f} label={t(FILTER_LABEL[f])} active={filter === f} onPress={() => setFilter(filter === f ? null : f)} testID={`dossiers.filter.${f}`} />
        ))}
      </View>
      {isStaleShown(list, offline) ? <StaleLine time={formatTime(new Date(list.dataUpdatedAt || Date.now()))} testID="dossiers.stale" /> : null}
      <SectionLabel
        testID="dossiers.section"
        label={q ? t('dossiers.query', { q }) : filter === 'prereservation' && !stage ? t('dossiers.prereservations') : stage ? t('dossiers.allStage', { stage: t(stagePluralKey(stage)), count: counts.data?.[stage] ?? items.length }) : t('dossiers.all')}
        action={q ? { title: t('dossiers.clearQuery'), testID: 'dossiers.query.clear', onPress: () => setQ(null) } : undefined}
      />
    </View>
  );

  const empty = list.isPending ? (
    <SkeletonRows count={5} testID="dossiers.loading" />
  ) : list.error && !items.length ? (
    <ErrorState title={t('dossiers.errorTitle')} error={list.error} onRetry={() => void list.refetch()} testID="dossiers.error" />
  ) : stage || filter || q ? (
    <EmptyState title={t('dossiers.emptyFilter')} body={t('dossiers.emptyFilterBody')} testID="dossiers.empty" />
  ) : (
    <EmptyState title={t('dossiers.empty')} body={t('dossiers.emptyBody')} testID="dossiers.empty" />
  );

  return (
    <View testID="dossiers.screen" style={{ flex: 1, backgroundColor: th.bg }}>
      <FlashList
        testID="dossiers.list"
        data={items}
        keyExtractor={(d) => d.id}
        renderItem={({ item, index }) => (
          <View style={{ marginHorizontal: gutter, backgroundColor: th.plate, borderTopLeftRadius: index === 0 ? 18 : 0, borderTopRightRadius: index === 0 ? 18 : 0, borderBottomLeftRadius: index === items.length - 1 ? 18 : 0, borderBottomRightRadius: index === items.length - 1 ? 18 : 0, overflow: 'hidden' }}>
            <DossierRow d={item} locale={locale} last={index === items.length - 1} onPress={open} onPressIn={pressIn} />
          </View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={list.hasNextPage ? <View style={{ padding: 16, alignItems: 'center' }}><LinkButton title="…" onPress={() => void list.fetchNextPage()} testID="dossiers.list.more" /></View> : null}
        onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && void list.fetchNextPage()}
        onEndReachedThreshold={0.5}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={th.brand} />}
        contentContainerStyle={{ paddingBottom: DOCK_SPACE }}
      />
    </View>
  );
}

