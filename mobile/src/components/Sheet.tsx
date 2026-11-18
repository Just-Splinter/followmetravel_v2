import { useSyncExternalStore, type ReactNode } from 'react';
import { Animated, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useEntrance } from '@/lib/motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font, gutter, radius, shadow, space, useTheme } from '@/theme';
import { t } from '@/lib/i18n';
import { keyboardBehavior, Tap } from './ui';

/**
 * A bottom sheet over the dimmed context (mockup Encaisser): grab handle, 32 pt top corners,
 * scrollable body, optional pinned footer.
 */
export function Sheet({ open, onClose, children, footer, testID, label }: { open: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode; testID: string; label: string }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={keyboardBehavior()} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: th.overlay }]}>
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.close')} testID={`${testID}.backdrop`} />
        </View>
        <SheetPanel accessibilityViewIsModal accessibilityLabel={label} testID={testID} style={[styles.panel, { backgroundColor: th.elevated, paddingBottom: insets.bottom + space.md }, shadow(th, 'float')]}>
          <View style={[styles.grab, { backgroundColor: th.faint }]} />
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space.md }} bounces={false}>
            {children}
          </ScrollView>
          {footer ? <View style={{ paddingHorizontal: gutter, paddingTop: space.sm }}>{footer}</View> : null}
        </SheetPanel>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The panel rises from below once, with the native driver. */
function SheetPanel({ children, style, ...props }: { children: ReactNode; style: unknown; accessibilityViewIsModal: boolean; accessibilityLabel: string; testID: string }) {
  const entrance = useEntrance(320, 280);
  return (
    <Animated.View {...props} style={[style as object, entrance]}>
      {children}
    </Animated.View>
  );
}

function ToastView({ children, style, testID }: { children: ReactNode; style: unknown; testID: string }) {
  const entrance = useEntrance(10, 200);
  return (
    <Animated.View accessibilityLiveRegion="polite" testID={testID} style={[style as object, entrance]}>
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------- toasts

/** « app.toast » for a success, « app.toast.error » for an error (E2E flows wait for the former). */
export const toastTestID = (tone: 'ok' | 'error') => (tone === 'error' ? 'app.toast.error' : 'app.toast');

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
        <ToastView key={i.id} testID={toastTestID(i.tone)} style={[styles.toast, { backgroundColor: th.banner }, shadow(th, 'md')]}>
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
        </ToastView>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: 10, maxHeight: '92%' },
  grab: { width: 40, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: 16 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 48 },
});
