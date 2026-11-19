import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as F3 from '@/api/fixtures3';
import { STEP_STATUSES } from '@/lib/ops';

/**
 * Contract test, lots 3 and 4: the app's fixtures, routes and enums against the API's source
 * (feat/mobile-api: lot3.controller.ts, lot4.controller.ts, ops.core.ts, catalogue.service.ts,
 * omra.service.ts, trips.service.ts, lot4.service.ts). Same discovery as contract.test.ts.
 */
const candidates = [process.env.FMT_API_SRC, resolve(__dirname, '../../api/src'), resolve(__dirname, '../../../fmt-mobile-api/api/src')].filter(Boolean) as string[];
const API = candidates.find((dir) => existsSync(join(dir, 'mobile', 'lot4.controller.ts')));
const read = (file: string) => readFileSync(join(API!, file), 'utf8');
const APP = resolve(__dirname, '..');
const appSrc = (file: string) => readFileSync(join(APP, file), 'utf8');

function interfaceFields(file: string, name: string): string[] {
  const src = read(file);
  const start = src.indexOf(`export interface ${name} {`);
  if (start < 0) throw new Error(`interface ${name} not found in ${file}`);
  let depth = 0;
  let body = '';
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (depth === 0) break;
    if (depth === 1 && ch !== '{') body += ch;
    else if (depth > 1) body += ' ';
  }
  return [...body.matchAll(/^\s*(\w+)\??\s*:/gm)].map((m) => m[1]);
}
const keysOf = (o: object) => Object.keys(o).sort();
/** Every key of the object appears as `key:` (or a shorthand `key,` / `key }`) in the source. */
const allIn = (src: string, o: object, label: string) => {
  for (const k of Object.keys(o)) expect(src, `${label}.${k}`).toMatch(new RegExp(`\\b${k}\\s*[:,}]`));
};

describe.skipIf(!API)(`contrat lots 3 et 4 avec l'API (${API ?? 'source introuvable'})`, () => {
  it('Routes : chaque appel des lots 3 et 4 existe dans lot3.controller.ts / lot4.controller.ts', () => {
    const src = read('mobile/lot3.controller.ts') + read('mobile/lot4.controller.ts');
    const routes = [
      'omra/:programId', 'omra/:programId/formulas/:formulaId', 'omra/:programId/departures/:from/pilgrims', 'dossiers/:id/travelers/:travelerId/omra',
      'trips/active', 'trips/:packageId/:from', 'trips/:packageId/:from/roll-calls', 'trips/:packageId/:from/incidents', 'trips/:packageId/:from/incidents/:id',
      'trips/:packageId/:from/broadcast', 'trips/:packageId/:from/return', 'trips/:packageId/:from/offer',
      'catalogue', 'catalogue/:id', 'catalogue/:id/price', 'catalogue/:id/share',
      'departures/:packageId/:from/rooming', 'departures/:packageId/:from/rooming/export', 'departures/:packageId/:from/rooming/send',
      'cash', 'cash/expenses', 'cash/close', 'cash/reopen', 'cash/refunds/:reservationId', 'credits', 'credits/:id/apply', 'accounting/export', 'profitability', 'team', 'team/reassign',
    ];
    for (const route of routes) expect(src, route).toContain(`"${route}"`);
    // and the app calls them (paths in endpoints3.ts)
    const app = appSrc('src/api/endpoints3.ts');
    for (const p of ['/roll-calls', '/incidents', '/broadcast', '/return', '/offer', '/rooming', '/rooming/export', '/rooming/send', '/cash/expenses', '/cash/close', '/cash/reopen', '/cash/refunds/', '/apply', '/accounting/export', '/team/reassign', '/v1/files/']) expect(app, p).toContain(p);
  });

  it('Écritures idempotentes : dépense, remboursement, avoir exigent X-Idempotency-Key ; l’app l’envoie', () => {
    const ctrl = read('mobile/lot4.controller.ts');
    expect((ctrl.match(/x-idempotency-key/gi) ?? []).length).toBeGreaterThanOrEqual(3);
    const app = appSrc('src/api/endpoints3.ts');
    for (const fn of ['addExpense', 'refund', 'applyCredit']) expect(app, fn).toMatch(new RegExp(`${fn}:[^\\n]*idempotencyKey`));
  });

  it('CatalogueItem : mêmes champs que catalogue.service.ts', () => {
    const fields = interfaceFields('mobile/catalogue.service.ts', 'CatalogueItem').sort();
    for (const c of F3.catalogue) expect(keysOf(c)).toEqual(fields);
  });

  it('Programme Omra : vue de omra.service.ts (formules, prix par chambre, hijriYear en texte)', () => {
    const src = read('mobile/omra.service.ts');
    allIn(src, F3.omraProgram, 'omra');
    allIn(src, F3.omraProgram.formulas[0], 'formula');
    allIn(src, F3.omraProgram.departures[0], 'departure');
    expect(src).toContain('const ROOM_KEYS = ["quad", "triple", "double", "single"]');
    for (const f of F3.omraProgram.formulas) expect(keysOf(f.prices)).toEqual(['double', 'quad', 'single', 'triple']);
    expect(typeof F3.omraProgram.hijriYear).toBe('string');
    expect(src).toMatch(/alert: refused \|\| !!row\.data\.omraAlert/);
  });

  it('Pèlerins : summary + pilgrims (ops.core.ts), statuts d’étapes identiques', () => {
    const src = read('mobile/ops.core.ts');
    expect(interfaceFields('mobile/ops.core.ts', 'PilgrimSteps').sort()).toEqual(['briefing', 'photo', 'vaccine', 'visa']);
    allIn(src, F3.pilgrims.summary, 'summary');
    allIn(src, F3.pilgrims.pilgrims[0], 'pilgrim');
    const steps = /OMRA_STEPS[^=]*=\s*\{([\s\S]*?)\}\s*as const/.exec(src)?.[1] ?? /OMRA_STEPS[^=]*=\s*\{([\s\S]*?)\};/.exec(src)?.[1] ?? '';
    for (const [step, statuses] of Object.entries(STEP_STATUSES)) {
      const line = new RegExp(`${step}:\\s*\\[([^\\]]*)\\]`).exec(steps)?.[1];
      expect(line, `étape ${step}`).toBeTruthy();
      expect(line!.match(/"(\w+)"/g)!.map((s) => s.slice(1, -1)), step).toEqual(statuses);
    }
  });

  it('Voyage en cours : vue de trips.service.ts (voyageurs = nombre, appels avec absents nommés)', () => {
    const src = read('mobile/trips.service.ts');
    allIn(src, F3.tripDetail, 'trip');
    allIn(src, F3.tripDetail.rollCalls[0], 'rollCall');
    // Vols et hôtels : mêmes champs que les interfaces de l'API (ops.core.ts).
    for (const f of F3.tripDetail.flights) expect(keysOf(f)).toEqual([...interfaceFields('mobile/ops.core.ts', 'TripFlight')].sort());
    for (const st of F3.tripDetail.stays) expect(keysOf(st)).toEqual([...interfaceFields('mobile/ops.core.ts', 'TripStay')].sort());
    expect(src).toContain('flights: normalizeFlights(');
    allIn(src, F3.activeTrips[0], 'activeTrip');
    expect(src).toContain('travelers: d.travelers.length');
    allIn(src, F3.incidents[0], 'incident');
    expect(src).toContain('return { dryRun: true, recipients: recipients.length, withoutConsent, queued: 0 }');
  });

  it('Retour : avis (url Google, pas de réponse par l’API), suggestions', () => {
    const src = read('mobile/trips.service.ts');
    allIn(src, F3.tripReturn, 'return');
    allIn(src, F3.tripReturn.reviewRequests, 'reviewRequests');
    allIn(src, F3.tripReturn.recentReviews[0], 'review');
    allIn(read('mobile/dossiers.service.ts'), F3.tripReturn.suggestions[0], 'suggestion');
  });

  it('Partage : { code, url, text, imageUrl }', () => {
    expect(read('mobile/catalogue.service.ts')).toContain('return { code, url, text:');
    expect(keysOf(F3.share)).toEqual(['code', 'imageUrl', 'text', 'url']);
  });

  it('Liste des chambres : { saved, hotels, unassigned }, voyageurs { dossierId, travelerId, name }', () => {
    expect(read('mobile/trips.service.ts')).toContain('return { saved: !!saved, hotels: rooming.hotels, unassigned: unassigned(rooming, d.travelers) }');
    expect(keysOf(F3.rooming)).toEqual(['hotels', 'saved', 'unassigned']);
    const fields = interfaceFields('mobile/ops.core.ts', 'RoomingTraveler');
    for (const h of F3.rooming.hotels) for (const r of h.rooms) for (const tr of r.travelers) for (const k of Object.keys(tr)) expect(fields).toContain(k);
    expect(read('mobile/ops.core.ts')).toContain('export const ROOM_SIZE: Record<string, number> = { quad: 4, triple: 3, double: 2, single: 1 }');
  });

  it('Caisse : mêmes clés que CashService.view (creditsApplied séparé, refundsDue), lignes de paiement et de dépense', () => {
    const src = read('mobile/lot4.service.ts');
    const view = src.slice(src.indexOf('async view(caller: Caller'), src.indexOf('async refundsDue'));
    allIn(view, F3.cashDay, 'cash');
    allIn(view, F3.cashDay.expenses[0], 'expense');
    const lines = src.slice(src.indexOf('export function paymentLines'), src.indexOf('export function paymentLines') + 900);
    for (const k of Object.keys(F3.cashDay.payments[0])) expect(lines, `payment.${k}`).toMatch(new RegExp(`\\b${k}:`));
    allIn(src.slice(src.indexOf('async refundsDue')), F3.cashDay.refundsDue[0], 'refund');
    expect(src).toMatch(/creditsApplied/);
  });

  it('Avoirs : creditView ; erreurs 409 de l’utilisation connues de l’app', () => {
    const src = read('mobile/lot4.service.ts');
    const view = src.slice(src.indexOf('creditView('), src.indexOf('creditView(') + 700);
    for (const k of Object.keys(F3.credits[0])) expect(view, `credit.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
    const ui = appSrc('src/components/ui.tsx');
    for (const code of ['credit_other_client', 'credit_used', 'credit_expired', 'nothing_due', 'cash_closed']) {
      expect(src + read('mobile/ops.repo.ts'), `API ${code}`).toContain(`"${code}"`);
      expect(ui, `app ${code}`).toContain(`'${code}'`);
    }
  });

  it('Rentabilité et équipe : mêmes clés que ProfitabilityService / TeamService', () => {
    const src = read('mobile/lot4.service.ts');
    allIn(src, F3.profitability, 'profitability');
    allIn(src, F3.profitability.totals, 'totals');
    allIn(src, F3.profitability.departures[0], 'departure');
    allIn(src, F3.profitability.cashflow30d, 'cashflow30d');
    allIn(src, F3.team, 'team');
    allIn(src, F3.team.members[0], 'member');
    allIn(src, F3.team.agent, 'agent');
    allIn(src, F3.team.waiting[0], 'waiting');
    allIn(src, F3.team.recentActions[0], 'action');
  });
});
