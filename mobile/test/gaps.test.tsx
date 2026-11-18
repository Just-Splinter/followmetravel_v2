import { beforeEach, describe, expect, it } from 'vitest';
import * as F2 from '@/api/fixtures2';
import * as F3 from '@/api/fixtures3';
import { setLocale } from '@/lib/i18n';
import { barHeights, chartBars, variationTone } from '@/lib/kpis';
import { routeForNotification } from '@/lib/deeplink';
import { ApprovalsScreen } from '@/features/approvals/ApprovalsScreen';
import { PilotageTab } from '@/features/pilotage/PilotageScreens';
import { announcesRefusal, PilgrimScreen, statusWithFile, stepUploadForm } from '@/features/omra/OmraScreens';
import { TripScreen } from '@/features/trips/TripScreens';
import { calls, fullApi, has, mockApi, press, render, signInAs, text, unlabelled } from './harness';
import { linkingCalls } from './stubs/react-native';
import { toastsNow } from '@/components/Sheet';

/** The app aligned with the API's gap fixes (docs/mobile/API_CONTRACT.md › Alignement avec l'app). */
const posted = (path: string) => calls.filter((c) => c.path === path && c.method !== 'GET');
beforeEach(() => setLocale('fr'));

describe('1 · validations : le message du client au-dessus du brouillon', () => {
  it('affiché quand l’API le fournit, absent sinon', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<ApprovalsScreen />, {});
    expect(has(r, 'approvals.card.run-1.incoming')).toBe(true);
    expect(text(r)).toContain('Salam, combien coûte l’Omra de novembre en chambre double ?');
    expect(text(r)).toContain('Le client a écrit');
    expect(unlabelled(r)).toEqual([]);
    mockApi({ ...fullApi('agent'), 'GET /v1/mobile/approvals': { ...F2.approvalsReplies, items: F2.approvalsReplies.items.map((i) => ({ ...i, incoming: null })) } });
    const r2 = await render(<ApprovalsScreen />, {});
    expect(has(r2, 'approvals.card.run-1.incoming')).toBe(false);
  });
});

describe('4 · pilotage : séries, provenance, variation', () => {
  it('barres par jour, par mois au-delà de 62 jours', () => {
    const days = F2.kpisAdmin.series!;
    expect(chartBars(days, 'revenue')).toHaveLength(17);
    expect(chartBars(days, 'revenue')[0]).toEqual({ key: '2026-11-01', date: '2026-11-01', value: 23000, byMonth: false });
    const year = Array.from({ length: 90 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), revenue: 10, collected: 5, newDossiers: 1, reservations: 1 }));
    const months = chartBars(year, 'collected');
    expect(months.map((m) => [m.key, m.value, m.byMonth])).toEqual([['2026-01', 155, true], ['2026-02', 140, true], ['2026-03', 155, true]]);
    expect(chartBars(undefined, 'revenue')).toEqual([]);
  });
  it('hauteurs relatives et couleur de la variation', () => {
    expect(barHeights([{ key: 'a', date: 'a', value: 0, byMonth: false }, { key: 'b', date: 'b', value: 50, byMonth: false }, { key: 'c', date: 'c', value: 100, byMonth: false }])).toEqual([0, 0.5, 1]);
    expect(barHeights([{ key: 'a', date: 'a', value: 0, byMonth: false }])).toEqual([0]);
    expect([variationTone(12), variationTone(-5), variationTone(0), variationTone(null)]).toEqual(['green', 'red', 'muted', 'muted']);
  });
  it('gérant : graphique, provenance et variations ; changer d’indicateur', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<PilotageTab />);
    expect(has(r, 'pilotage.chart')).toBe(true);
    expect(has(r, 'pilotage.chart.bar.2026-11-17')).toBe(true);
    expect(has(r, 'pilotage.source.chat')).toBe(true);
    expect(text(r)).toContain('Chat du site');
    expect(text(r)).toContain('+18 % vs période précédente');
    expect(has(r, 'pilotage.variation.sales')).toBe(true);
    await press(r, 'pilotage.chart.metric.reservations');
    expect(text(r)).toMatch(/Total \d+/);
    expect(unlabelled(r)).toEqual([]);
  });
  it('conseiller : ses propres séries, variation négative, sans les modes d’encaissement de l’agence', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<PilotageTab />);
    expect(has(r, 'pilotage.chart')).toBe(true);
    expect(text(r)).toContain('−5 % vs période précédente');
    expect(has(r, 'pilotage.source.manual')).toBe(false);
    expect(has(r, 'pilotage.byMethod')).toBe(false);
  });
  it('sans séries (ancienne API) : pas de graphique, le reste s’affiche', async () => {
    await signInAs('admin');
    const { series: _s, sources: _so, variation: _v, previous: _p, ...old } = F2.kpisAdmin;
    mockApi({ ...fullApi('admin'), 'GET /v1/mobile/kpis': old });
    const r = await render(<PilotageTab />);
    expect(has(r, 'pilotage.collected')).toBe(true);
    expect(has(r, 'pilotage.chart')).toBe(false);
    expect(has(r, 'pilotage.sources')).toBe(false);
  });
});

describe('10 · appel du matin : les voyageurs du départ', () => {
  it('lus sur …/travelers, absents en « dossier:voyageur »', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/trips/pkg-omra-nov/2026-11-15/roll-calls': {} });
    const r = await render(<TripScreen />, { packageId: 'pkg-omra-nov', from: '2026-11-15' });
    expect(calls.some((c) => c.path === '/v1/mobile/trips/pkg-omra-nov/2026-11-15/travelers')).toBe(false);
    await press(r, 'trip.rollCall.start');
    expect(calls.some((c) => c.method === 'GET' && c.path === '/v1/mobile/trips/pkg-omra-nov/2026-11-15/travelers')).toBe(true);
    expect(has(r, 'trip.rollCall.res-omra-1:t2')).toBe(true);
    await press(r, 'trip.rollCall.res-omra-1:t2.toggle');
    await press(r, 'trip.rollCall.validate');
    expect(posted('/v1/mobile/trips/pkg-omra-nov/2026-11-15/roll-calls')[0].body).toEqual({ absent: ['res-omra-1:t2'] });
  });
});

describe('11 · liens « incident en voyage »', () => {
  it('nouveau lien : le groupe sur place ; ancien lien : « En voyage »', () => {
    expect(routeForNotification({ type: 'trip_incident', url: 'fmtagence://trips/pkg-1/2026-11-15' }, ['agent'])).toEqual({ name: 'Trip', params: { packageId: 'pkg-1', from: '2026-11-15' } });
    expect(routeForNotification({ type: 'trip_incident', url: 'fmtagence://departures/pkg-1' }, ['agent'])).toEqual({ name: 'Trips' });
  });
});

describe('13 · pièces des étapes Omra', () => {
  it('envoi au bucket privé avec purpose = étape ; statut enregistré avec la pièce', () => {
    const form = stepUploadForm('vaccine', 'file:///cache/v.jpg', 'res-omra-1');
    expect(form.get('purpose')).toBe('vaccine');
    expect(form.get('reservationId')).toBe('res-omra-1');
    expect(form.has('file')).toBe(true);
    expect([statusWithFile('vaccine', 'missing'), statusWithFile('photo', 'missing'), statusWithFile('visa', 'submitted')]).toEqual(['received', 'received', 'submitted']);
  });
  it('certificat reçu : « Voir la pièce » par lien signé ; photographier le certificat', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'GET /v1/files/f-vaccine-t2/url': { url: 'https://signed.example.invalid/v?x=1', expiresAt: '2026-11-18T10:10:00.000Z' } });
    const r = await render(<PilgrimScreen />, { programId: F3.OMRA_ID, from: '2026-11-25', dossierId: 'res-omra-1', travelerId: 't2' });
    expect(has(r, 'pilgrim.step.vaccine.file')).toBe(true);
    expect(has(r, 'pilgrim.step.vaccine.capture')).toBe(true);
    expect(has(r, 'pilgrim.step.briefing.capture')).toBe(false);
    linkingCalls.length = 0;
    await press(r, 'pilgrim.step.vaccine.file');
    expect(calls.some((c) => c.path === '/v1/files/f-vaccine-t2/url')).toBe(true);
    expect(linkingCalls).toContain('https://signed.example.invalid/v?x=1');
  });
  it('pas de pièce : seulement « Photographier le certificat »', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<PilgrimScreen />, { programId: F3.OMRA_ID, from: '2026-11-25', dossierId: 'res-omra-1', travelerId: 't1' });
    expect(has(r, 'pilgrim.step.vaccine.file')).toBe(false);
    expect(text(r)).toContain('Photographier le certificat');
  });
});

describe('E-14 sur l’émulateur : alerte de visa refusé', () => {
  it('annoncée pour le refus seulement, pas aux changements suivants du dossier signalé', () => {
    expect(announcesRefusal('visa', 'refused', true)).toBe(true);
    expect(announcesRefusal('visa', 'todo', true)).toBe(false);
    expect(announcesRefusal('photo', 'received', true)).toBe(false);
    expect(announcesRefusal('visa', 'refused', false)).toBe(false);
  });
  it('remettre le visa « à faire » sur un dossier signalé : simple enregistrement', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'PATCH /v1/mobile/dossiers/res-omra-1/travelers/t1/omra': { travelerId: 't1', name: 'Youssef El Omari', steps: { visa: { status: 'todo' } }, alert: true } });
    const r = await render(<PilgrimScreen />, { programId: F3.OMRA_ID, from: '2026-11-25', dossierId: 'res-omra-1', travelerId: 't1' });
    await press(r, 'pilgrim.step.visa.status.todo');
    const last = toastsNow().at(-1)!;
    expect(last.tone).toBe('ok');
    expect(last.message).not.toContain('Visa refusé');
  });
});
