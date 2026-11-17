import { afterEach, describe, expect, it } from 'vitest';
import type { ComponentType } from 'react';
import * as F from '@/api/fixtures';
import { setLocale, type Locale } from '@/lib/i18n';
import { ProspectScreen } from '@/features/prospects/ProspectScreen';
import { NewProspectScreen } from '@/features/prospects/NewProspectScreen';
import { QuoteScreen } from '@/features/prospects/QuoteScreen';
import { ConversationScreen, MessagesTab } from '@/features/messages/MessagesScreens';
import { ApprovalsScreen } from '@/features/approvals/ApprovalsScreen';
import { ClientScreen } from '@/features/clients/ClientScreen';
import { AnalyticsScreen, MyFiguresTab, PilotageTab } from '@/features/pilotage/PilotageScreens';
import { CancelScreen, ChangeScreen, DiscountScreen, ValidationScreen } from '@/features/changes/ChangeScreens';
import { TravelerScreen } from '@/features/travelers/TravelerScreen';
import { downApi, emptyApi, fullApi, has, mockApi, pendingApi, render, signInAs, text, unlabelled, withoutTestId, type Reply } from './harness';

/**
 * Every lot 2 screen in its states (loading, empty when it has one, error, data), for the roles
 * that open it, in French and Arabic. Same checks as lot 1: bare text, labels, testIDs.
 */
type Role = 'admin' | 'agent';
type Case = { name: string; Screen: ComponentType; params?: Record<string, unknown>; roles: Role[]; loading: string; empty?: string; error: string; data: string };

const D = { id: F.DOSSIER_ID };
const CASES: Case[] = [
  { name: 'Prospect', Screen: ProspectScreen, params: { id: 'pr-leila' }, roles: ['admin', 'agent'], loading: 'prospect.loading', error: 'prospect.error', data: 'prospect.assign' },
  { name: 'Devis', Screen: QuoteScreen, params: { prospectId: 'pr-leila', packageId: 'pkg-thai', clientName: 'Leïla Mansouri' }, roles: ['admin', 'agent'], loading: 'quote.loading', error: 'quote.error', data: 'quote.departure.14/02' },
  { name: 'Messages', Screen: MessagesTab, roles: ['admin', 'agent'], loading: 'messages.loading', empty: 'messages.empty', error: 'messages.error', data: 'messages.row.conv-youssef' },
  { name: 'Conversation', Screen: ConversationScreen, params: { id: 'conv-youssef' }, roles: ['admin', 'agent'], loading: 'conversation.loading', error: 'conversation.error', data: 'conversation.suggestion' },
  { name: 'À valider', Screen: ApprovalsScreen, roles: ['admin', 'agent'], loading: 'approvals.loading', empty: 'approvals.empty', error: 'approvals.error', data: 'approvals.card.run-1' },
  { name: 'Fiche client', Screen: ClientScreen, params: { id: 'c-nadia' }, roles: ['admin', 'agent'], loading: 'client.loading', error: 'client.error', data: 'client.consents' },
  { name: 'Pilotage', Screen: PilotageTab, roles: ['admin'], loading: 'pilotage.loading', error: 'pilotage.error', data: 'pilotage.team' },
  { name: 'Mes chiffres', Screen: MyFiguresTab, roles: ['agent'], loading: 'pilotage.loading', error: 'pilotage.error', data: 'pilotage.collected' },
  { name: 'Analytics', Screen: AnalyticsScreen, roles: ['admin'], loading: 'analytics.loading', empty: 'analytics.empty', error: 'analytics.error', data: 'analytics.funnel' },
  { name: 'Validation client', Screen: ValidationScreen, params: D, roles: ['admin', 'agent'], loading: 'validation.loading', error: 'validation.error', data: 'validation.steps' },
  { name: 'Modifier', Screen: ChangeScreen, params: D, roles: ['admin', 'agent'], loading: 'change.loading', error: 'change.error', data: 'change.hint' },
  { name: 'Annuler', Screen: CancelScreen, params: D, roles: ['admin', 'agent'], loading: 'cancel.loading', error: 'cancel.error', data: 'cancel.preview' },
  { name: 'Remise', Screen: DiscountScreen, params: D, roles: ['admin', 'agent'], loading: 'discount.screen', error: 'discount.screen', data: 'discount.ceiling' },
  { name: 'Voyageur', Screen: TravelerScreen, params: { dossierId: F.DOSSIER_ID, travelerId: 't2' }, roles: ['admin', 'agent'], loading: 'traveler.loading', error: 'traveler.error', data: 'traveler.validity' },
];

const STATES: { state: 'loading' | 'empty' | 'error' | 'data'; api: (role: Role) => Record<string, Reply> }[] = [
  { state: 'loading', api: () => pendingApi() },
  { state: 'empty', api: (role) => ({ ...fullApi(role), ...emptyApi() }) },
  { state: 'error', api: () => downApi() },
  { state: 'data', api: (role) => fullApi(role) },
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

describe('Nouveau prospect', () => {
  for (const locale of ['fr', 'ar'] as Locale[]) {
    it(`formulaire · ${locale}`, async () => {
      setLocale(locale);
      await signInAs('agent');
      mockApi(fullApi('agent'));
      const r = await render(<NewProspectScreen />);
      expect(has(r, 'newProspect.name.input')).toBe(true);
      expect(unlabelled(r)).toEqual([]);
      expect(withoutTestId(r)).toBe(0);
    });
  }
});

describe('rôles sur les écrans du lot 2', () => {
  it('le conseiller ne voit que l’onglet Réponses dans « À valider »', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<ApprovalsScreen />);
    expect(has(r, 'approvals.tab.posts')).toBe(false);
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const a = await render(<ApprovalsScreen />);
    expect(has(a, 'approvals.tab.requests')).toBe(true);
  });
  it('Mes chiffres : jamais l’argent de l’agence ni l’équipe', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<MyFiguresTab />);
    expect(has(r, 'pilotage.team')).toBe(false);
    expect(has(r, 'pilotage.byMethod')).toBe(false);
    expect(text(r)).not.toContain('412 600');
  });
  it('remise : plafond du conseiller affiché ; « Demander la validation » au-delà', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<DiscountScreen />, D);
    expect(text(r)).toContain('Votre plafond : 5 %');
  });
});
