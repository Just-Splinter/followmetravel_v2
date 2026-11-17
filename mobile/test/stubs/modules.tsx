import { randomUUID as nodeUUID } from 'node:crypto';
import { createElement, forwardRef, type ReactNode } from 'react';

// expo-*, gesture handler, safe area, svg, reanimated, flash-list: everything the app imports.
type P = { children?: ReactNode; [k: string]: unknown };
const tag =
  (name: string) =>
  ({ children, ...p }: P) =>
    createElement(name, p, children);

// react-native-svg
export const Circle = tag('Circle');
export const Path = tag('Path');
export const Rect = tag('Rect');
// expo-blur, expo-image, expo-camera
export const BlurView = tag('BlurView');
export const Image = tag('ExpoImage');
export const CameraView = forwardRef((p: P, _r) => createElement('CameraView', p));
export const useCameraPermissions = () => [{ granted: true }, async () => ({ granted: true })];
// gesture handler, safe area
export const GestureHandlerRootView = tag('GestureHandlerRootView');
export const SafeAreaProvider = tag('SafeAreaProvider');
export const useSafeAreaInsets = () => ({ top: 47, bottom: 34, left: 0, right: 0 });

// flash-list: renders like a plain list (header, items or empty, footer)
type ListProps = { data?: unknown[]; renderItem: (i: { item: unknown; index: number }) => ReactNode; keyExtractor?: (i: unknown, n: number) => string; ListHeaderComponent?: ReactNode; ListEmptyComponent?: ReactNode; ListFooterComponent?: ReactNode; testID?: string };
export const FlashList = ({ data = [], renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent, ListFooterComponent, testID }: ListProps) =>
  createElement('FlashList', { testID }, ListHeaderComponent, data.length ? data.map((item, index) => createElement('Item', { key: keyExtractor?.(item, index) ?? index }, renderItem({ item, index }))) : ListEmptyComponent, ListFooterComponent);

// The default export: Svg, Animated and Constants go through it.
const Default = forwardRef(({ children, ...p }: P, _r) => createElement('Default', p, children)) as unknown as Record<string, unknown>;
Default.View = tag('AnimatedView');
Default.Text = tag('AnimatedText');
Default.expoConfig = { version: '1.0.0', extra: { apiUrl: 'http://api.test', eas: { projectId: 'p' } } };
export default Default;

// reanimated
const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain });
export const FadeIn = chain;
export const FadeInUp = chain;
export const FadeInDown = chain;
export const FadeOutDown = chain;
export const SlideInDown = chain;
export const Easing = { bezier: () => 0 };
export const useSharedValue = <T,>(v: T) => ({ value: v });
export const useAnimatedStyle = () => ({});
export const useReducedMotion = () => false;
export const withSpring = <T,>(v: T) => v;
export const withTiming = <T,>(v: T) => v;
export const withRepeat = <T,>(v: T) => v;

// haptics
export const selectionAsync = async () => undefined;
export const impactAsync = async () => undefined;
export const notificationAsync = async () => undefined;
export const ImpactFeedbackStyle = { Light: 'l', Medium: 'm', Heavy: 'h' };
export const NotificationFeedbackType = { Success: 's', Error: 'e', Warning: 'w' };

// notifications
export const setNotificationHandler = () => undefined;
export const getPermissionsAsync = async () => ({ granted: true });
export const requestPermissionsAsync = async () => ({ granted: true });
export const setNotificationChannelAsync = async () => undefined;
export const getExpoPushTokenAsync = async () => ({ data: 'ExponentPushToken[test]' });
export const setBadgeCountAsync = async () => undefined;
export const addNotificationResponseReceivedListener = () => ({ remove() {} });
export const addNotificationReceivedListener = () => ({ remove() {} });
export const getLastNotificationResponseAsync = async () => null;
export const AndroidImportance = { HIGH: 4 };

// local authentication
export const auth = { result: true, hardware: true };
export const hasHardwareAsync = async () => auth.hardware;
export const isEnrolledAsync = async () => auth.hardware;
export const supportedAuthenticationTypesAsync = async () => [2];
export const authenticateAsync = async () => ({ success: auth.result });
export const AuthenticationType = { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 };

// screen capture
export const captureKeys: string[] = [];
export const usePreventScreenCapture = (key?: string) => void captureKeys.push(key ?? 'default');

// splash, fonts, localization, device, crypto, image manipulator
export const preventAutoHideAsync = async () => undefined;
export const hideAsync = async () => undefined;
export const useFonts = () => [true];
export const getLocales = () => [{ languageCode: 'fr' }];
export const isDevice = false;
export const deviceName = 'iPhone de test';
export const modelName = 'iPhone 15';
export const modelId = 'iPhone15,2';
export const randomUUID = () => nodeUUID();
export const manipulateAsync = async (uri: string) => ({ uri: `${uri}#edited`, width: 1600, height: 1200 });
export const SaveFormat = { JPEG: 'jpeg' };

// expo-updates
export const updates = { reloads: 0 };
export const isEnabled = false;
export const channel = 'test';
export const updateId = null;
export const reloadAsync = async () => void (updates.reloads += 1);

// Sentry
export const sentry = { events: [] as unknown[], inits: [] as unknown[] };
export const init = (o: unknown) => void sentry.inits.push(o);
export const captureException = (e: unknown) => void sentry.events.push(e);
export const setUser = () => undefined;

// document picker, clipboard
export const picker = { result: { canceled: false, assets: [{ uri: 'file:///cache/billet.pdf', name: 'billet.pdf', mimeType: 'application/pdf' }] } as unknown };
export const getDocumentAsync = async () => picker.result;
export const clipboard = { text: '' };
export const setStringAsync = async (v: string) => void (clipboard.text = v);
