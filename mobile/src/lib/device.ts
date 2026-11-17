import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { APP_VERSION } from '@/api/client';
import type { DeviceInfo } from '@/api/types';

const DEVICE_KEY = 'fmt.device-id';
let cached: string | null = null;

/** A stable id per installation (sessions and push tokens are attached to it). */
export async function deviceId(): Promise<string> {
  if (cached) return cached;
  const saved = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
  cached = saved || Crypto.randomUUID();
  if (!saved) await SecureStore.setItemAsync(DEVICE_KEY, cached).catch(() => undefined);
  return cached;
}

export async function deviceInfo(): Promise<DeviceInfo> {
  return {
    id: await deviceId(),
    name: Device.deviceName || Device.modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android'),
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    model: Device.modelId || Device.modelName || 'unknown',
    appVersion: APP_VERSION,
  };
}
