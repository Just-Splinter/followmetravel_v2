import { afterEach, describe, expect, it } from 'vitest';
import type { ComponentType } from 'react';
import * as F3 from '@/api/fixtures3';
import { setLocale, type Locale } from '@/lib/i18n';
import { OmraProgramScreen, PilgrimScreen, PilgrimsScreen } from '@/features/omra/OmraScreens';
import { ActiveTripsScreen, TripReturnScreen, TripScreen } from '@/features/trips/TripScreens';
import { CatalogueScreen, RoomingScreen, ShareTripScreen } from '@/features/catalogue/CatalogueScreens';
import { CashScreen, ProfitabilityScreen, TeamScreen } from '@/features/finance/FinanceScreens';
import { downApi, emptyApi, fullApi, has, mockApi, pendingApi, render, signInAs, text, unlabelled, withoutTestId, type Reply } from './harness';

/** Every lot 3–4 screen in its states, for the roles that open it, in French and Arabic. */
type Role = 'admin' | 'agent' | 'accounting';
type Case = { name: string; Screen: ComponentType; params?: Record<string, unknown>; roles: Role[]; loading: string; empty?: string; error: string; data: string };

const TRIP = { packageId: 'pkg-omra-nov', from: '2026-11-15' };
const CASES: Case[] = [
  { name: 'Programme Omra', Screen: OmraProgramScreen, params: { id: F3.OMRA_ID }, roles: ['admin', 'agent'], loading: 'omra.loading', error: 'omra.error', data: 'omra.formulas' },
  { name: 'Groupe Omra', Screen: PilgrimsScreen, params: { programId: F3.OMRA_ID, from: '2026-11-25' }, roles: ['admin', 'agent'], loading: 'pilgrims.loading', empty: 'pilgrims.empty', error: 'pilgrims.error', data: 'pilgrims.summary' },
  { name: 'Pèlerin', Screen: PilgrimScreen, params: { programId: F3.OMRA_ID, from: '2026-11-25', dossierId: 'res-omra-1', travelerId: 't1' }, roles: ['admin', 'agent'], loading: 'pilgrim.loading', error: 'pilgrim.error', data: 'pilgrim.steps' },
  { name: 'En voyage', Screen: ActiveTripsScreen, roles: ['admin', 'agent'], loading: 'trips.loading', empty: 'trips.empty', error: 'trips.error', data: 'trips.list' },
  { name: 'Groupe sur place', Screen: TripScreen, params: TRIP, roles: ['admin', 'agent'], loading: 'trip.loading', error: 'trip.error', data: 'trip.stay' },
  { name: 'Retour', Screen: TripReturnScreen, params: TRIP, roles: ['admin', 'agent'], loading: 'return.loading', error: 'return.error', data: 'return.stats' },
  { name: 'Catalogue', Screen: CatalogueScreen, roles: ['admin', 'agent'], loading: 'catalogue.loading', empty: 'catalogue.empty', error: 'catalogue.error', data: 'catalogue.item.pkg-istanbul' },
  { name: 'Liste des chambres', Screen: RoomingScreen, params: { packageId: 'pkg-omra-nov', from: '2026-11-25' }, roles: ['admin', 'agent'], loading: 'rooming.loading', empty: 'rooming.empty', error: 'rooming.error', data: 'rooming.unassigned' },
  { name: 'Caisse', Screen: CashScreen as ComponentType, roles: ['admin', 'agent', 'accounting'], loading: 'cash.loading', empty: 'cash.payments.empty', error: 'cash.error', data: 'cash.summary' },
  { name: 'Rentabilité', Screen: ProfitabilityScreen, roles: ['admin'], loading: 'profitability.loading', error: 'profitability.error', data: 'profitability.departures' },
  { name: 'Équipe', Screen: TeamScreen, roles: ['admin'], loading: 'team.loading', error: 'team.error', data: 'team.members' },
];

const STATES: { state: 'loading' | 'empty' | 'error' | 'data'; api: (role: Role) => Record<string, Reply> }[] = [
  { state: 'loading', api: () => pendingApi() },
  { state: 'empty', api: (role) => ({ ...fullApi(role as 'admin'), ...emptyApi() }) },
  { state: 'error', api: () => downApi() },
  { state: 'data', api: (role) => fullApi(role as 'admin') },
];

afterEach(() => setLocale('fr'));

for (const c of CASES) {
  describe(`écran ${c.name}`, () => {
    for (const role of c.roles) {
      for (const locale of ['fr', 'ar'] as Locale[]) {
        for (const { state, api } of STATES) {
          const expected = c[state];
          if (!expected) continue;
          it(`${state} · ${role} · ${locale}`, async () => {
            setLocale(locale);
            await signInAs(role);
            mockApi(api(role));
            const r = await render(<c.Screen />, c.params);
            expect(has(r, expected), `${expected} visible`).toBe(true);
            if (state === 'error' && c.empty) expect(has(r, c.empty)).toBe(false);
            expect(unlabelled(r)).toEqual([]);
            expect(withoutTestId(r)).toBe(0);
            if (locale === 'ar' && state === 'data') expect(text(r)).toMatch(/[؀-ۿ]/);
          });
        }
      }
    }
  });
}

describe('Partager un voyage', () => {
  it('formulaire', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<ShareTripScreen />, { id: 'pkg-istanbul', title: 'Séjour à Istanbul 8J/7N', from: '2026-12-05' });
    expect(has(r, 'share.whatsapp')).toBe(true);
    expect(unlabelled(r)).toEqual([]);
  });
});

describe('rôles sur les écrans des lots 3 et 4', () => {
  it('Omra : seul le gérant ferme une formule ou change un prix', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<OmraProgramScreen />, { id: F3.OMRA_ID });
    expect(has(r, 'omra.formula.f-mid.toggle')).toBe(false);
    expect(has(r, 'omra.price.edit')).toBe(false);
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const a = await render(<OmraProgramScreen />, { id: F3.OMRA_ID });
    expect(has(a, 'omra.formula.f-mid.toggle')).toBe(true);
  });
  it('catalogue : le conseiller ne publie pas et ne change pas les prix, mais gère « Dernières places »', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<CatalogueScreen />);
    expect(has(r, 'catalogue.item.pkg-istanbul.published.toggle')).toBe(false);
    expect(has(r, 'catalogue.item.pkg-istanbul.price')).toBe(false);
    expect(has(r, 'catalogue.item.pkg-istanbul.lastSeats.toggle')).toBe(true);
  });
  it('caisse du conseiller : pas de comptabilité ni de remboursements', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<CashScreen />);
    expect(has(r, 'cash.accounting')).toBe(false);
    expect(has(r, 'cash.refunds')).toBe(false);
    await signInAs('accounting');
    mockApi(fullApi('accounting' as 'admin'));
    const a = await render(<CashScreen />);
    expect(has(a, 'cash.accounting')).toBe(true);
    expect(has(a, 'cash.refunds')).toBe(true);
  });
});
