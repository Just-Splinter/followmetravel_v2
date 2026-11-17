import { beforeEach, describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import type { PaymentResult } from '@/api/types';
import { backoff, createQueue, QUEUE_KEY, type QueuedPayment, type QueueDeps, type SendError } from '@/lib/queue';

/** U-PAY-01 / U-PAY-02 / E-08: the offline queue with a fake network, storage and clock. */

class Net extends Error {
  constructor() {
    super('network');
  }
}
class Refused extends Error {
  constructor(
    readonly kind: string,
    readonly code: string | null,
    readonly remaining?: number,
  ) {
    super(kind);
  }
}
const classify = (e: unknown): SendError =>
  e instanceof Net ? { transient: true, kind: 'network', code: null, message: 'network' } : e instanceof Refused ? { transient: false, kind: e.kind, code: e.code, message: e.kind, ...(e.remaining !== undefined ? { remaining: e.remaining } : {}) } : { transient: false, kind: 'unknown', code: null, message: String(e) };

const result: PaymentResult = { payment: { id: 'pay-9', amount: 9980, method: 'cash', date: '2026-11-17', by: 'Imane' }, finance: F.finance };

function memoryStorage() {
  const data = new Map<string, string>();
  return { data, getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k) };
}

let storage: ReturnType<typeof memoryStorage>;
let clock: number;
let online: boolean;
let sent: { key: string; fileId: string | null; body: QueuedPayment['body'] }[];
let uploads: number;
let serverRecorded: Set<string>;
let refuse: Refused | null;
let loseAnswer: boolean;
let forgotten: string[];

function deps(): QueueDeps {
  return {
    storage,
    now: () => clock,
    classify,
    upload: async () => {
      if (!online) throw new Net();
      uploads++;
      return `file-${uploads}`;
    },
    send: async (item, fileId) => {
      if (!online) throw new Net();
      sent.push({ key: item.id, fileId, body: item.body });
      if (refuse) throw refuse;
      // The server keeps one payment per idempotency key (unique constraint).
      serverRecorded.add(item.id);
      if (loseAnswer) throw new Net();
      return result;
    },
    forget: async (item) => void forgotten.push(item.id),
  };
}

const input = (id = 'c1f0a3d2-0000-4000-8000-000000000001') => ({
  id,
  userId: 'u-imane',
  reservationId: F.DOSSIER_ID,
  body: { amount: 9980, method: 'cash' as const, date: '2026-11-17', note: '', confirmOverpay: false },
  receipt: null,
  label: { client: 'Nadia Benali', title: 'Istanbul 8J/7N' },
});

beforeEach(() => {
  storage = memoryStorage();
  clock = 1_000_000;
  online = true;
  sent = [];
  uploads = 0;
  serverRecorded = new Set();
  refuse = null;
  loseAnswer = false;
  forgotten = [];
});

describe('U-PAY-01 · file hors ligne', () => {
  it('en ligne : envoyé tout de suite, rien ne reste', async () => {
    const q = createQueue(deps());
    const out = await q.submitPayment(input());
    expect(out.status).toBe('sent');
    expect(q.items()).toEqual([]);
    expect(JSON.parse(storage.data.get(QUEUE_KEY)!)).toEqual([]);
  });

  it('hors ligne : mis en file, persisté avant toute tentative, puis envoyé au retour du réseau', async () => {
    online = false;
    const q = createQueue(deps());
    const out = await q.submitPayment(input());
    expect(out.status).toBe('queued');
    expect(q.items()).toHaveLength(1);
    expect(JSON.parse(storage.data.get(QUEUE_KEY)!)[0]).toMatchObject({ id: input().id, attempts: 1, error: null });
    online = true;
    await q.flush(true);
    expect(q.items()).toEqual([]);
    expect(serverRecorded.size).toBe(1);
  });

  it('survit au redémarrage de l’app (nouvelle instance, même stockage)', async () => {
    online = false;
    await createQueue(deps()).submitPayment(input());
    const after = createQueue(deps());
    await after.load();
    expect(after.items().map((i) => i.id)).toEqual([input().id]);
    online = true;
    await after.flush(true);
    expect(after.items()).toEqual([]);
  });

  it('respecte le délai de reprise sauf envoi forcé', async () => {
    online = false;
    const q = createQueue(deps());
    await q.submitPayment(input());
    online = true;
    await q.flush();
    expect(sent).toHaveLength(0);
    clock += backoff(1);
    await q.flush();
    expect(sent).toHaveLength(1);
  });

  it('délai exponentiel plafonné à 15 min', () => {
    expect([1, 2, 3, 4].map(backoff)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(backoff(30)).toBe(15 * 60_000);
  });

  it('échec définitif (refus du serveur) en arrière-plan : gardé avec sa raison, plus réessayé seul', async () => {
    online = false;
    const q = createQueue(deps());
    await q.submitPayment(input());
    online = true;
    refuse = new Refused('conflict', 'overpay', 4000);
    await q.flush(true);
    expect(q.items()[0].error).toMatchObject({ kind: 'conflict', code: 'overpay', remaining: 4000 });
    const before = sent.length;
    await q.flush(true);
    expect(sent.length).toBe(before);
    // The person confirms the overpay: same key, confirmOverpay on.
    refuse = null;
    await q.retry(input().id, { confirmOverpay: true });
    expect(q.items()).toEqual([]);
    expect(sent.at(-1)).toMatchObject({ key: input().id, body: { confirmOverpay: true } });
  });

  it('refus immédiat (formulaire ouvert) : rien ne reste dans la file, l’erreur remonte', async () => {
    refuse = new Refused('validation', null);
    const q = createQueue(deps());
    await expect(q.submitPayment(input())).rejects.toMatchObject({ kind: 'validation', transient: false });
    expect(q.items()).toEqual([]);
  });

  it('suppression et purge à la déconnexion', async () => {
    online = false;
    const q = createQueue(deps());
    await q.submitPayment(input('a'));
    await q.submitPayment(input('b'));
    await q.discard('a');
    expect(q.items().map((i) => i.id)).toEqual(['b']);
    await q.clear();
    expect(q.items()).toEqual([]);
    expect(storage.data.has(QUEUE_KEY)).toBe(false);
    expect(forgotten).toEqual(['a', 'b']);
  });

  it('s’arrête à la première coupure réseau et garde l’ordre', async () => {
    online = false;
    const q = createQueue(deps());
    await q.submitPayment(input('a'));
    clock += 1;
    await q.submitPayment(input('b'));
    online = true;
    await q.flush(true);
    expect(sent.map((s) => s.key)).toEqual(['a', 'b']);
  });

  it('un stockage corrompu ne bloque pas l’app', async () => {
    storage.data.set(QUEUE_KEY, '{not json');
    const q = createQueue(deps());
    await q.load();
    expect(q.items()).toEqual([]);
  });
});

describe('U-PAY-02 · clé d’idempotence stable (E-08 : un seul paiement)', () => {
  it('rejoué trois fois sur un réseau instable, même clé, un seul paiement côté serveur', async () => {
    loseAnswer = true; // the server records, the answer is lost
    const q = createQueue(deps());
    const out = await q.submitPayment(input());
    expect(out.status).toBe('queued');
    await q.flush(true);
    await q.flush(true);
    loseAnswer = false;
    await q.flush(true);
    expect(sent).toHaveLength(4);
    expect(new Set(sent.map((s) => s.key))).toEqual(new Set([input().id]));
    expect(serverRecorded.size).toBe(1);
    expect(q.items()).toEqual([]);
  });

  it('la clé ne change pas après un redémarrage', async () => {
    online = false;
    await createQueue(deps()).submitPayment(input());
    const q = createQueue(deps());
    online = true;
    await q.flush(true);
    expect(sent[0].key).toBe(input().id);
  });

  it('la photo du reçu n’est envoyée qu’une fois, même si le paiement échoue ensuite', async () => {
    loseAnswer = true;
    const q = createQueue(deps());
    await q.submitPayment({ ...input(), receipt: { file: 'r.jpg', fileId: null } });
    loseAnswer = false;
    await q.flush(true);
    expect(uploads).toBe(1);
    expect(sent.map((s) => s.fileId)).toEqual(['file-1', 'file-1']);
  });
});
