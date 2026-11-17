import { memo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import * as Haptics from 'expo-haptics';
import { fontFamily, radius, shadow, useTheme } from '@/theme';
import { t, type MessageKey } from '@/lib/i18n';
import type { TabName } from '@/lib/permissions';
import { Icon, type IconName } from './Icon';
import { Tap } from './ui';

/** Room each tab screen leaves at the bottom so its last row clears the dock. */
export const DOCK_SPACE = 112;

const TABS: Record<TabName, { icon: IconName; label: MessageKey }> = {
  Today: { icon: 'today', label: 'tab.today' },
  Dossiers: { icon: 'dossiers', label: 'tab.dossiers' },
  Messages: { icon: 'messages', label: 'tab.messages' },
  Pilotage: { icon: 'pilotage', label: 'tab.pilotage' },
  MyFigures: { icon: 'figures', label: 'tab.myFigures' },
  DeparturesTab: { icon: 'departures', label: 'tab.departures' },
  Cash: { icon: 'cash', label: 'tab.cash' },
};

/**
 * The glass dock of the mockup: four tabs and, in the middle, the raised orange "+" (quick
 * actions: encaisser first). Badges use the orange text colour with white figures (5.6:1).
 */
export function Dock({ state, navigation, badges, onActions }: BottomTabBarProps & { badges: Partial<Record<TabName, number>>; onActions: () => void }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const routes = state.routes.filter((r) => r.name in TABS);
  const cell = (index: number) => {
    const route = routes[index];
    if (!route) return <View key={`empty-${index}`} style={styles.cell} />;
    const focused = state.routes[state.index]?.key === route.key;
    return (
      <DockCell
        key={route.key}
        name={route.name as TabName}
        focused={focused}
        badge={badges[route.name as TabName] ?? 0}
        onPress={() => {
          const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
        }}
      />
    );
  };
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: Math.max(insets.bottom, 12) + 8 }]}>
      <View testID="dock" style={[styles.capsule, { backgroundColor: th.dock, borderColor: th.dockBorder }, shadow(th, 'float')]}>
        {Platform.OS === 'ios' ? <BlurView intensity={50} tint={th.isDark ? 'dark' : 'light'} style={[StyleSheet.absoluteFill, { borderRadius: radius.pill, overflow: 'hidden' }]} /> : null}
        {cell(0)}
        {cell(1)}
        <View style={styles.plusSlot}>
          <Tap
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onActions();
            }}
            label={t('tab.actions')}
            testID="dock.actions.open"
            style={[styles.plus, { backgroundColor: th.brand, borderColor: th.bg }, { shadowColor: th.brand, shadowOffset: { width: 0, height: 10 }, shadowRadius: 24, shadowOpacity: 0.35, elevation: 10 }]}
          >
            <Icon name="plus" size={26} color="#FFFFFF" strokeWidth={2.4} />
          </Tap>
        </View>
        {cell(2)}
        {cell(3)}
      </View>
    </View>
  );
}

const DockCell = memo(function DockCell({ name, focused, badge, onPress }: { name: TabName; focused: boolean; badge: number; onPress: () => void }) {
  const th = useTheme();
  const meta = TABS[name];
  const label = t(meta.label);
  return (
    <Tap onPress={onPress} label={badge ? `${label}, ${t('tab.badge', { count: badge })}` : label} role="tab" selected={focused} testID={`dock.tab.${name}`} style={styles.cell}>
      <View style={{ alignItems: 'center', gap: 3 }}>
        <View>
          <Icon name={meta.icon} size={22} color={focused ? th.text : th.muted} strokeWidth={focused ? 1.9 : 1.8} />
          {badge > 0 ? (
            <View style={[styles.badge, { backgroundColor: th.brandText }]}>
              <Text style={{ color: th.onBrandText, fontFamily: fontFamily.semibold, fontSize: 10, lineHeight: 14 }}>{badge > 99 ? '99+' : badge}</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ fontFamily: focused ? fontFamily.semibold : fontFamily.medium, fontSize: 10, color: focused ? th.text : th.muted }} numberOfLines={1}>
          {label}
        </Text>
        <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: focused ? th.brand : 'transparent' }} />
      </View>
    </Tap>
  );
});

const styles = StyleSheet.create({
  wrap: { position: 'absolute', start: 20, end: 20 },
  capsule: { height: 68, borderRadius: radius.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 4 },
  cell: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  plusSlot: { flex: 1, alignItems: 'center' },
  plus: { width: 60, height: 60, borderRadius: 30, borderWidth: 4, alignItems: 'center', justifyContent: 'center', marginTop: -26 },
  badge: { position: 'absolute', top: -5, start: 13, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center' },
});
