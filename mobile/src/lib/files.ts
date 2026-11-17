import { Linking, Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { API_URL, baseHeaders, NetworkError } from '@/api/client';
import { endpoints3 } from '@/api/endpoints3';

/**
 * Files of the agency. Sensitive files (passports, receipts, vaccines…) live in a private bucket:
 * the app asks for a 10-minute signed link (audited by the API) each time, opens it, and never
 * stores it. Generated exports (rooming list, accounting) are downloaded with the session's
 * bearer into the cache, handed to the share sheet, then deleted.
 */
export async function openPrivateFile(fileId: string, dossierId?: string) {
  const { url } = await endpoints3.fileUrl(fileId, dossierId);
  await Linking.openURL(url);
}

/** The file name of an export (pure, tested). */
export function exportFileName(kind: 'rooming' | 'comptabilite', key: string, format: string) {
  return `${kind}-${key.replace(/[^A-Za-z0-9_-]+/g, '-')}.${format}`;
}

export async function downloadAndShare(path: string, fileName: string) {
  const target = `${FileSystem.cacheDirectory ?? ''}${fileName}`;
  try {
    const res = await FileSystem.downloadAsync(`${API_URL}${path}`, target, { headers: baseHeaders(true) });
    if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
    await Share.share({ url: res.uri, title: fileName });
  } catch (e) {
    if (e instanceof Error && /network|timed out/i.test(e.message)) throw new NetworkError(e.message);
    throw e;
  } finally {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => undefined);
  }
}
