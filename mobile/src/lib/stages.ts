import type { Tone } from '@/theme/tokens';
import type { DossierSummary, Stage, Traveler } from '@/api/types';
import type { MessageKey } from './messages/fr';

/**
 * Pipeline stages (computed by the API, api/src/mobile/stage.ts). The app only labels and colours
 * them; it never decides a stage. Order of the Dossiers strip and of the dossier timeline.
 */
export const STAGES: readonly Stage[] = ['prospect', 'quote', 'reserved', 'confirmed', 'paid', 'travelling', 'completed', 'cancelled', 'lost'];
/** The stages counted in the Dossiers headline (cancelled and lost are archives). */
export const ACTIVE_STAGES: readonly Stage[] = ['prospect', 'quote', 'reserved', 'confirmed', 'paid', 'travelling', 'completed'];

export const isStage = (v: unknown): v is Stage => typeof v === 'string' && (STAGES as readonly string[]).includes(v);

export const stageLabelKey = (s: Stage) => `stage.${s}` as MessageKey;
export const stagePluralKey = (s: Stage) => `stages.${s}` as MessageKey;

/** Colour of a stage pill: attention while money or action is expected, green when settled. */
export function stageTone(s: Stage): Tone {
  switch (s) {
    case 'prospect':
      return 'brand';
    case 'quote':
      return 'blue';
    case 'reserved':
      return 'amber';
    case 'confirmed':
      return 'neutral';
    case 'paid':
      return 'green';
    case 'travelling':
      return 'blue';
    case 'cancelled':
      return 'red';
    default:
      return 'neutral';
  }
}

/** Headline count of the Dossiers tab: every stage but the archives. */
export function activeTotal(counts: Partial<Record<Stage, number>> | undefined): number {
  if (!counts) return 0;
  return ACTIVE_STAGES.reduce((sum, s) => sum + (counts[s] ?? 0), 0);
}

export type TimelineStep = { stage: Stage; state: 'done' | 'current' | 'todo' };

/**
 * The dossier's timeline (mockup: Prospect → Réservé → Confirmé → Soldé → Voyage → Terminé).
 * "Devis" only appears when the dossier went through a quote. A cancelled or lost dossier keeps
 * the steps it reached; the caller shows its end state as a pill.
 */
export function timelineSteps(current: Stage, reached: Stage[] = []): TimelineStep[] {
  const path: Stage[] = ['prospect', ...(reached.includes('quote') || current === 'quote' ? (['quote'] as Stage[]) : []), 'reserved', 'confirmed', 'paid', 'travelling', 'completed'];
  const ended = current === 'cancelled' || current === 'lost';
  const lastReached = ended ? Math.max(-1, ...reached.map((s) => path.indexOf(s))) : path.indexOf(current);
  return path.map((stage, i) => ({ stage, state: i < lastReached ? 'done' : i === lastReached ? (ended ? 'done' : 'current') : 'todo' }));
}

export type PaymentState = 'new' | 'overdue' | 'settled' | 'deposit' | 'toPay' | 'none';

/**
 * The pill on a dossier row (mockup Dossiers): "Nouveau" while nobody opened it, then the money
 * state of a reservation. Display only, from the server's total and paid.
 */
export function paymentState(d: Pick<DossierSummary, 'kind' | 'isNew' | 'overdue' | 'total' | 'paid' | 'stage'>): PaymentState {
  if (d.isNew) return 'new';
  if (d.kind !== 'reservation' || d.stage === 'cancelled') return 'none';
  if (d.overdue) return 'overdue';
  if (d.total > 0 && d.paid >= d.total) return 'settled';
  if (d.paid > 0) return 'deposit';
  return 'toPay';
}

export const PAYMENT_STATE_TONE: Record<Exclude<PaymentState, 'none'>, Tone> = {
  new: 'brandFill',
  overdue: 'red',
  settled: 'green',
  deposit: 'amber',
  toPay: 'inset',
};

export const SOURCE_TONE: Record<string, Tone> = { chat: 'blue', whatsapp: 'green', site: 'neutral', quote: 'brand', manual: 'inset' };

/** Passports: received and valid vs expected; the travellers still missing one (U-PASS, display). */
export function passportSummary(travelers: Traveler[]) {
  const ok = travelers.filter((t) => !!t.passport.masked && t.passport.valid);
  const missing = travelers.filter((t) => !t.passport.masked || !t.passport.valid);
  return { ok: ok.length, total: travelers.length, missing };
}
