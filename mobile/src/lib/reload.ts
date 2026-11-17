import { DevSettings } from 'react-native';
import * as Updates from 'expo-updates';

/**
 * Restarts the JavaScript of the app, so that a change of reading direction (French ↔ Arabic)
 * applies at once instead of at the next launch. Release builds: expo-updates reloads the current
 * bundle (EAS Update channels preview / production). Development: React Native's reload. Returns
 * false when neither is available: the profile then says the change applies at the next launch.
 */
export async function reloadApp(): Promise<boolean> {
  try {
    if (Updates.isEnabled) {
      await Updates.reloadAsync();
      return true;
    }
  } catch {
    // fall through
  }
  if (__DEV__ && typeof DevSettings?.reload === 'function') {
    DevSettings.reload();
    return true;
  }
  return false;
}
