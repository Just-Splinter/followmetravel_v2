import { useSyncExternalStore, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOutDown, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font, gutter, radius, shadow, space, useTheme } from '@/theme';
import { t } from '@/lib/i18n';
import { Tap } from './ui';

/**
 * A bottom sheet over the dimmed context (mockup Encaisser): grab handle, 32 pt top corners,
 * scrollable body, optional pinned footer.
 */
export function Sheet({ open, onClose, children, footer, testID, label }: { open: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode; testID: string; label: string }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View entering={FadeIn.duration(160)} style={[StyleSheet.absoluteFill, { backgroundColor: th.overlay }]}>
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.close')} testID={`${testID}.backdrop`} />
        </Animated.View>
        <Animated.View entering={SlideInDown.duration(300)} accessibilityViewIsModal accessibilityLabel={label} testID={testID} style={[styles.panel, { backgroundColor: th.elevated, paddingBottom: insets.bottom + space.md }, shadow(th, 'float')]}>
          <View style={[styles.grab, { backgroundColor: th.faint }]} />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space.md }} bounces={false}>
            {children}
          </ScrollView>
          {footer ? <View style={{ paddingHorizontal: gutter, paddingTop: space.sm }}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------------------------------------------------------- toasts

type ToastItem = { id: number; message: string; tone: 'ok' | 'error'; action?: { label: string; onPress: () => void } };
let items: ToastItem[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** A short confirmation after an action ("Encaissement enregistré"), with an optional undo. */
export function toast(message: string, opts: { tone?: 'ok' | 'error'; action?: ToastItem['action']; ms?: number } = {}) {
  const id = Date.now() + Math.random();
  items = [...items, { id, message, tone: opts.tone ?? 'ok', action: opts.action }];
  emit();
  setTimeout(() => {
    items = items.filter((i) => i.id !== id);
    emit();
  }, opts.ms ?? (opts.action ? 5000 : 2800));
}

export const toastsNow = () => items;

export function ToastHost() {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
  );
  if (!list.length) return null;
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', paddingBottom: insets.bottom + 100, paddingHorizontal: gutter, gap: space.sm }]}>
      {list.map((i) => (
        <Animated.View key={i.id} entering={FadeInDown.duration(200)} exiting={FadeOutDown.duration(160)} accessibilityLiveRegion="polite" testID="app.toast" style={[styles.toast, { backgroundColor: th.banner }, shadow(th, 'md')]}>
          <Text style={[font.captionMedium, { color: i.tone === 'error' ? (th.isDark ? th.red : '#FCA5A5') : th.onBanner, flex: 1 }]}>{i.message}</Text>
          {i.action ? (
            <Tap
              onPress={() => {
                i.action!.onPress();
                items = items.filter((x) => x.id !== i.id);
                emit();
              }}
              label={i.action.label}
              testID="app.toast.action"
            >
              <Text style={[font.captionMedium, { color: th.brand }]}>{i.action.label}</Text>
            </Tap>
          ) : null}
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: 10, maxHeight: '92%' },
  grab: { width: 40, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: 16 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 48 },
});
