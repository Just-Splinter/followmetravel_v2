import { Children, createElement, Fragment, isValidElement, type ReactNode } from 'react';

/** React Native closes the app when a string or number is rendered outside <Text>. */
function assertNoBareText(children: ReactNode, host: string) {
  Children.toArray(children).forEach((c) => {
    if ((typeof c === 'string' && c !== '') || typeof c === 'number') throw new Error(`Text strings must be rendered within a <Text> component (in ${host}): "${c}"`);
    if (isValidElement(c) && c.type === Fragment) assertNoBareText((c.props as { children?: ReactNode }).children, host);
  });
}
type P = { children?: ReactNode; [k: string]: unknown };
const host = (name: string) =>
  function Host({ children, ...props }: P) {
    assertNoBareText(children, name);
    return createElement(name, props, children);
  };

export const View = host('View');
export const KeyboardAvoidingView = host('KeyboardAvoidingView');
export const Pressable = ({ children, style, ...props }: P) => {
  assertNoBareText(children, 'Pressable');
  return createElement('Pressable', { ...props, style: typeof style === 'function' ? (style as (s: { pressed: boolean }) => unknown)({ pressed: false }) : style }, children);
};
export const ScrollView = ({ children, refreshControl, ...props }: P) => {
  assertNoBareText(children, 'ScrollView');
  return createElement('ScrollView', props, refreshControl as ReactNode, children);
};
export const Text = ({ children, ...props }: P) => createElement('Text', props, children);
export const TextInput = (props: P) => createElement('TextInput', props);
export const Image = (props: P) => createElement('Image', props);
export const RefreshControl = (props: P) => createElement('RefreshControl', props);
export const ActivityIndicator = (props: P) => createElement('ActivityIndicator', props);
export const StatusBar = () => null;
export const Modal = ({ visible, children }: { visible?: boolean; children?: ReactNode }) => (visible ? createElement('Modal', null, children) : null);

export const StyleSheet = {
  create: <T,>(s: T) => s,
  absoluteFill: {},
  absoluteFillObject: {},
  hairlineWidth: 0.5,
  flatten: (s: unknown): unknown => (Array.isArray(s) ? Object.assign({}, ...(s.flat(Infinity) as object[]).filter(Boolean)) : (s ?? {})),
};
export const Platform = { OS: 'ios', select: (o: { ios?: unknown; default?: unknown }) => o.ios ?? o.default };
export const I18nManager = {
  isRTL: false,
  allowRTL() {},
  forceRTL(v: boolean) {
    I18nManager.isRTL = v;
  },
};
export const linkingCalls: string[] = [];
export const Linking = { openURL: async (u: string) => void linkingCalls.push(u) };
export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
export const useColorScheme = () => 'light';
export const useWindowDimensions = () => ({ width: 390, height: 844 });
export const Keyboard = { dismiss() {} };
export const DevSettings = { reload() {} };
export const AccessibilityInfo = { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove() {} }) };

// Animated: values are plain numbers here; animations finish at once.
class AnimatedValue {
  constructor(public value: number) {}
  setValue(v: number) {
    this.value = v;
  }
  interpolate() {
    return this;
  }
}
const done = { start: (cb?: () => void) => cb?.(), stop() {} };
export const Animated = {
  Value: AnimatedValue,
  View: host('AnimatedView'),
  spring: () => done,
  timing: () => done,
  loop: () => done,
  sequence: () => done,
  parallel: () => done,
  event: () => () => undefined,
};
export const Easing = { bezier: () => (t: number) => t, inOut: (f: unknown) => f, ease: (t: number) => t, out: (f: unknown) => f };
export const PanResponder = { create: (handlers: Record<string, unknown>) => ({ panHandlers: { __handlers: handlers } }) };
export const Clipboard = { setString() {} };
export const Share = { share: async () => ({ action: 'sharedAction' }) };
