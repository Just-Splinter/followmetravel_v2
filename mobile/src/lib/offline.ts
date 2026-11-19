import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import { ApiError, isTransient, NetworkError } from '@/api/client';
import { endpoints, keys } from '@/api/endpoints';
import { createQueue, type QueuedPayment, type SendError } from './queue';
import { queryClient } from './query';

/**
 * The app's offline queue: AsyncStorage for the list, the app's documents folder for receipt
 * photos (never the gallery, never the cache that the OS may empty). Sent again when the network
 * returns, when the app comes back to the foreground, and every 30 s while something waits.
 */
const receiptsDir = () => `${FileSystem.documentDirectory ?? ''}receipts/`;
/** Only the file name is stored: iOS moves the app folder on update. */
export const receiptPath = (name: string) => `${receiptsDir()}${name.split('/').pop()}`;

export const newClientRef = () => Crypto.randomUUID();

/** Copies a processed receipt photo where the queue can find it after a restart. */
export async function keepReceipt(uri: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(receiptsDir(), { intermediates: true }).catch(() => undefined);
  const name = `${Crypto.randomUUID()}.jpg`;
  await FileSystem.copyAsync({ from: uri, to: receiptPath(name) });
  return name;
}

export function classifyError(e: unknown): SendError {
  if (e instanceof NetworkError) return { transient: true, kind: 'network', code: null, message: e.message };
  if (e instanceof ApiError) {
    const remaining = typeof e.body.remaining === 'number' ? e.body.remaining : undefined;
    return { transient: isTransient(e), kind: e.kind, code: e.code, message: e.message, ...(remaining !== undefined ? { remaining } : {}) };
  }
  return { transient: false, kind: 'unknown', code: null, message: (e as Error)?.message ?? 'error' };
}

function receiptForm(item: QueuedPayment) {
  const form = new FormData();
  form.append('file', { uri: receiptPath(item.receipt!.file ?? ''), name: 'recu.jpg', type: 'image/jpeg' } as unknown as Blob);
  form.append('purpose', 'payment_receipt');
  form.append('reservationId', item.reservationId);
  return form;
}

export const queue = createQueue({
  storage: AsyncStorage,
  now: () => Date.now(),
  classify: classifyError,
  upload: async (item) => (await endpoints.uploadFile(receiptForm(item))).id,
  send: (item, receiptFileId) => endpoints.recordPayment(item.reservationId, { ...item.body, receiptFileId }, item.id),
  forget: async (item) => {
    // A receipt already on the server (file: null) leaves nothing on the phone.
    if (item.receipt?.file) await FileSystem.deleteAsync(receiptPath(item.receipt.file), { idempotent: true });
  },
  onSent: (item, result) => {
    queryClient.setQueryData(keys.dossier(item.reservationId), (old: unknown) => (old && typeof old === 'object' ? { ...(old as object), finance: result.finance } : old));
    void queryClient.invalidateQueries({ queryKey: keys.dossiersAll });
    void queryClient.invalidateQueries({ queryKey: ['today'] });
  },
});

let started = false;
let timer: ReturnType<typeof setInterval> | null = null;
/** Loads the queue and starts the triggers (once, after sign-in is known). */
export async function startQueue() {
  await queue.load();
  if (started) return;
  started = true;
  NetInfo.addEventListener((s) => {
    if (s.isConnected && s.isInternetReachable !== false) void queue.flush(true);
  });
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void queue.flush(true);
  });
  timer = setInterval(() => {
    if (queue.items().length) void queue.flush();
  }, 30_000);
  void queue.flush(true);
}

export function stopQueueTimer() {
  if (timer) clearInterval(timer);
  timer = null;
  started = false;
}

export function usePendingPayments(): QueuedPayment[] {
  return useSyncExternalStore(queue.subscribe, queue.items, queue.items);
}

/** Offline according to NetInfo (unknown counts as online: never a false alarm). */
export function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => NetInfo.addEventListener((s) => setOffline(s.isConnected === false || s.isInternetReachable === false)), []);
  return offline;
}
