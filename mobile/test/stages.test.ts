import { describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import { t } from '@/lib/i18n';
import { activeTotal, isStage, passportSummary, paymentState, PAYMENT_STATE_TONE, STAGES, stageLabelKey, stagePluralKey, stageTone, timelineSteps } from '@/lib/stages';
import { checkAmount, receiptRequired, suggestedAmount } from '@/lib/amount';
import { shouldLock, isLockDelay } from '@/lib/lockPolicy';
import { viewState, isStaleShown } from '@/lib/viewState';

describe('étapes du pipeline : libellés et couleurs', () => {
  it('chaque étape a un libellé FR et AR, singulier et pluriel', () => {
    for (const s of STAGES) {
      for (const l of ['fr', 'ar'] as const) {
        expect(t(stageLabelKey(s), {}, l)).not.toMatch(/^stage/);
        expect(t(stagePluralKey(s), {}, l)).not.toMatch(/^stages/);
      }
    }
    expect(t('stage.paid', {}, 'fr')).toBe('Soldé');
    expect(t('stage.reserved', {}, 'ar')).toBe('محجوز');
  });
  it('couleurs : rouge annulé, vert soldé, ambre réservé', () => {
    expect(stageTone('cancelled')).toBe('red');
    expect(stageTone('paid')).toBe('green');
    expect(stageTone('reserved')).toBe('amber');
    expect(stageTone('prospect')).toBe('brand');
  });
  it('validation d’une étape', () => {
    expect(isStage('confirmed')).toBe(true);
    expect(isStage('new')).toBe(false);
  });
  it('les compteurs du titre excluent annulés et perdus', () => {
    expect(activeTotal(F.counts)).toBe(128);
    expect(activeTotal(undefined)).toBe(0);
  });
});

describe('U-PIPE-01 · frise du dossier depuis son étape', () => {
  it('confirmé : prospect et réservé faits, confirmé en cours', () => {
    expect(timelineSteps('confirmed').map((s) => `${s.stage}:${s.state}`)).toEqual(['prospect:done', 'reserved:done', 'confirmed:current', 'paid:todo', 'travelling:todo', 'completed:todo']);
  });
  it('le devis n’apparaît que si le dossier en a eu un', () => {
    expect(timelineSteps('reserved', ['prospect', 'quote', 'reserved']).map((s) => s.stage)).toContain('quote');
    expect(timelineSteps('quote').find((s) => s.stage === 'quote')?.state).toBe('current');
  });
  it('annulé : garde les étapes atteintes, aucune en cours', () => {
    const steps = timelineSteps('cancelled', ['prospect', 'reserved']);
    expect(steps.filter((s) => s.state === 'current')).toEqual([]);
    expect(steps.filter((s) => s.state === 'done').map((s) => s.stage)).toEqual(['prospect', 'reserved']);
  });
});

describe('état de paiement d’une ligne de dossier', () => {
  const base = F.dossierList[3];
  it('nouveau d’abord, puis retard, soldé, acompte, à payer', () => {
    expect(paymentState({ ...base, isNew: true })).toBe('new');
    expect(paymentState({ ...base, overdue: true })).toBe('overdue');
    expect(paymentState({ ...base, paid: 13980 })).toBe('settled');
    expect(paymentState(base)).toBe('deposit');
    expect(paymentState({ ...base, paid: 0 })).toBe('toPay');
    expect(paymentState({ ...base, kind: 'prospect' })).toBe('none');
    expect(paymentState({ ...base, stage: 'cancelled' })).toBe('none');
  });
  it('« Nouveau » : badge orange texte blanc', () => {
    expect(PAYMENT_STATE_TONE.new).toBe('brandFill');
  });
  it('passeports reçus et manquants', () => {
    const p = passportSummary(F.dossierDetail.travelers);
    expect(p).toMatchObject({ ok: 1, total: 2 });
    expect(p.missing.map((m) => m.fullName)).toEqual(['Karim Benali']);
  });
});

describe('U-PAY-03 · contrôle du montant', () => {
  it('invalide, partiel, solde, trop-perçu', () => {
    expect(checkAmount(0, 9980)).toBe('invalid');
    expect(checkAmount(Number.NaN, 9980)).toBe('invalid');
    expect(checkAmount(-5, 9980)).toBe('invalid');
    expect(checkAmount(4000, 9980)).toBe('partial');
    expect(checkAmount(9980, 9980)).toBe('settles');
    expect(checkAmount(9980.0000001, 9980)).toBe('settles');
    expect(checkAmount(10000, 9980)).toBe('overpay');
  });
  it('sans reste connu (hors ligne, fiche jamais ouverte), le serveur tranchera', () => {
    expect(checkAmount(5000, null)).toBe('partial');
  });
  it('montant proposé : la prochaine échéance, sinon le reste', () => {
    expect(suggestedAmount(F.finance)).toBe(9980);
    expect(suggestedAmount({ remaining: 5000, next: { remaining: 2000 } })).toBe(2000);
    expect(suggestedAmount({ remaining: 5000, next: null })).toBe(5000);
    expect(suggestedAmount({ remaining: 0, next: null })).toBeNull();
    expect(suggestedAmount(null)).toBeNull();
  });
  it('photo du reçu obligatoire pour un virement au-delà du seuil', () => {
    expect(receiptRequired('transfer', 9980, 5000)).toBe(true);
    expect(receiptRequired('transfer', 5000, 5000)).toBe(false);
    expect(receiptRequired('cash', 9980, 5000)).toBe(false);
    expect(receiptRequired('transfer', 9980, null)).toBe(false);
  });
});

describe('verrouillage biométrique', () => {
  const now = 1_000_000_000;
  it('verrouille après le délai choisi en arrière-plan', () => {
    expect(shouldLock({ enabled: true, backgroundAt: now - 5 * 60_000, now, delayMinutes: 5 })).toBe(true);
    expect(shouldLock({ enabled: true, backgroundAt: now - 4 * 60_000, now, delayMinutes: 5 })).toBe(false);
    expect(shouldLock({ enabled: false, backgroundAt: now - 60 * 60_000, now, delayMinutes: 1 })).toBe(false);
    expect(shouldLock({ enabled: true, backgroundAt: null, now, delayMinutes: 1 })).toBe(false);
  });
  it('délais permis : 1, 5, 15 minutes', () => {
    expect([1, 5, 15].every(isLockDelay)).toBe(true);
    expect(isLockDelay(10)).toBe(false);
  });
});

describe('U-STATE-01 · une erreur n’est jamais une liste vide', () => {
  const isEmpty = (d: unknown[]) => d.length === 0;
  it('erreur sans données → error, pas empty', () => {
    expect(viewState<unknown[]>({ data: undefined, error: new Error('x') }, isEmpty)).toBe('error');
  });
  it('liste vide reçue → empty', () => {
    expect(viewState<unknown[]>({ data: [], error: null }, isEmpty)).toBe('empty');
  });
  it('données en cache + erreur de rafraîchissement → data, signalée comme ancienne', () => {
    expect(viewState<unknown[]>({ data: [1], error: new Error('x') }, isEmpty)).toBe('data');
    expect(isStaleShown({ data: [1], error: new Error('x') }, false)).toBe(true);
    expect(isStaleShown({ data: [1], error: null }, true)).toBe(true);
    expect(isStaleShown({ data: [1], error: null }, false)).toBe(false);
  });
  it('chargement sans rien → loading', () => {
    expect(viewState<unknown[]>({ data: undefined, error: null }, isEmpty)).toBe('loading');
  });
});
