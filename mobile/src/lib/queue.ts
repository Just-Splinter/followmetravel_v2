import type { PaymentInput, PaymentResult } from '@/api/types';

/**
 * The offline action queue (spec M6, U-PAY-01/02). A payment is written to the queue BEFORE the
 * first attempt, with a `clientRef` (uuid v4) drawn once: it is the `X-Idempotency-Key` of every
 * attempt, so a payment whose answer was lost, retried three times on a shaky network, or replayed
 * after the app was killed, is recorded once by the API. The queue survives restarts (persisted
 * storage), retries with exponential backoff, and keeps what the server refused with its reason
 * until the person fixes or discards it. This module is pure: storage, transport and clock are
 * injected (see offline.ts for the app's instance, test/queue.test.ts for the rules).
 */

export interface QueuedPayment {
  /** = clientRef = X-Idempotency-Key. Never changes. */
  id: string;
  kind: 'payment';
  userId: string;
  reservationId: string;
  body: Omit<PaymentInput, 'receiptFileId'>;
  /**
   * A receipt photo kept on the phone (file name), uploaded before the payment; or a file already
   * on the server (`file: null`, the client's receipt of a pre-reservation).
   */
  receipt: { file: string | null; fileId: string | null } | null;
  /** What the person sees in the pending list. */
  label: { client: string; title: string };
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  /** Set when the server refused it (4xx): no automatic retry. */
  error: { kind: string; code: string | null; message: string; remaining?: number } | null;
}

export type QueueItem = QueuedPayment;

export interface QueueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** An error from the transport, classified: transient errors are retried, others are kept. */
export interface SendError {
  transient: boolean;
  kind: string;
  code: string | null;
  message: string;
  remaining?: number;
}

export interface QueueDeps {
  storage: QueueStorage;
  /** Uploads a kept receipt; returns the API file id. */
  upload(item: QueuedPayment): Promise<string>;
  /** Sends the payment with the idempotency key. */
  send(item: QueuedPayment, receiptFileId: string | null): Promise<PaymentResult>;
  /** Classifies any thrown error. */
  classify(e: unknown): SendError;
  now(): number;
  /** Called when an item leaves the queue (sent, discarded) with its kept receipt, to delete it. */
  forget?(item: QueuedPayment): Promise<void>;
  onSent?(item: QueuedPayment, result: PaymentResult): void;
  key?: string;
}

export const QUEUE_KEY = 'fmt.queue.v1';
const BASE_DELAY = 5_000;
const MAX_DELAY = 15 * 60_000;

/** Delay before the next automatic attempt: 5 s, 10 s, 20 s… capped at 15 min. */
export const backoff = (attempts: number) => Math.min(MAX_DELAY, BASE_DELAY * 2 ** Math.max(0, attempts - 1));

export type SubmitOutcome = { status: 'sent'; result: PaymentResult } | { status: 'queued'; item: QueuedPayment };

export function createQueue(deps: QueueDeps) {
  const key = deps.key ?? QUEUE_KEY;
  let items: QueuedPayment[] = [];
  let loaded = false;
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());

  async function persist() {
    await deps.storage.setItem(key, JSON.stringify(items)).catch(() => undefined);
  }

  async function load() {
    const raw = await deps.storage.getItem(key).catch(() => null);
    try {
      const parsed = raw ? (JSON.parse(raw) as QueuedPayment[]) : [];
      items = Array.isArray(parsed) ? parsed.filter((i) => i && i.kind === 'payment' && typeof i.id === 'string') : [];
    } catch {
      items = [];
    }
    loaded = true;
    emit();
  }

  function replace(id: string, patch: Partial<QueuedPayment>) {
    items = items.map((i) => (i.id === id ? { ...i, ...patch } : i));
  }

  /** One attempt for one item. Returns the result, or the classified error. */
  async function attempt(id: string): Promise<{ ok: true; result: PaymentResult } | { ok: false; error: SendError }> {
    const item = items.find((i) => i.id === id);
    if (!item) return { ok: false, error: { transient: false, kind: 'unknown', code: 'gone', message: 'gone' } };
    try {
      let fileId = item.receipt?.fileId ?? null;
      if (item.receipt && !fileId) {
        fileId = await deps.upload(item);
        // Kept at once: a later attempt never uploads the same photo twice.
        replace(id, { receipt: { ...item.receipt, fileId } });
        await persist();
      }
      const result = await deps.send(items.find((i) => i.id === id) ?? item, fileId);
      items = items.filter((i) => i.id !== id);
      await persist();
      await deps.forget?.(item).catch(() => undefined);
      deps.onSent?.(item, result);
      emit();
      return { ok: true, result };
    } catch (e) {
      const error = deps.classify(e);
      const current = items.find((i) => i.id === id) ?? item;
      const attempts = current.attempts + 1;
      if (error.transient) replace(id, { attempts, nextAttemptAt: deps.now() + backoff(attempts), error: null });
      else replace(id, { attempts, error: { kind: error.kind, code: error.code, message: error.message, ...(error.remaining !== undefined ? { remaining: error.remaining } : {}) } });
      await persist();
      emit();
      return { ok: false, error };
    }
  }

  /**
   * Records a payment: queued first, then sent. Sent → removed and returned. Transient failure
   * (no network, timeout, 5xx, 429) → stays queued, sent later. Refused (overpay, validation…) →
   * removed from the queue and thrown, so the form can ask for a confirmation or a fix and submit
   * again (a new clientRef: it is a new decision).
   */
  async function submitPayment(input: Omit<QueuedPayment, 'kind' | 'createdAt' | 'attempts' | 'nextAttemptAt' | 'error'>): Promise<SubmitOutcome> {
    if (!loaded) await load();
    const item: QueuedPayment = { ...input, kind: 'payment', createdAt: deps.now(), attempts: 0, nextAttemptAt: deps.now(), error: null };
    items = [...items, item];
    await persist();
    emit();
    const out = await attempt(item.id);
    if (out.ok) return { status: 'sent', result: out.result };
    if (out.error.transient) return { status: 'queued', item: items.find((i) => i.id === item.id) ?? item };
    items = items.filter((i) => i.id !== item.id);
    await persist();
    emit();
    throw out.error;
  }

  /**
   * Sends what waits, oldest first. `force` ignores the backoff (network back, pull to refresh,
   * "Renvoyer"). Stops at the first transient failure: the next ones would wait as long.
   */
  function flush(force = false): Promise<void> {
    if (running) return running;
    running = (async () => {
      if (!loaded) await load();
      for (const item of [...items].sort((a, b) => a.createdAt - b.createdAt)) {
        if (item.error) continue;
        if (!force && item.nextAttemptAt > deps.now()) continue;
        const out = await attempt(item.id);
        if (!out.ok && out.error.transient) break;
      }
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Sends again an item the server refused (after a fix on the web, or with confirmOverpay). */
  async function retry(id: string, patch: Partial<QueuedPayment['body']> = {}) {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    replace(id, { error: null, nextAttemptAt: deps.now(), body: { ...item.body, ...patch } });
    await persist();
    emit();
    await flush(true);
  }

  async function discard(id: string) {
    const item = items.find((i) => i.id === id);
    items = items.filter((i) => i.id !== id);
    await persist();
    if (item) await deps.forget?.(item).catch(() => undefined);
    emit();
  }

  /** At sign-out or remote revocation: nothing leaves later under someone else's name. */
  async function clear() {
    const all = items;
    items = [];
    await deps.storage.removeItem(key).catch(() => undefined);
    for (const item of all) await deps.forget?.(item).catch(() => undefined);
    emit();
  }

  return {
    load,
    submitPayment,
    flush,
    retry,
    discard,
    clear,
    items: () => items,
    forReservation: (reservationId: string) => items.filter((i) => i.reservationId === reservationId),
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export type Queue = ReturnType<typeof createQueue>;
