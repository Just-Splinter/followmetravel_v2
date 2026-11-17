import type { Transport } from './client';

/**
 * Stands in for ./mock in bundles built without EXPO_PUBLIC_API_URL=mock (metro.config.js): the
 * client only requires ./mock in mock mode, so this never runs; it keeps the fixtures out.
 */
export const mockTransport: Transport = async () => {
  throw new Error('Mock API not bundled: build with EXPO_PUBLIC_API_URL=mock');
};
