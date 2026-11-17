import { describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import { can, defaultDossierFilter, isStaff, primaryRole, sortTodo, staffRoles, tabsFor, todayScope, visibleKpis } from '@/lib/permissions';

describe('U-AUTH-02 · menu par rôle', () => {
  it('gérant : Aujourd’hui, Dossiers, Messages, Pilotage', () => {
    expect(tabsFor(['admin'])).toEqual(['Today', 'Dossiers', 'Messages', 'Pilotage']);
  });
  it('conseiller : « Mes chiffres », jamais Pilotage ni Rentabilité', () => {
    const tabs = tabsFor(['agent']);
    expect(tabs).toContain('MyFigures');
    expect(tabs).not.toContain('Pilotage');
    expect(can(['agent'], 'viewProfitability')).toBe(false);
    expect(can(['agent'], 'viewPilotage')).toBe(false);
  });
  it('comptable : départs et caisse, pas de messages', () => {
    expect(tabsFor(['accounting'])).toEqual(['Today', 'Dossiers', 'DeparturesTab', 'Cash']);
    expect(can(['accounting'], 'useMessages')).toBe(false);
  });
  it('plusieurs rôles : le plus large l’emporte', () => {
    expect(primaryRole(['agent', 'admin'])).toBe('admin');
    expect(primaryRole(['agent', 'accounting'])).toBe('accounting');
    expect(primaryRole(['client'])).toBeNull();
  });
  it('un compte client n’est pas du staff', () => {
    expect(isStaff(['client'])).toBe(false);
    expect(isStaff([])).toBe(false);
    expect(isStaff(null)).toBe(false);
    expect(staffRoles(['agent', 'x'])).toEqual(['agent']);
  });
  it('droits de la matrice §2', () => {
    for (const r of ['admin', 'agent', 'accounting']) expect(can([r], 'collectPayment')).toBe(true);
    expect(can(['admin'], 'closeDepartureSales')).toBe(true);
    expect(can(['agent'], 'closeDepartureSales')).toBe(false);
    expect(can(['accounting'], 'viewPassportClear')).toBe(false);
    expect(can(['agent'], 'approveAgentReplies')).toBe(true);
    expect(can(['agent'], 'approvePosts')).toBe(false);
    expect(can(['accounting'], 'editDossier')).toBe(false);
  });
});

describe('U-TODAY-02 · argent de l’agence masqué selon le rôle', () => {
  it('gérant et comptable demandent scope=agency, le conseiller scope=me', () => {
    expect(todayScope(['admin'])).toBe('agency');
    expect(todayScope(['agent'])).toBe('me');
    expect(todayScope(['accounting'])).toBe('agency');
  });
  it('la comptable voit les encaissements et la tendance, jamais l’objectif', () => {
    const k = visibleKpis(F.todayAgency.kpis, ['accounting']);
    expect(k.collectedMonth).toBe(412600);
    expect(k.collectedToday).toBe(18400);
    expect(k.deltaPrevMonthPct).toBe(12);
    expect(k.monthTarget).toBeNull();
  });
  it('les montants de l’agence sont effacés pour un conseiller même si l’API les envoyait', () => {
    const k = visibleKpis(F.todayAgency.kpis, ['agent']);
    expect(k.collectedMonth).toBeNull();
    expect(k.monthTarget).toBeNull();
    expect(k.deltaPrevMonthPct).toBeNull();
    expect(k.collectedToday).toBeNull();
    expect(k.newProspects).toBe(5);
    expect(visibleKpis(F.todayAgency.kpis, ['admin']).collectedMonth).toBe(412600);
  });
  it('« à moi » par défaut pour un conseiller', () => {
    expect(defaultDossierFilter(['agent'])).toBe('mine');
    expect(defaultDossierFilter(['admin'])).toBeNull();
  });
});

describe('U-TODAY-01 · tri et regroupement « à traiter »', () => {
  const todo = [
    { kind: 'missing_passports', count: 3, target: { screen: 'departure' } },
    { kind: 'posts_to_approve', count: 1, target: { screen: 'approvals' } },
    { kind: 'overdue_payments', count: 0, target: { screen: 'dossiers' } },
    { kind: 'agent_replies', count: 4, target: { screen: 'approvals' } },
    { kind: 'missing_passports', count: 7, target: { screen: 'departure' } },
    { kind: 'unknown_future_kind', count: 9, target: { screen: 'x' } },
    { kind: 'new_reservations', count: 3, target: { screen: 'dossiers' } },
  ];
  it('ordre d’urgence, sans lignes vides ni types inconnus, plus grand compte d’abord', () => {
    expect(sortTodo(todo, ['admin']).map((i) => `${i.kind}:${i.count}`)).toEqual(['new_reservations:3', 'agent_replies:4', 'missing_passports:7', 'missing_passports:3', 'posts_to_approve:1']);
  });
  it('un conseiller ne voit pas les posts à approuver', () => {
    expect(sortTodo(todo, ['agent']).map((i) => i.kind)).not.toContain('posts_to_approve');
  });
  it('le comptable ne voit que les retards et les nouveaux dossiers', () => {
    expect(sortTodo(todo, ['accounting']).map((i) => i.kind)).toEqual(['new_reservations']);
  });
  it('rien pour un rôle inconnu ou sans données', () => {
    expect(sortTodo(todo, ['client'])).toEqual([]);
    expect(sortTodo(undefined, ['admin'])).toEqual([]);
  });
});
