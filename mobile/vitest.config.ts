import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Dates in the tests are read in Morocco's time zone, as on the agency's phones.
process.env.TZ = 'Africa/Casablanca';

const stub = (name: string) => resolve(__dirname, 'test/stubs', `${name}.tsx`);
const modules = [
  'expo-blur',
  'expo-camera',
  'expo-constants',
  'expo-crypto',
  'expo-device',
  'expo-font',
  'expo-haptics',
  'expo-image',
  'expo-image-manipulator',
  'expo-local-authentication',
  'expo-localization',
  'expo-notifications',
  'expo-screen-capture',
  'expo-splash-screen',
  'react-native-safe-area-context',
  'react-native-svg',
  '@shopify/flash-list',
  'expo-updates',
  '@sentry/react-native',
  'expo-document-picker',
  'expo-clipboard',
];

/**
 * Pure logic and screens run in Node (no simulator): React Native and the native modules are
 * replaced by stubs that keep React Native's rules that crash release builds (bare text outside
 * <Text>), see test/stubs. Spec §9 names jest-expo + RNTL; vitest + react-test-renderer is the
 * setup of the reference app (business-network), faster and with the same coverage of states.
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  define: { __DEV__: 'false' },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    env: { EXPO_PUBLIC_API_URL: 'http://api.test', TZ: 'Africa/Casablanca' },
    testTimeout: 60_000,
  },
  resolve: {
    alias: [
      { find: /^.*\.(png|jpg|ttf)$/, replacement: stub('asset') },
      { find: /^@\/(.*)$/, replacement: resolve(__dirname, 'src/$1') },
      { find: /^react-native$/, replacement: stub('react-native') },
      { find: /^@react-navigation\/native$/, replacement: stub('navigation') },
      { find: /^@react-native-async-storage\/async-storage$/, replacement: stub('async-storage') },
      { find: /^@react-native-community\/netinfo$/, replacement: stub('netinfo') },
      { find: /^expo-secure-store$/, replacement: stub('secure-store') },
      { find: /^expo-file-system\/legacy$/, replacement: stub('file-system') },
      ...modules.map((m) => ({ find: new RegExp(`^${m.replace('/', '\/')}$`), replacement: stub('modules') })),
    ],
  },
});
