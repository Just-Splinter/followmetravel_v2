import { beforeEach, describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import * as F2 from '@/api/fixtures2';
import * as F3 from '@/api/fixtures3';
import { setLocale } from '@/lib/i18n';
import type { TripDetail } from '@/api/types';
import { OmraProgramScreen, PilgrimScreen } from '@/features/omra/OmraScreens';
import { TripScreen } from '@/features/trips/TripScreens';
import { CatalogueScreen, RoomingScreen } from '@/features/catalogue/CatalogueScreens';
import { CashScreen, TeamScreen } from '@/features/finance/FinanceScreens';
import { DossierScreen } from '@/features/dossiers/DossierScreen';
import { toastsNow } from '@/components/Sheet';
import { calls, fail, fullApi, has, idsWithPrefix, mockApi, press, render, signInAs, text, type } from './harness';
import { linkingCalls } from './stubs/react-native';

const posted = (path: string) => calls.filter((c) => c.path === path && c.method !== 'GET');
const TRIP = { packageId: 'pkg-omra-nov', from: '2026-11-15' };

beforeEach(() => setLocale('fr'));

describe('Omra (M9, E-14)', () => {
  it('visa refusé : enregistré, le gérant est alerté', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'PATCH /v1/mobile/dossiers/res-omra-1/travelers/t1/omra': { travelerId: 't1', name: 'Youssef El Omari', steps: { visa: { status: 'refused' } }, alert: true } });
    const r = await render(<PilgrimScreen />, { programId: F3.OMRA_ID, from: '2026-11-25', dossierId: 'res-omra-1', travelerId: 't1' });
    expect(text(r)).toContain('3 sur 6 faites');
    await press(r, 'pilgrim.step.visa.status.refused');
    expect(posted('/v1/mobile/dossiers/res-omra-1/travelers/t1/omra')[0].body).toMatchObject({ step: 'visa', status: 'refused' });
    expect(toastsNow().map((x) => x.message)).toContain('Visa refusé : le gérant est alerté et le dossier signalé');
  });
  it('fermer une formule, puis prix de dernière minute avec confirmation', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), [`PATCH /v1/mobile/omra/${F3.OMRA_ID}/formulas/f-mid`]: F3.omraProgram });
    const r = await render(<OmraProgramScreen />, { id: F3.OMRA_ID });
    await press(r, 'omra.formula.f-mid.toggle');
    await press(r, 'omra.closeFormula.confirm');
    expect(posted(`/v1/mobile/omra/${F3.OMRA_ID}/formulas/f-mid`)[0].body).toEqual({ closed: true });
    await press(r, 'omra.price.edit');
    await press(r, 'omra.price.formula.f-mid');
    await type(r, 'omra.price.input', '15200');
    await press(r, 'omra.price.apply');
    await press(r, 'omra.price.confirm.confirm');
    expect(posted(`/v1/mobile/omra/${F3.OMRA_ID}/formulas/f-mid`)[1].body).toEqual({ prices: { quad: 15200, triple: 17500, double: 20900, single: 0 }, confirm: true });
  });
});

describe('En voyage (M10, E-15)', () => {
  it('appel du matin : absents envoyés en « dossier:voyageur »', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/trips/pkg-omra-nov/2026-11-15/roll-calls': {} });
    const r = await render(<TripScreen />, TRIP);
    await press(r, 'trip.rollCall.start');
    await press(r, 'trip.rollCall.res-karim:0.toggle');
    expect(text(r)).toContain('Valider l’appel · 3 / 4');
    await press(r, 'trip.rollCall.validate');
    expect(posted('/v1/mobile/trips/pkg-omra-nov/2026-11-15/roll-calls')[0].body).toEqual({ absent: ['res-karim:0'] });
  });
  it('incident puis message groupé (aperçu, puis envoi)', async () => {
    await signInAs('admin');
    mockApi({
      ...fullApi('admin'),
      'POST /v1/mobile/trips/pkg-omra-nov/2026-11-15/incidents': F3.incidents[0],
      'POST /v1/mobile/trips/pkg-omra-nov/2026-11-15/broadcast': (c: { body: unknown }) => ({ dryRun: (c.body as { dryRun: boolean }).dryRun, recipients: 18, withoutConsent: 2, queued: 0 }),
    });
    const r = await render(<TripScreen />, TRIP);
    await press(r, 'trip.incident.new');
    await press(r, 'trip.incident.kind.baggage');
    await type(r, 'trip.incident.title', 'Bagage perdu');
    await press(r, 'trip.incident.save');
    expect(posted('/v1/mobile/trips/pkg-omra-nov/2026-11-15/incidents')[0].body).toEqual({ kind: 'baggage', title: 'Bagage perdu', detail: '' });
    await press(r, 'trip.broadcast.open');
    await press(r, 'trip.broadcast.preview');
    expect(text(r)).toContain('Envoyer à 18 clients ?');
    expect(text(r)).toContain('2 clients sans accord');
    await press(r, 'trip.broadcast.confirm.confirm');
    expect(posted('/v1/mobile/trips/pkg-omra-nov/2026-11-15/broadcast').map((c) => c.body)).toEqual([
      { templateName: 'suivi_dossier', dryRun: true },
      { templateName: 'suivi_dossier', dryRun: false },
    ]);
  });
});

describe('Groupe sur place : vols et hôtels du départ', () => {
  const tripApi = (trip: Partial<TripDetail>) => ({ ...fullApi('agent'), 'GET /v1/mobile/trips/pkg-omra-nov/2026-11-15': { ...F3.tripDetail, ...trip } });

  it('vols dans l’ordre, le prochain mis en avant ; hôtels par étape, séjour en cours marqué', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<TripScreen />, TRIP);
    expect(idsWithPrefix(r, 'trip.flight.').sort()).toEqual(['trip.flight.0', 'trip.flight.1', 'trip.flight.1.next']);
    const all = text(r);
    expect(all).toContain('AT 252 · CMN → JED');
    expect(all).toContain('15/11 · 02:35 → 10:45');
    expect(all).toContain('Prochain vol');
    expect(all).toContain('Makkah · Emaar Al Manar');
    expect(all).toContain('15/11 → 23/11 · ★★★★ · Ibrahim Al Khalil St, Makkah');
    expect(all).toContain('Madinah · Pullman Zamzam Madinah');
    expect(has(r, 'trip.stay.0.current')).toBe(true);
    expect(has(r, 'trip.stay.1.current')).toBe(false);
    // Sans téléphone ni adresse au catalogue : ni appel ni plan.
    expect(has(r, 'trip.stay.1.call')).toBe(false);
    expect(has(r, 'trip.stay.1.map')).toBe(false);
    linkingCalls.length = 0;
    await press(r, 'trip.stay.0.call');
    await press(r, 'trip.stay.0.map');
    expect(linkingCalls).toEqual(['tel:+966125555555', 'https://maps.apple.com/?q=Emaar%20Al%20Manar%2C%20Ibrahim%20Al%20Khalil%20St%2C%20Makkah']);
  });

  it('groupe rentré : plus de prochain vol', async () => {
    await signInAs('agent');
    mockApi(tripApi({ from: '2026-11-01', to: '2026-11-10', day: null, flights: [{ number: 'AT 252', route: null, date: '2026-11-01', dep: null, arr: null }], stays: [] }));
    const r = await render(<TripScreen />, TRIP);
    expect(has(r, 'trip.flight.0')).toBe(true);
    expect(has(r, 'trip.flight.0.next')).toBe(false);
  });

  it('rien de saisi : renvoi vers le dashboard (Packages › Départs), en français et en arabe', async () => {
    await signInAs('agent');
    mockApi(tripApi({ flights: [], stays: [], currentStay: null }));
    let r = await render(<TripScreen />, TRIP);
    expect(has(r, 'trip.flights.empty')).toBe(true);
    expect(has(r, 'trip.stays.empty')).toBe(true);
    expect(text(r)).toContain('Aucun vol saisi pour ce départ');
    expect(text(r)).toContain('À compléter dans le dashboard, Packages › Départs.');
    expect(text(r)).toContain('Aucun hôtel saisi pour ce départ');
    setLocale('ar');
    r = await render(<TripScreen />, TRIP);
    expect(text(r)).toContain('لم تُدخل أي رحلة جوية لهذا الانطلاق');
    expect(text(r)).toContain('الفنادق');
  });
});

describe('Catalogue et chambres (M13, M8, E-18)', () => {
  it('dépublier, puis changer le prix « dès » avec confirmation', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'PATCH /v1/mobile/catalogue/pkg-istanbul': {}, 'POST /v1/mobile/catalogue/pkg-istanbul/price': { id: 'pkg-istanbul', before: 6990, after: 6490 } });
    const r = await render(<CatalogueScreen />);
    await press(r, 'catalogue.item.pkg-istanbul.published.toggle');
    expect(posted('/v1/mobile/catalogue/pkg-istanbul')[0].body).toEqual({ status: 'draft' });
    await press(r, 'catalogue.item.pkg-istanbul.price');
    await type(r, 'catalogue.price.input', '6490');
    await press(r, 'catalogue.price.next');
    await press(r, 'catalogue.price.confirm.confirm');
    expect(posted('/v1/mobile/catalogue/pkg-istanbul/price')[0].body).toEqual({ newFromPrice: 6490, confirm: true });
  });
  it('attribuer une chambre au voyageur sans chambre', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'PUT /v1/mobile/departures/pkg-omra-nov/2026-11-25/rooming': { ...F3.rooming, unassigned: [] } });
    const r = await render(<RoomingScreen />, { packageId: 'pkg-omra-nov', from: '2026-11-25' });
    await press(r, `rooming.assign.${F.DOSSIER_ID}.t1`);
    await press(r, 'rooming.assignSheet.room.1');
    const body = posted('/v1/mobile/departures/pkg-omra-nov/2026-11-25/rooming')[0].body as { hotels: { rooms: { travelers: { name: string }[] }[] }[] };
    expect(body.hotels[0].rooms[1].travelers.map((x) => x.name)).toEqual(['Karim Bennis', 'Nadia Benali']);
    expect(has(r, 'rooming.unassigned')).toBe(false);
  });
});

describe('Caisse (M6 lot 4, E-09)', () => {
  it('dépense idempotente puis clôture avec écart', async () => {
    await signInAs('accounting');
    mockApi({ ...fullApi('accounting' as 'admin'), 'POST /v1/mobile/cash/expenses': {}, 'POST /v1/mobile/cash/close': F3.cashDay });
    const r = await render(<CashScreen />);
    await press(r, 'cash.expense.new');
    await type(r, 'cash.expense.label', 'Timbres fiscaux');
    await type(r, 'cash.expense.amount', '120');
    await press(r, 'cash.expense.save');
    const exp = posted('/v1/mobile/cash/expenses')[0];
    expect(exp.body).toMatchObject({ label: 'Timbres fiscaux', amount: 120, method: 'cash', receiptFileId: null });
    expect(exp.headers['X-Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    await press(r, 'cash.close');
    await type(r, 'cash.close.counted', '1950');
    expect(text(r)).toContain('Écart estimé : −30 DH');
    await press(r, 'cash.close.next');
    await press(r, 'cash.close.confirm.confirm');
    expect(posted('/v1/mobile/cash/close')[0].body).toMatchObject({ countedCash: 1950 });
  });
  it('journée close : 409 cash_closed expliqué', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/cash/expenses': fail(409, { type: 'cash_closed', code: 'cash_closed' }) });
    const r = await render(<CashScreen />);
    await press(r, 'cash.expense.new');
    await type(r, 'cash.expense.label', 'Taxi');
    await type(r, 'cash.expense.amount', '50');
    await press(r, 'cash.expense.save');
    expect(toastsNow().map((x) => x.message)).toContain('Caisse déjà clôturée pour ce jour.');
  });
  it('remboursement d’annulation (comptable)', async () => {
    await signInAs('accounting');
    mockApi({ ...fullApi('accounting' as 'admin'), 'POST /v1/mobile/cash/refunds/res-cancel': {} });
    const r = await render(<CashScreen />);
    await press(r, 'cash.refund.res-cancel.pay');
    await press(r, 'cash.refund.confirm.confirm');
    const call = posted('/v1/mobile/cash/refunds/res-cancel')[0];
    expect(call.body).toMatchObject({ method: 'transfer' });
    expect(call.headers['X-Idempotency-Key']).toBeTruthy();
  });
});

describe('Avoir sur un dossier', () => {
  it('le comptable utilise un avoir (clé d’idempotence) ; le conseiller ne voit pas l’action', async () => {
    await signInAs('accounting');
    mockApi({ ...fullApi('accounting' as 'admin'), 'POST /v1/mobile/credits/AV-2026-0002/apply': { credit: F3.credits[0] } });
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    await press(r, 'dossier.tab.payments');
    await press(r, 'dossier.credit.open');
    await type(r, 'dossier.credit.input', 'av-2026-0002');
    await press(r, 'dossier.credit.next');
    await press(r, 'dossier.credit.confirm.confirm');
    const call = posted('/v1/mobile/credits/AV-2026-0002/apply')[0];
    expect(call.body).toEqual({ reservationId: F.DOSSIER_ID });
    expect(call.headers['X-Idempotency-Key']).toBeTruthy();
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const a = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    await press(a, 'dossier.tab.payments');
    expect(has(a, 'dossier.credit.open')).toBe(false);
  });
  it('avoir d’un autre client : message clair', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'POST /v1/mobile/credits/AV-2026-0009/apply': fail(409, { type: 'credit_other_client', code: 'credit_other_client' }) });
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    await press(r, 'dossier.tab.payments');
    await press(r, 'dossier.credit.open');
    await type(r, 'dossier.credit.input', 'AV-2026-0009');
    await press(r, 'dossier.credit.next');
    await press(r, 'dossier.credit.confirm.confirm');
    expect(toastsNow().map((x) => x.message)).toContain('Cet avoir appartient à un autre client.');
  });
});

describe('Équipe', () => {
  it('réaffecter un client qui attend', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'GET /v1/chat-admin/overview': F2.chatOverview, 'POST /v1/mobile/team/reassign': {} });
    const r = await render(<TeamScreen />);
    await press(r, 'team.waiting.conv-hind.reassign');
    await press(r, 'team.reassignSheet.u-yassine');
    expect(posted('/v1/mobile/team/reassign')[0].body).toEqual({ kind: 'conversation', id: 'conv-hind', toUserId: 'u-yassine' });
  });
});
