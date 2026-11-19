import { memo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePressScale, usePulse } from '@/lib/motion';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useNavigation } from '@react-navigation/native';
import { font, fontFamily, gutter, radius, space, toneColors, touch, useTheme, type Tone } from '@/theme';
import { t, type MessageKey } from '@/lib/i18n';
import { initials as initialsOf } from '@/lib/format';
import { Icon, type IconName } from './Icon';

// ---------------------------------------------------------------- press

/**
 * The tactile primitive: a light spring on press (no motion when "reduce motion" is on), a
 * 44 pt minimum target through hitSlop, a label for VoiceOver / TalkBack and a testID.
 */
export function Tap({
  children,
  onPress,
  onPressIn,
  style,
  disabled,
  label,
  hint,
  testID,
  role = 'button',
  selected,
  haptic = false,
}: {
  children: ReactNode;
  onPress?: () => void;
  onPressIn?: () => void;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  label: string;
  hint?: string;
  testID: string;
  role?: 'button' | 'link' | 'tab' | 'radio' | 'switch' | 'checkbox';
  selected?: boolean;
  haptic?: boolean;
}) {
  const press = usePressScale();
  const { outer, inner } = splitStyle(style);
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled, selected: role === 'tab' || role === 'radio' ? !!selected : undefined, checked: role === 'switch' || role === 'checkbox' ? !!selected : undefined }}
      testID={testID}
      disabled={disabled}
      onPressIn={() => {
        press.pressIn();
        if (haptic) void Haptics.selectionAsync();
        onPressIn?.();
      }}
      onPressOut={press.pressOut}
      onPress={onPress}
      hitSlop={8}
      style={outer}
    >
      <Animated.View style={[inner, press.style, disabled && { opacity: 0.45 }]}>{children}</Animated.View>
    </Pressable>
  );
}

const OUTER = new Set(['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf', 'margin', 'marginHorizontal', 'marginVertical', 'marginTop', 'marginBottom', 'marginStart', 'marginEnd', 'position', 'top', 'bottom', 'start', 'end', 'width']);
function splitStyle(style: StyleProp<ViewStyle>) {
  const flat = (StyleSheet.flatten(style) ?? {}) as Record<string, unknown>;
  const outer: Record<string, unknown> = {};
  const inner: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(flat)) (OUTER.has(k) ? outer : inner)[k] = v;
  if (outer.flex !== undefined || outer.flexGrow !== undefined || outer.width !== undefined) inner.flexGrow = 1;
  return { outer: outer as ViewStyle, inner: inner as ViewStyle };
}

// ---------------------------------------------------------------- buttons

/** One ink action per screen; secondary actions are tonal; destructive text is red. */
export function Button({ title, onPress, variant = 'ink', loading, disabled, icon, testID, label }: { title: string; onPress: () => void; variant?: 'ink' | 'tonal' | 'danger' | 'ghost'; loading?: boolean; disabled?: boolean; icon?: IconName; testID: string; label?: string }) {
  const th = useTheme();
  const bg = variant === 'ink' ? th.ink : variant === 'ghost' ? 'transparent' : th.plate;
  const fg = variant === 'ink' ? th.onInk : variant === 'danger' ? th.red : th.text;
  return (
    <Tap onPress={onPress} disabled={disabled || loading} label={label ?? title} testID={testID} style={[styles.button, { backgroundColor: bg }]}>
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[font.bodyStrong, { color: fg }]} numberOfLines={1}>
        {title}
      </Text>
    </Tap>
  );
}

/** A round icon button (≥ 40 pt visible, 44 pt with its hit area). */
export function IconButton({ name, onPress, label, testID, tone = 'plate', size = 40 }: { name: IconName; onPress: () => void; label: string; testID: string; tone?: 'plate' | 'ink'; size?: number }) {
  const th = useTheme();
  return (
    <Tap onPress={onPress} label={label} testID={testID} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tone === 'ink' ? th.ink : th.plate, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={20} color={tone === 'ink' ? th.onInk : th.text} />
    </Tap>
  );
}

/** Small orange link ("Tout voir", "Planning", "Relancer"). */
export function LinkButton({ title, onPress, testID, tone = 'brand' }: { title: string; onPress: () => void; testID: string; tone?: 'brand' | 'danger' }) {
  const th = useTheme();
  return (
    <Tap onPress={onPress} label={title} testID={testID} role="link" style={{ minHeight: 32, justifyContent: 'center' }}>
      <Text style={[font.captionMedium, { fontFamily: fontFamily.semibold, color: tone === 'danger' ? th.red : th.brandText }]}>{title}</Text>
    </Tap>
  );
}

// ---------------------------------------------------------------- page structure

import LOGO from '../../assets/logo.png';

/** Tab masthead: logo + date kicker + profile, then the serif title and its count. */
export function Masthead({ title, count, kicker, right, subtitle, logo = false, testID }: { title: string; count?: number | string | null; kicker?: string; right?: ReactNode; subtitle?: string; logo?: boolean; testID: string }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View testID={testID} style={{ paddingTop: insets.top + 6, paddingHorizontal: gutter, paddingBottom: 14 }}>
      <View style={styles.kicker}>
        {logo && <Image source={LOGO} style={{ height: 30, width: 41 }} contentFit="contain" accessibilityLabel="Follow Me Travel" />}
        <Text style={[font.label, { color: th.muted, flex: 1 }]} numberOfLines={1}>
          {kicker ?? ''}
        </Text>
        {right}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <Text style={[font.hero, { color: th.text, flexShrink: 1 }]} numberOfLines={1} adjustsFontSizeToFit accessibilityRole="header">
          {title}
        </Text>
        {count !== undefined && count !== null && count !== '' ? <Text style={[font.count, { color: th.brandText, marginStart: 4 }]}>{String(count)}</Text> : null}
      </View>
      {subtitle ? <Text style={[font.body, { fontSize: 14, lineHeight: 20, color: th.muted, marginTop: 4 }]}>{subtitle}</Text> : null}
    </View>
  );
}

/** Pushed screens: back button, eyebrow, serif title, content, a pinned bottom action. */
/**
 * Keyboard avoidance. Android builds are edge-to-edge (android/gradle.properties
 * edgeToEdgeEnabled): `adjustResize` no longer shrinks the window, so screens pad themselves on
 * both platforms, otherwise the keyboard hides the field being typed and the footer's buttons.
 */
export function keyboardBehavior(os: string = Platform.OS): 'padding' | undefined {
  return os === 'ios' || os === 'android' ? 'padding' : undefined;
}

export function Page({ eyebrow, title, titleExtra, children, footer, right, scroll = true, testID, refresh, back = true, bottomSpace = 0 }: { eyebrow?: string; title?: string; titleExtra?: ReactNode; children: ReactNode; footer?: ReactNode; right?: ReactNode; scroll?: boolean; testID: string; refresh?: ReactNode; back?: boolean; bottomSpace?: number }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const nav = useNavigation();
  const head = (
    <>
      {!!(eyebrow || title) && (
        <View style={{ paddingHorizontal: gutter, paddingBottom: space.lg }}>
          {eyebrow ? <Text style={[font.label, { color: th.muted, marginBottom: 6 }]}>{eyebrow}</Text> : null}
          {title ? (
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <Text style={[font.display, { color: th.text, flexShrink: 1 }]} accessibilityRole="header">
                {title}
              </Text>
              {titleExtra}
            </View>
          ) : null}
        </View>
      )}
    </>
  );
  return (
    <KeyboardAvoidingView testID={testID} behavior={keyboardBehavior()} style={{ flex: 1, backgroundColor: th.bg }}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        {back ? <IconButton name="back" label={t('common.back')} testID={`${testID.split('.')[0]}.header.back`} onPress={() => nav.goBack()} /> : <View style={{ height: 40 }} />}
        {right ? <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>{right}</View> : null}
      </View>
      {scroll ? (
        <ScrollView keyboardShouldPersistTaps="handled" refreshControl={refresh as never} contentContainerStyle={{ paddingBottom: (footer ? 120 + insets.bottom : insets.bottom + space.xxl) + bottomSpace }}>
          {head}
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>
          {head}
          {children}
        </View>
      )}
      {footer ? <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 12, backgroundColor: th.bg }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

/** A label above a plate, with an optional link at the end. */
export function SectionLabel({ label, action, testID }: { label: string; action?: { title: string; onPress: () => void; testID: string }; testID?: string }) {
  const th = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginHorizontal: gutter + 4, marginBottom: 6, minHeight: 24 }}>
      <Text style={[font.label, { color: th.muted, flexShrink: 1 }]} accessibilityRole="header">
        {label}
      </Text>
      {action ? <LinkButton title={action.title} onPress={action.onPress} testID={action.testID} /> : null}
    </View>
  );
}

/** One tonal plate of rows (mockup "Group"). */
export function Group({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const th = useTheme();
  return (
    <View testID={testID} style={[{ marginHorizontal: gutter, marginBottom: 22, backgroundColor: th.plate, borderRadius: radius.md, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** A row in a plate: leading element, title + caption, trailing element; orange-soft when new. */
export const Row = memo(function Row({
  title,
  caption,
  captionTone,
  leading,
  trailing,
  onPress,
  onPressIn,
  highlight,
  last,
  testID,
  label,
  titleNode,
}: {
  title: string;
  caption?: string | null;
  captionTone?: 'muted' | 'amber' | 'red' | 'green';
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  onPressIn?: () => void;
  highlight?: boolean;
  last?: boolean;
  testID: string;
  label?: string;
  titleNode?: ReactNode;
}) {
  const th = useTheme();
  const capColor = captionTone === 'amber' ? th.amber : captionTone === 'red' ? th.red : captionTone === 'green' ? th.green : th.muted;
  const body = (
    <View style={[styles.row, { backgroundColor: highlight ? th.brandSoft : 'transparent' }, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: th.hairline }]}>
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        {titleNode ?? (
          <Text style={[font.bodyMedium, { color: th.text }]} numberOfLines={2}>
            {title}
          </Text>
        )}
        {caption ? (
          <Text style={[font.caption, { color: capColor }]} numberOfLines={2}>
            {caption}
          </Text>
        ) : null}
      </View>
      {trailing !== undefined ? trailing : onPress ? <Icon name="chevron" size={16} color={th.faint} strokeWidth={2} /> : null}
    </View>
  );
  if (!onPress) return <View testID={testID}>{body}</View>;
  return (
    <Tap onPress={onPress} onPressIn={onPressIn} label={label ?? [title, caption].filter(Boolean).join(', ')} testID={testID}>
      {body}
    </Tap>
  );
});

/** Small status label, always with words (colour is never the only signal). */
export function Pill({ label, tone = 'neutral', testID }: { label: string; tone?: Tone; testID?: string }) {
  const th = useTheme();
  const { bg, fg } = toneColors(th, tone);
  return (
    <View testID={testID} style={{ height: 22, paddingHorizontal: 9, borderRadius: radius.pill, backgroundColor: bg, justifyContent: 'center', alignSelf: 'flex-start' }}>
      <Text style={[font.label, { fontSize: 10, lineHeight: 13, letterSpacing: font.label.letterSpacing ? 0.4 : 0, color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** The orange "new / unread" dot. */
export function Dot({ label, size = 8 }: { label?: string; size?: number }) {
  const th = useTheme();
  return <View accessible={!!label} accessibilityLabel={label} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: th.brand }} />;
}

/** A segmented choice (two to four options). */
export function Segmented<K extends string>({ options, value, onChange, testID, label, compact = false, tone = 'plate' }: { options: { key: K; label: string }[]; value: K | null; onChange: (k: K) => void; testID: string; label: string; compact?: boolean; tone?: 'plate' | 'inset' }) {
  const th = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', backgroundColor: tone === 'plate' ? th.plate : th.inset, borderRadius: radius.pill, padding: 3, gap: 2 }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Tap key={o.key} onPress={() => onChange(o.key)} label={o.label} role="radio" selected={on} testID={`${testID}.${o.key}`} style={compact ? undefined : { flex: 1 }}>
            <View style={[{ height: compact ? 30 : 34, paddingHorizontal: compact ? 10 : 6, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' }, on && { backgroundColor: compact ? th.ink : th.elevated }]}>
              <Text style={[font.captionMedium, { fontSize: compact ? 12 : 13, color: on ? (compact ? th.onInk : th.text) : th.muted }]} numberOfLines={1}>
                {o.label}
              </Text>
            </View>
          </Tap>
        );
      })}
    </View>
  );
}

/** A filter chip. */
export function Chip({ label, active, onPress, testID }: { label: string; active?: boolean; onPress: () => void; testID: string }) {
  const th = useTheme();
  return (
    <Tap onPress={onPress} label={label} testID={testID} role="checkbox" selected={active} style={{ height: 36, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: active ? th.ink : th.plate }}>
      <Text style={[font.captionMedium, { color: active ? th.onInk : th.text }]}>{label}</Text>
    </Tap>
  );
}

/** A switch drawn like the mockup (ink when on), 44 pt target. */
export function Toggle({ value, onChange, label, testID, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; testID: string; disabled?: boolean }) {
  const th = useTheme();
  return (
    <Tap onPress={() => onChange(!value)} label={label} role="switch" selected={value} testID={testID} disabled={disabled} style={{ minWidth: touch, minHeight: touch, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 42, height: 26, borderRadius: 13, backgroundColor: value ? th.ink : th.faint, padding: 3, alignItems: value ? 'flex-end' : 'flex-start' }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: value ? th.onInk : '#FFFFFF' }} />
      </View>
    </Tap>
  );
}

export function Avatar({ name, size = 40, tone = 'inset' }: { name: string; size?: number; tone?: 'inset' | 'ink' }) {
  const th = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: tone === 'ink' ? th.ink : th.inset }}>
      <Text style={[font.captionMedium, { fontFamily: fontFamily.semibold, fontSize: size * 0.33, color: tone === 'ink' ? th.onInk : th.text }]}>{initialsOf(name)}</Text>
    </View>
  );
}

/** A round icon disc used as row leading element. */
export function IconDisc({ name, color, size = 36, bg }: { name: IconName; color: string; size?: number; bg?: string }) {
  const th = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg ?? th.inset, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={18} color={color} />
    </View>
  );
}

export function ProgressBar({ value, color, track, testID }: { value: number; color?: string; track?: string; testID?: string }) {
  const th = useTheme();
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <View testID={testID} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }} style={{ height: 6, borderRadius: 3, backgroundColor: track ?? th.inset, overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: color ?? th.brand }} />
    </View>
  );
}

/** Amount figure: serif, tabular. */
export function Figure({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  const th = useTheme();
  return <Text style={[font.figure, { fontSize: 15, lineHeight: 20, color: th.text, textAlign: 'right' }, style]}>{children}</Text>;
}

/** Text input on a plate. */
export function Field({ label, testID, style, ...props }: TextInputProps & { label: string; testID: string }) {
  const th = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[font.label, { color: th.muted }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        testID={testID}
        placeholderTextColor={th.muted}
        {...props}
        style={[font.body, { fontSize: 16, height: 52, borderRadius: radius.sm, borderWidth: 1, borderColor: th.border, backgroundColor: th.bg, color: th.text, paddingHorizontal: 16, textAlign: 'auto' }, style]}
      />
    </View>
  );
}

/** A − n + counter (rooms, travellers), 44 pt buttons with labels. */
export function Stepper({ label, caption, value, onChange, min = 0, max = 20, testID }: { label: string; caption?: string | null; value: number; onChange: (v: number) => void; min?: number; max?: number; testID: string }) {
  const th = useTheme();
  const btn = (d: -1 | 1) => (
    <Tap
      label={t(d < 0 ? 'quote.removeOne' : 'quote.addOne', { label })}
      testID={`${testID}.${d < 0 ? 'minus' : 'plus'}`}
      disabled={d < 0 ? value <= min : value >= max}
      onPress={() => onChange(Math.min(max, Math.max(min, value + d)))}
      style={{ width: touch, height: touch, borderRadius: touch / 2, backgroundColor: th.inset, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={[font.bodyStrong, { fontSize: 18, color: th.text }]}>{d < 0 ? '−' : '+'}</Text>
    </Tap>
  );
  return (
    <View testID={testID} style={[styles.row, { minHeight: 60 }]}>
      <View style={{ flex: 1 }}>
        <Text style={[font.bodyMedium, { color: th.text }]}>{label}</Text>
        {caption ? <Text style={[font.caption, { color: th.muted }]}>{caption}</Text> : null}
      </View>
      {btn(-1)}
      <Text testID={`${testID}.value`} style={[font.figure, { minWidth: 28, textAlign: 'center', color: th.text }]}>
        {String(value)}
      </Text>
      {btn(1)}
    </View>
  );
}

/** One choice among a few, as wrapping chips (reasons, departures). */
export function ChoiceChips<K extends string>({ options, value, onChange, testID, label }: { options: { key: K; label: string; disabled?: boolean }[]; value: K | null; onChange: (k: K) => void; testID: string; label: string }) {
  const th = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Tap key={o.key} label={o.label} role="radio" selected={on} disabled={o.disabled} testID={`${testID}.${o.key}`} onPress={() => onChange(o.key)} style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: 'center', backgroundColor: on ? th.ink : th.plate }}>
            <Text style={[font.captionMedium, { color: on ? th.onInk : th.text }]}>{o.label}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

/** A multi-line text input on a plate. */
export function TextArea({ label, testID, ...props }: TextInputProps & { label: string; testID: string }) {
  const th = useTheme();
  return (
    <TextInput
      accessibilityLabel={label}
      testID={testID}
      placeholder={label}
      placeholderTextColor={th.muted}
      multiline
      {...props}
      style={[font.body, { minHeight: 88, borderRadius: radius.sm, backgroundColor: th.plate, color: th.text, padding: 14, textAlignVertical: 'top', textAlign: 'auto' }, props.style]}
    />
  );
}

/** A small label above a block of a form. */
export function FormLabel({ children }: { children: string }) {
  const th = useTheme();
  return <Text style={[font.label, { color: th.muted, marginBottom: 6, marginTop: 14 }]}>{children}</Text>;
}

/** A line « label … value » of a money summary. */
export function SumLine({ label, value, strong, tone, testID }: { label: string; value: string; strong?: boolean; tone?: 'green' | 'red' | 'amber'; testID?: string }) {
  const th = useTheme();
  const color = tone ? th[tone] : th.text;
  return (
    <View testID={testID} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 12 }}>
      <Text style={[strong ? font.bodyStrong : font.body, { color: strong ? th.text : th.textSoft, flex: 1 }]}>{label}</Text>
      <Text style={[font.figure, { fontSize: strong ? 18 : 15, color }]}>{value}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- states (spec M16)

/** Empty: a dashed ring, one serif line, one caption. Never confused with an error. */
export function EmptyState({ title, body, testID = 'state.empty', action }: { title: string; body?: string; testID?: string; action?: ReactNode }) {
  const th = useTheme();
  return (
    <View testID={testID} style={{ marginHorizontal: gutter, marginBottom: 14, padding: space.lg, borderRadius: 20, backgroundColor: th.plate, alignItems: 'center', gap: 6 }}>
      <View style={{ width: 48, height: 48, borderRadius: 24, borderWidth: 1.5, borderStyle: 'dashed', borderColor: th.faint, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }}>
        <Icon name="check" size={20} color={th.muted} />
      </View>
      <Text style={[font.subtitle, { color: th.text, textAlign: 'center' }]}>{title}</Text>
      {body ? <Text style={[font.caption, { color: th.muted, textAlign: 'center' }]}>{body}</Text> : null}
      {action}
    </View>
  );
}

/** Error: red card, what happened, "Réessayer". */
export function ErrorState({ title, error, onRetry, testID = 'state.error' }: { title?: string; error?: unknown; onRetry?: () => void; testID?: string }) {
  const th = useTheme();
  return (
    <View testID={testID} accessibilityRole="alert" style={{ marginHorizontal: gutter, marginBottom: 14, padding: space.lg, borderRadius: 20, backgroundColor: th.redSoft }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <Icon name="alert" size={22} color={th.red} />
        <View style={{ flex: 1 }}>
          <Text style={[font.bodyMedium, { color: th.text }]}>{title ?? t('state.errorTitle')}</Text>
          <Text style={[font.caption, { color: th.muted }]}>{errorMessage(error) ?? t('state.errorBody')}</Text>
        </View>
      </View>
      {onRetry ? (
        <View style={{ marginTop: 12 }}>
          <Button title={t('common.retry')} onPress={onRetry} testID={`${testID}.retry`} />
        </View>
      ) : null}
    </View>
  );
}

/** A short, translated reason for an error (never a raw server message for network faults). */
export function errorMessage(error: unknown): string | null {
  if (!error) return null;
  const e = error as { name?: string; kind?: string; code?: string | null };
  if (e.name === 'NetworkError') return t('error.network');
  // Precise reasons of the API (409 type / code) that deserve their own sentence.
  const code = e.code ?? null;
  if (code && ['cash_closed', 'formula_closed', 'departure_closed', 'departure_full', 'receipt_required', 'request_pending', 'wa_window_closed', 'stale', 'confirm_required', 'rooming_invalid', 'passport_expiry', 'price_unverified', 'credit_other_client', 'credit_used', 'credit_expired', 'nothing_due', 'already_confirmed', 'not_confirmable', 'file_not_private', 'invalid_step', 'offer_changed', 'offer_expired', 'payment_expired', 'trigger_not_applicable', 'room_unavailable'].includes(code)) return t(`error.code.${code}` as MessageKey);
  switch (e.kind) {
    case 'forbidden':
      return t('error.forbidden');
    case 'not_found':
      return t('error.notFound');
    case 'server':
      return t('error.server');
    case 'rate_limited':
      return t('error.rateLimited');
    case 'conflict':
      return t('error.conflict');
    case 'validation':
      return t('error.validation');
    default:
      return null;
  }
}

/** Loading in the shape of the content (row skeletons), never a white screen. */
export function SkeletonRows({ count = 3, avatar = true, testID = 'state.loading' }: { count?: number; avatar?: boolean; testID?: string }) {
  const th = useTheme();
  const pulse = usePulse();
  return (
    <Animated.View testID={testID} accessibilityLabel="…" style={[{ marginHorizontal: gutter, marginBottom: 14, padding: space.lg, borderRadius: 20, borderWidth: 1, borderColor: th.hairline, gap: 14 }, pulse]}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          {avatar ? <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: th.plate }} /> : null}
          <View style={{ flex: 1, gap: 6 }}>
            <View style={{ height: 14, borderRadius: 7, width: `${70 - i * 8}%`, backgroundColor: th.plate }} />
            <View style={{ height: 11, borderRadius: 6, width: `${45 - i * 5}%`, backgroundColor: th.plate }} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

/** A block skeleton (KPI card). */
export function SkeletonBlock({ height, dark }: { height: number; dark?: boolean }) {
  const th = useTheme();
  return <View style={{ height, marginHorizontal: gutter, marginBottom: 22, borderRadius: radius.lg, backgroundColor: dark ? th.hero : th.plate, opacity: 0.6 }} />;
}

/** "Mis à jour à HH:MM" when the data on screen may be outdated. */
export function StaleLine({ time, testID = 'state.stale' }: { time: string; testID?: string }) {
  const th = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginHorizontal: gutter + 4, marginBottom: 10 }}>
      <Icon name="clock" size={14} color={th.muted} />
      <Text style={[font.small, { color: th.muted }]}>{t('common.updatedAt', { time })}</Text>
    </View>
  );
}

/**
 * In-screen confirmation (spec §6: never a system dialog for destructive or committing actions):
 * a summary of the impact and two buttons.
 */
export function ConfirmCard({ title, body, confirm, onConfirm, onCancel, testID, danger, loading }: { title: string; body?: string; confirm: string; onConfirm: () => void; onCancel: () => void; testID: string; danger?: boolean; loading?: boolean }) {
  const th = useTheme();
  return (
    <View testID={testID} accessibilityRole="alert" style={{ marginHorizontal: gutter, marginBottom: 14, padding: space.lg, borderRadius: 20, backgroundColor: danger ? th.redSoft : th.amberSoft, gap: 10 }}>
      <Text style={[font.bodyStrong, { color: th.text }]}>{title}</Text>
      {body ? <Text style={[font.caption, { color: th.textSoft }]}>{body}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button title={t('common.cancel')} variant="tonal" onPress={onCancel} testID={`${testID}.cancel`} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title={confirm} onPress={onConfirm} loading={loading} testID={`${testID}.confirm`} />
        </View>
      </View>
    </View>
  );
}

/** The profile button of the tab mastheads, with the alert dot. */
export function MeButton({ name, alerts, onPress }: { name: string; alerts: number; onPress: () => void }) {
  const th = useTheme();
  return (
    <Tap onPress={onPress} label={alerts ? t('today.profileAlerts', { count: alerts }) : t('today.profile')} testID="today.header.profile" style={{ width: 36, height: 36 }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: th.plate, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={[font.captionMedium, { fontFamily: fontFamily.semibold, color: th.text }]}>{initialsOf(name)}</Text>
      </View>
      {alerts > 0 ? <View style={{ position: 'absolute', top: -1, end: -1, width: 11, height: 11, borderRadius: 6, backgroundColor: th.brand, borderWidth: 2, borderColor: th.bg }} /> : null}
    </Tap>
  );
}

/** A password field with show / hide. */
export function PasswordField({ label, testID, ...props }: TextInputProps & { label: string; testID: string }) {
  const th = useTheme();
  const [visible, setVisible] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height: 52, borderRadius: radius.sm, borderWidth: 1, borderColor: th.border, backgroundColor: th.bg, flexDirection: 'row', alignItems: 'center', paddingStart: 16, paddingEnd: 4 }}>
        <TextInput accessibilityLabel={label} testID={testID} placeholderTextColor={th.muted} autoCapitalize="none" autoCorrect={false} {...props} secureTextEntry={!visible} style={[font.body, { flex: 1, fontSize: 16, color: th.text, textAlign: 'auto' }]} />
        <Tap onPress={() => setVisible((v) => !v)} label={visible ? t('login.hidePassword') : t('login.showPassword')} testID={`${testID}.toggle`} style={{ width: touch, height: touch, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={visible ? 'eyeOff' : 'eye'} size={20} color={th.muted} />
        </Tap>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 52, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.xl },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36, marginBottom: 10 },
  footer: { position: 'absolute', start: 0, end: 0, bottom: 0, paddingHorizontal: gutter, paddingTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 56 },
});
