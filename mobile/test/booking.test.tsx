import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import * as F4 from '@/api/fixtures4';
import { endpoints4, offerBody } from '@/api/endpoints4';
import { toastsNow } from '@/components/Sheet';
import { DossierScreen } from '@/features/dossiers/DossierScreen';
import { DossiersScreen } from '@/features/dossiers/DossiersScreen';
import { CollectSheet } from '@/features/payments/CollectSheet';
import { closeCollect, openCollect, useCollect } from '@/features/payments/collectStore';
import { TodayScreen } from '@/features/today/TodayScreen';
import { bookingActions, bookingBadge, countdownOf, formatDuration, offerDefaults, partyLine, proofPaymentMethod, roomsLine } from '@/lib/booking';
import { routeForTarget } from '@/lib/deeplink';
import { NNBSP } from '@/lib/format';
import { setLocale } from '@/lib/i18n';
import { queue } from '@/lib/offline';
import { sortTodo } from '@/lib/permissions';
import { calls, fail, flush, fullApi, has, mockApi, one, press, render, signInAs, text, type, unlabelled, withoutTestId, type Reply } from './harness';
import { nav } from './stubs/navigation';
import { linkingCalls } from './stubs/react-native';

const N = NNBSP;
const ID = F4.PRERESA_ID;
const DETAIL = `GET /v1/mobile/dossiers/${ID}`;

beforeEach(async () => {
  setLocale('fr');
  await queue.clear();
  closeCollect();
});
afterEach(() => setLocale('fr'));

/** The full API plus a pre-reservation at `step`, and the team routes answering. */
function api(detail = F4.preresaDetail('review'), extra: Record<string, Reply> = {}) {
  return {
    ...fullApi('admin'),
    [DETAIL]: detail,
    [`POST /v1/reservations/${ID}/offer`]: { offer: { version: 1 }, step: 'offer' },
    [`POST /v1/reservations/${ID}/decline`]: { status: 'cancelled', cancellation: { reason: 'declined' } },
    [`POST /v1/reservations/${ID}/payment-proofs/${F4.PROOF_ID}/reject`]: { step: 'payment', paymentDueAt: '2026-11-18T11:00:00.000Z' },
    [`POST /v1/reservations/${ID}/resend`]: { sent: true },
    'GET /v1/files/file-proof-1/url': { url: 'https://api.test/v1/files/file-proof-1/content?exp=1&t=x', expiresAt: '2026-11-17T11:10:00.000Z' },
    ...extra,
  } as Record<string, Reply>;
}

async function openDossier(role: 'admin' | 'agent' | 'accounting', detail = F4.preresaDetail('review'), extra: Record<string, Reply> = {}) {
  await signInAs(role);
  mockApi(api(detail, extra));
  return render(<DossierScreen />, { id: ID });
}

const posts = (suffix: string) => calls.filter((c) => c.method === 'POST' && c.path.endsWith(suffix));
const lastToast = () => toastsNow()[toastsNow().length - 1];

describe('règles des pré-réservations (lib/booking)', () => {
  it('badge : étape, rouge si l’étude est en retard, motif une fois annulée', () => {
    expect(bookingBadge(F4.summaryBooking('review'))).toEqual({ label: 'À étudier', tone: 'brandFill', key: 'review' });
    expect(bookingBadge(F4.summaryBooking('review', Date.now(), { reviewOverdue: true }))?.tone).toBe('red');
    expect(bookingBadge(F4.summaryBooking('payment_review'))?.label).toBe('Reçu à vérifier');
    expect(bookingBadge(F4.summaryBooking(null, Date.now(), { cancelReason: 'offer_expired' }))).toMatchObject({ label: 'Offre non acceptée à temps', tone: 'red' });
    expect(bookingBadge(undefined)).toBeNull();
  });

  it('compte à rebours et durées (FR / AR)', () => {
    const now = Date.parse('2026-11-17T11:00:00Z');
    expect(countdownOf('2026-11-17T13:05:00Z', now)).toEqual({ expired: false, minutes: 125, urgent: false });
    expect(countdownOf('2026-11-17T11:20:00Z', now)).toMatchObject({ urgent: true });
    expect(countdownOf('2026-11-17T10:00:00Z', now)).toMatchObject({ expired: true, minutes: 0 });
    expect(countdownOf(null, now)).toBeNull();
    expect([45, 125, 1600, 0].map(formatDuration)).toEqual(['45 min', '2 h 05', '1 j 2 h', "moins d'une minute"]);
    setLocale('ar');
    expect(formatDuration(125)).toBe('2 س 05');
  });

  it('délais de l’offre : ceux du dossier, sinon les réglages, sinon 2 h / 28 h', () => {
    expect(offerDefaults(F4.bookingDetail('review', Date.now(), { defaults: { acceptHours: 3, payHours: 24, reviewAlertHours: 1 } }))).toEqual({ acceptHours: 3, payHours: 24, reviewAlertHours: 1 });
    expect(offerDefaults(null, { offerAcceptHours: 4, paymentDelayHours: 48 })).toEqual({ acceptHours: 4, payHours: 48, reviewAlertHours: 2 });
    expect(offerDefaults(null)).toEqual({ acceptHours: 2, payHours: 28, reviewAlertHours: 2 });
  });

  it('actions par étape et par rôle (l’API vérifie aussi)', () => {
    const b = (s: Parameters<typeof F4.bookingDetail>[0]) => F4.bookingDetail(s);
    expect(bookingActions(b('review'), ['agent'])).toEqual(['offer', 'alternative', 'decline', 'resend']);
    expect(bookingActions(b('review'), ['accounting'])).toEqual([]);
    expect(bookingActions(b('offer'), ['admin'])).toEqual(['decline', 'resend']);
    expect(bookingActions(b('payment_review'), ['accounting'])).toEqual(['collect']);
    expect(bookingActions(F4.declinedDetail().booking!, ['admin'])).toEqual(['resend']);
  });

  it('reçu validé : à l’agence = espèces, sinon virement ; chambres et voyageurs lisibles', () => {
    expect(proofPaymentMethod('agency')).toBe('cash');
    expect(['transfer', 'deposit', 'wafacash', null].map((m) => proofPaymentMethod(m))).toEqual(['transfer', 'transfer', 'transfer', 'transfer']);
    expect(roomsLine([{ type: 'Double', qty: 1 }, { type: 'Single', qty: 1 }])).toBe('1 × Double, 1 × Single');
    expect(roomsLine([{ type: 'triple', gender: 'f', count: 2 }])).toBe('2 × Triple (femmes)');
    expect(partyLine({ adults: 2, children: [{ age: 4 }], infants: 1 })).toBe('2 adultes, 1 enfant (4 ans), 1 bébé');
    expect(partyLine({ men: 1, women: 2 })).toBe('1 homme, 2 femmes');
  });

  it('« Aujourd’hui » : la ligne passe en premier, cible la file, et la comptable la voit', () => {
    const other = { kind: 'new_reservations', count: 5, target: { screen: 'dossiers' } };
    expect(sortTodo([other, F4.todoPrereservations], ['admin']).map((i) => i.kind)).toEqual(['prereservations', 'new_reservations']);
    expect(sortTodo([F4.todoPrereservations], ['accounting'])).toHaveLength(1);
    expect(routeForTarget(F4.todoPrereservations.target, ['agent'])).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: { filter: 'prereservation' } } });
  });
});

describe('appels de l’API (endpoints4)', () => {
  it('offre, refus, reçu refusé, renvoi : chemins, corps, jeton et X-Fmt-Client', async () => {
    await signInAs('agent');
    mockApi(api());
    await endpoints4.sendOffer(ID, { acceptHours: 3, payHours: 28, note: '  Vue mer  ' });
    await endpoints4.sendOffer(ID, { total: 18000, acceptHours: 0, payHours: 9999 });
    await endpoints4.decline(ID, '  Hôtel complet ');
    await endpoints4.rejectProof(ID, F4.PROOF_ID, 'Illisible', 5);
    await endpoints4.resend(ID, 'offer_sent');
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', `/v1/reservations/${ID}/offer`, { acceptHours: 3, payHours: 28, note: 'Vue mer' }],
      ['POST', `/v1/reservations/${ID}/offer`, { total: 18000 }],
      ['POST', `/v1/reservations/${ID}/decline`, { reason: 'Hôtel complet' }],
      ['POST', `/v1/reservations/${ID}/payment-proofs/${F4.PROOF_ID}/reject`, { reason: 'Illisible', payHours: 5 }],
      ['POST', `/v1/reservations/${ID}/resend`, { trigger: 'offer_sent' }],
    ]);
    for (const c of calls) expect(c.headers).toMatchObject({ 'X-Fmt-Client': 'mobile', Authorization: 'Bearer tok-agent' });
    expect(offerBody({ note: ' ' })).toEqual({});
  });
});

describe('fiche : panneau « Pré-réservation »', () => {
  it('à étudier : demande du client, ancienneté, actions ; sans confirmation directe ; libellés et testID partout', async () => {
    const r = await openDossier('agent');
    expect(has(r, 'dossier.booking')).toBe(true);
    expect(has(r, 'dossier.booking.step.review')).toBe(true);
    expect(one(r, 'dossier.booking.age').props.children).toContain('Reçue il y a 1 h 00');
    const all = text(r);
    expect(all).toContain('Hôtel Bosphore · Confort — 1 × Double');
    expect(all).toContain('2 adultes, 1 enfant (4 ans)');
    expect(all).toContain(`Total demandé : 20${N}300${N}DH`);
    expect(all).toContain('Croisière sur le Bosphore × 2');
    expect(all).toContain('Note du client : Lit bébé si possible');
    for (const a of ['offer', 'alternative', 'decline']) expect(has(r, `dossier.booking.action.${a}`)).toBe(true);
    expect(has(r, 'dossier.booking.countdown')).toBe(false);
    expect(has(r, 'dossier.footer.confirm')).toBe(false);
    expect(unlabelled(r)).toEqual([]);
    expect(withoutTestId(r)).toBe(0);
  });

  it('étude en retard : alerte rouge annoncée', async () => {
    const r = await openDossier('admin', F4.preresaDetail('review', Date.now(), { reviewOverdue: true }));
    const age = one(r, 'dossier.booking.age');
    expect(age.props.accessibilityRole).toBe('alert');
    expect(age.props.children).toContain("Au-delà du délai d'alerte (2 h d'ouverture)");
    expect(has(r, 'dossier.booking.step.review')).toBe(true);
  });

  it('comptable : la demande, pas d’offre ni de refus', async () => {
    const r = await openDossier('accounting');
    expect(has(r, 'dossier.booking.request')).toBe(true);
    expect(has(r, 'dossier.booking.action.offer')).toBe(false);
    expect(has(r, 'dossier.booking.action.decline')).toBe(false);
  });

  it('« Envoyer l’offre » : délais pré-remplis, confirmation, envoi, toast, dossier relu', async () => {
    const r = await openDossier('agent');
    await press(r, 'dossier.booking.action.offer');
    expect(has(r, 'booking.offer.sheet')).toBe(true);
    expect(one(r, 'booking.offer.acceptHours.value').props.children).toBe('2');
    expect(one(r, 'booking.offer.payHours.value').props.children).toBe('28');
    await press(r, 'booking.offer.acceptHours.plus');
    await type(r, 'booking.offer.note', 'Vue mer confirmée');
    await press(r, 'booking.offer.submit');
    expect(posts('/offer')).toHaveLength(0);
    expect(has(r, 'booking.offer.confirm')).toBe(true);
    expect(text(r)).toContain("Envoyer l'offre à Sara Bennani ?");
    const reads = calls.filter((c) => c.method === 'GET' && c.path === `/v1/mobile/dossiers/${ID}`).length;
    await press(r, 'booking.offer.confirm.confirm');
    expect(posts('/offer').map((c) => c.body)).toEqual([{ acceptHours: 3, payHours: 28, note: 'Vue mer confirmée' }]);
    expect(lastToast()).toMatchObject({ message: 'Offre envoyée au client', tone: 'ok' });
    expect(has(r, 'booking.offer.sheet')).toBe(false);
    expect(calls.filter((c) => c.method === 'GET' && c.path === `/v1/mobile/dossiers/${ID}`).length).toBeGreaterThan(reads);
  });

  it('« Proposer une alternative » : un autre prix (même prix refusé), envoyé avec les délais', async () => {
    const r = await openDossier('admin');
    await press(r, 'dossier.booking.action.alternative');
    expect(one(r, 'booking.offer.total').props.value).toBe(`20${N}300`);
    await press(r, 'booking.offer.submit');
    expect(one(r, 'booking.offer.error').props.children).toContain('Même prix que la demande');
    await type(r, 'booking.offer.total', '18500');
    await press(r, 'booking.offer.submit');
    await press(r, 'booking.offer.confirm.confirm');
    expect(posts('/offer')[0].body).toEqual({ total: 18500, acceptHours: 2, payHours: 28 });
    expect(lastToast().message).toBe('Alternative envoyée au client');
  });

  it('erreur de l’API (409 invalid_step) : message clair, dossier relu, feuille gardée', async () => {
    const r = await openDossier('agent', F4.preresaDetail('review'), { [`POST /v1/reservations/${ID}/offer`]: fail(409, { type: 'invalid_step', code: 'invalid_step' }) });
    await press(r, 'dossier.booking.action.offer');
    await press(r, 'booking.offer.submit');
    await press(r, 'booking.offer.confirm.confirm');
    expect(lastToast()).toMatchObject({ tone: 'error', message: expect.stringContaining('changé d’étape') });
    expect(has(r, 'booking.offer.sheet')).toBe(true);
    expect(one(r, 'booking.offer.error').props.children).toContain('changé d’étape');
  });

  it('« Refuser » : motif obligatoire (motif proposé), confirmation, envoi', async () => {
    const r = await openDossier('agent');
    await press(r, 'dossier.booking.action.decline');
    await press(r, 'booking.decline.submit');
    expect(one(r, 'booking.decline.error').props.children).toBe('Écrivez un motif pour le client.');
    await press(r, 'booking.decline.preset.full');
    expect(one(r, 'booking.decline.reason').props.value).toBe('Hôtel complet à ces dates');
    await press(r, 'booking.decline.submit');
    expect(text(r)).toContain('Refuser la demande de Sara Bennani ?');
    await press(r, 'booking.decline.confirm.confirm');
    expect(posts('/decline').map((c) => c.body)).toEqual([{ reason: 'Hôtel complet à ces dates' }]);
    expect(lastToast().message).toBe('Pré-réservation refusée, client prévenu');
  });

  it('offre envoyée : compte à rebours, refus possible, « Renvoyer le message » confirmé', async () => {
    const r = await openDossier('agent', F4.preresaDetail('offer'));
    expect(has(r, 'dossier.booking.step.offer')).toBe(true);
    const cd = one(r, 'dossier.booking.countdown');
    expect(cd.props.accessibilityRole).toBe('timer');
    expect(cd.props.children).toContain('reste 1 h 30');
    expect(text(r)).toContain('Votre mot : Vue mer confirmée');
    expect(has(r, 'dossier.booking.action.decline')).toBe(true);
    expect(has(r, 'dossier.booking.action.offer')).toBe(false);
    await press(r, 'dossier.booking.resend');
    expect(text(r)).toContain('Renvoyer « Offre » au client ?');
    await press(r, 'dossier.booking.resendConfirm.confirm');
    expect(posts('/resend').map((c) => c.body)).toEqual([{ trigger: 'offer_sent' }]);
    expect(lastToast().message).toBe('Message renvoyé au client');
  });

  it('acompte attendu : échéance avec le montant, « Enregistrer le paiement »', async () => {
    const r = await openDossier('accounting', F4.preresaDetail('payment'));
    expect(one(r, 'dossier.booking.countdown').props.children).toContain(`Acompte de 6${N}090${N}DH attendu avant le`);
    await press(r, 'dossier.booking.action.collect');
    let state!: ReturnType<typeof useCollect>;
    function Probe() {
      state = useCollect();
      return null;
    }
    await render(<Probe />);
    expect(state).toEqual({ open: true, dossierId: ID, preset: null });
  });

  it('reçu à vérifier : voir (lien signé), valider = encaisser avec le reçu, refuser avec nouveau délai', async () => {
    const r = await openDossier('admin', F4.preresaDetail('payment_review'));
    expect(has(r, 'dossier.booking.paused')).toBe(true);
    expect(has(r, 'dossier.booking.countdown')).toBe(false);
    expect(text(r)).toContain(`6${N}090${N}DH · Virement`);
    linkingCalls.length = 0;
    await press(r, `dossier.booking.proof.${F4.PROOF_ID}.view`);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes(`/v1/files/file-proof-1/url?dossierId=${ID}`))).toBe(true);
    expect(linkingCalls).toEqual(['https://api.test/v1/files/file-proof-1/content?exp=1&t=x']);
    await press(r, `dossier.booking.proof.${F4.PROOF_ID}.validate`);
    let state!: ReturnType<typeof useCollect>;
    function Probe() {
      state = useCollect();
      return null;
    }
    await render(<Probe />);
    expect(state).toEqual({ open: true, dossierId: ID, preset: { amount: 6090, method: 'transfer', receiptFileId: 'file-proof-1' } });
    closeCollect();
    const again = await openDossier('admin', F4.preresaDetail('payment_review'));
    await press(again, `dossier.booking.proof.${F4.PROOF_ID}.reject`);
    expect(one(again, 'booking.reject.payHours.value').props.children).toBe('28');
    await press(again, 'booking.reject.preset.unreadable');
    await press(again, 'booking.reject.payHours.minus');
    await press(again, 'booking.reject.submit');
    await press(again, 'booking.reject.confirm.confirm');
    expect(posts('/reject').map((c) => c.body)).toEqual([{ reason: 'Reçu illisible', payHours: 27 }]);
    expect(lastToast().message).toBe('Reçu refusé, client prévenu');
  });

  it('« Valider le reçu » : la feuille Encaisser s’ouvre avec le montant, le virement et le reçu du client', async () => {
    await signInAs('accounting');
    mockApi({ ...api(F4.preresaDetail('payment_review')), [`POST /v1/reservations/${ID}/payments`]: { payment: { id: 'p9', amount: 6090, method: 'transfer', date: '2026-11-17', by: 'Comptable' }, finance: F.finance } });
    const r = await render(<CollectSheet />);
    await act(async () => openCollect(ID, { amount: 6090, method: 'transfer', receiptFileId: 'file-proof-1' }));
    await flush();
    expect(one(r, 'collect.amount.input').props.value).toBe(`6${N}090`);
    expect(has(r, 'collect.receipt.client')).toBe(true);
    expect(has(r, 'collect.receipt.capture')).toBe(false);
    await press(r, 'collect.submit.save');
    const post = posts('/payments');
    expect(post).toHaveLength(1);
    expect(post[0].body).toMatchObject({ amount: 6090, method: 'transfer', receiptFileId: 'file-proof-1' });
    expect(calls.some((c) => c.path === '/v1/storage/files')).toBe(false);
  });

  it('annulée : motif affiché, pas d’action d’étape', async () => {
    const r = await openDossier('admin', F4.declinedDetail());
    expect(has(r, 'dossier.booking.step.cancelled.declined')).toBe(true);
    expect(text(r)).toContain("Refusée par l'agence");
    expect(text(r)).toContain('Hôtel complet à ces dates');
    for (const a of ['offer', 'decline', 'collect']) expect(has(r, `dossier.booking.action.${a}`)).toBe(false);
  });

  it('ancien dossier : pas de panneau', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    expect(has(r, 'dossier.screen')).toBe(true);
    expect(has(r, 'dossier.booking')).toBe(false);
  });

  for (const step of ['review', 'offer', 'payment', 'payment_review', null] as const) {
    it(`arabe · ${step ?? 'annulée'} : textes arabes, libellés et testID`, async () => {
      setLocale('ar');
      const r = await openDossier('admin', step ? F4.preresaDetail(step) : F4.declinedDetail());
      expect(has(r, 'dossier.booking')).toBe(true);
      expect(text(r)).toMatch(/حجز مبدئي/);
      expect(unlabelled(r)).toEqual([]);
      expect(withoutTestId(r)).toBe(0);
    });
  }
});

describe('Aujourd’hui et liste des dossiers', () => {
  it('« Aujourd’hui » : ligne des pré-réservations (en retard en rouge) vers la file', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'GET /v1/mobile/today': { ...F.todayAgency, todo: [F4.todoPrereservations, ...F.todayAgency.todo] } });
    const r = await render(<TodayScreen />);
    const row = one(r, 'today.todo.prereservations');
    expect(text(r)).toContain('3 pré-réservations à traiter');
    expect(text(r)).toContain('2 à étudier · 1 en retard · 1 reçu à vérifier');
    expect(row.props.accessibilityLabel).toContain('1 en retard');
    await press(r, 'today.todo.prereservations');
    expect(JSON.stringify(nav.calls)).toContain('"filter":"prereservation"');
  });

  it('liste : filtre « Pré-réservations » (file de l’API), badge d’étape et attente sur la ligne', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'GET /v1/mobile/dossiers': { items: [F4.preresaSummary('review', Date.now(), { reviewOverdue: true })], nextCursor: null } });
    const r = await render(<DossiersScreen />);
    await press(r, 'dossiers.filter.prereservation');
    expect(calls.some((c) => c.path === '/v1/mobile/dossiers' && c.url.includes('filter=prereservation'))).toBe(true);
    expect(has(r, `dossiers.row.${ID}.step.review`)).toBe(true);
    expect(text(r)).toContain('Reçue il y a 1 h 00');
    expect(text(r)).toContain('Pré-réservations en cours');
    expect(unlabelled(r)).toEqual([]);
  });
});

/** The fixtures of this file against the API's own source (skipped without it, as contract.test.ts). */
const candidates = [process.env.FMT_API_SRC, resolve(__dirname, '../../api/src')].filter(Boolean) as string[];
const API = candidates.find((dir) => existsSync(join(dir, 'mobile', 'booking.core.ts')));
describe.skipIf(!API)('contrat du bloc booking avec l’API', () => {
  const src = () => readFileSync(join(API!, 'mobile', 'booking.core.ts'), 'utf8');
  it('résumé : mêmes champs que SummaryBooking ; fiche : chaque champ de la fixture est produit par bookingDetail', () => {
    const s = src();
    const body = s.slice(s.indexOf('export interface SummaryBooking {'), s.indexOf('\n}', s.indexOf('export interface SummaryBooking {')));
    const fields = [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]).sort();
    expect(Object.keys(F4.summaryBooking('review')).sort()).toEqual(fields);
    const detail = F4.bookingDetail('payment_review');
    for (const k of Object.keys(detail)) expect(s, k).toMatch(new RegExp(`\\b${k}\\b`));
    for (const k of Object.keys(detail.request)) expect(s, `request.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
    for (const k of Object.keys(detail.paymentProofs[0])) expect(s, `proof.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
    for (const k of Object.keys(F4.bookingDetail('offer').offer!)) expect(s, `offer.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
  });
});
