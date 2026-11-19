import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ComponentType } from 'react';
import * as F from '@/api/fixtures';
import { setLocale, type Locale } from '@/lib/i18n';
import { TodayScreen } from '@/features/today/TodayScreen';
import { DossiersScreen } from '@/features/dossiers/DossiersScreen';
import { DossierScreen } from '@/features/dossiers/DossierScreen';
import { ProspectScreen } from '@/features/prospects/ProspectScreen';
import { SearchScreen } from '@/features/search/SearchScreen';
import { DeparturesScreen } from '@/features/departures/DeparturesScreen';
import { DepartureScreen } from '@/features/departures/DepartureScreen';
import { NotificationsScreen } from '@/features/notifications/NotificationsScreen';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { SoonScreen } from '@/features/soon/SoonScreen';
import { MyFiguresTab, PilotageTab } from '@/features/pilotage/PilotageScreens';
import * as F2 from '@/api/fixtures2';
import { byId, downApi, emptyApi, fullApi, has, mockApi, pendingApi, render, signInAs, text, unlabelled, withoutTestId, type Reply } from './harness';

/**
 * Every lot 1 screen in its four states (loading, empty, error, data), for the manager and an
 * agent, in French and Arabic (spec §9). Each render also checks React Native's bare-text rule
 * (stubs), that every pressable has an accessibility label and a testID (Maestro).
 */
type Role = 'admin' | 'agent';
type Case = { name: string; Screen: ComponentType; params?: Record<string, unknown>; loading: string; empty?: string; error: string; data: string };

const CASES: Case[] = [
  { name: 'Aujourd’hui', Screen: TodayScreen, loading: 'today.loading', empty: 'today.todo.empty', error: 'today.error', data: 'today.todo.group' },
  { name: 'Dossiers', Screen: DossiersScreen, loading: 'dossiers.loading', empty: 'dossiers.empty', error: 'dossiers.error', data: `dossiers.row.${F.DOSSIER_ID}` },
  { name: 'Fiche dossier', Screen: DossierScreen, params: { id: F.DOSSIER_ID }, loading: 'dossier.loading', error: 'dossier.error', data: 'dossier.finance' },
  { name: 'Prospect', Screen: ProspectScreen, params: { id: 'pr-leila' }, loading: 'prospect.loading', error: 'prospect.error', data: 'prospect.request' },
  { name: 'Départs', Screen: DeparturesScreen, loading: 'departures.loading', empty: 'departures.empty', error: 'departures.error', data: 'departures.card.pkg-omra-nov' },
  { name: 'Départ', Screen: DepartureScreen, params: { packageId: 'pkg-omra-nov', from: '2026-11-25' }, loading: 'departure.loading', error: 'departure.error', data: 'departure.travelers' },
  { name: 'Notifications', Screen: NotificationsScreen, loading: 'notifications.loading', empty: 'notifications.empty', error: 'notifications.error', data: 'notifications.item.n1' },
  { name: 'Profil', Screen: ProfileScreen, loading: 'profile.devices.loading', error: 'profile.devices.error', data: 'profile.device.dev-ipad' },
];

const STATES: { state: 'loading' | 'empty' | 'error' | 'data'; api: (role: Role) => Record<string, Reply> }[] = [
  { state: 'loading', api: () => pendingApi() },
  { state: 'empty', api: () => emptyApi() },
  { state: 'error', api: () => downApi() },
  { state: 'data', api: (role) => fullApi(role) },
];

afterEach(() => setLocale('fr'));

for (const c of CASES) {
  describe(`écran ${c.name}`, () => {
    for (const role of ['admin', 'agent'] as Role[]) {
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
            // An error never looks like an empty list (U-STATE-01).
            if (state === 'error') expect(has(r, c.empty ?? '__none__')).toBe(false);
            if (state === 'empty') expect(text(r)).not.toMatch(/Réessayer|إعادة المحاولة/);
            expect(unlabelled(r)).toEqual([]);
            expect(withoutTestId(r)).toBe(0);
            if (locale === 'ar' && state === 'data') expect(text(r)).toMatch(/[؀-ۿ]/);
          });
        }
      }
    }
  });
}

describe('Profil', () => {
  beforeEach(() => setLocale('fr'));
  it('affiche l’e-mail du compte ouvert sous le nom et le rôle', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<ProfileScreen />);
    expect(has(r, 'profile.account.email')).toBe(true);
    expect(text(r)).toContain(F.USERS.agent.email);
  });
});

describe('Aujourd’hui selon le rôle', () => {
  beforeEach(() => setLocale('fr'));
  it('le gérant voit l’argent de l’agence (412 600 DH, objectif, tendance)', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<TodayScreen />);
    expect(has(r, 'today.kpi.card')).toBe(true);
    expect(text(r)).toContain('412 600');
    expect(text(r)).toContain('+12 % vs octobre');
    expect(has(r, 'today.todo.posts_to_approve')).toBe(true);
  });
  it('le conseiller ne voit jamais le chiffre d’affaires de l’agence, même si l’API l’envoyait', async () => {
    await signInAs('agent');
    // A faulty API that would leak the agency's money to an agent.
    mockApi({ ...fullApi('agent'), 'GET /v1/mobile/today': { ...F.todayAgency, scope: 'me' } });
    const r = await render(<TodayScreen />);
    expect(has(r, 'today.kpi.card')).toBe(false);
    expect(has(r, 'today.objective.card')).toBe(true);
    expect(text(r)).not.toContain('412 600');
    expect(text(r)).toContain('Bonjour Imane');
    expect(has(r, 'today.todo.posts_to_approve')).toBe(false);
  });
  it('appelle scope=me pour un conseiller', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    await render(<TodayScreen />);
    const { calls } = await import('./harness');
    expect(calls.find((c) => c.path === '/v1/mobile/today')?.url).toContain('scope=me');
  });
  it('les nouveaux dossiers sont en orange avec un point', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<TodayScreen />);
    expect(byId(r, 'today.todo.new_reservations')).toHaveLength(1);
    expect(text(r)).toContain('3 réservations et 5 prospects');
    expect(text(r)).toContain('13 900 DH à relancer');
  });
});

describe('Mes chiffres, Pilotage et écrans des lots 3–4', () => {
  it('Mes chiffres (conseiller) et Pilotage (gérant)', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'GET /v1/mobile/kpis': F2.kpisAgent });
    const r = await render(<MyFiguresTab />);
    expect(has(r, 'pilotage.collected')).toBe(true);
    expect(text(r)).toContain('188 400 DH');
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'GET /v1/mobile/kpis': F2.kpisAdmin });
    const p = await render(<PilotageTab />);
    expect(has(p, 'pilotage.team')).toBe(true);
    const s = await render(<SoonScreen />, { feature: 'catalogue' });
    expect(has(s, 'soon.catalogue')).toBe(true);
  });
});

describe('Recherche (E-04)', () => {
  it('états vide, erreur, données', async () => {
    await signInAs('agent');
    for (const [api, id] of [
      [emptyApi(), 'search.empty'],
      [downApi(), 'search.error'],
      [fullApi('agent'), 'search.client.c-nadia'],
    ] as const) {
      mockApi(api);
      const r = await render(<SearchScreen />);
      const { type } = await import('./harness');
      await type(r, 'search.query.input', '0612345618');
      await new Promise((res) => setTimeout(res, 300));
      const { flush } = await import('./harness');
      await flush();
      expect(has(r, id)).toBe(true);
      expect(unlabelled(r)).toEqual([]);
    }
  });
});
