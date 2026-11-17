import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import * as F2 from '@/api/fixtures2';
import { CONSENT_KINDS } from '@/lib/decisions';
import { buildQuoteRequest } from '@/lib/quote';

/**
 * Contract test: the app's fixtures (and so its types and mocks) against the API's own source,
 * branch feat/mobile-api (api/src/mobile). The API's response types are read from its TypeScript
 * (interfaces) and its services (inline answers). Runs when the API source is reachable:
 * FMT_API_SRC, the repository's api/src once both branches are merged, or the sibling worktree
 * fmt-mobile-api. Skipped otherwise (CI of the app alone).
 */
const candidates = [process.env.FMT_API_SRC, resolve(__dirname, '../../api/src'), resolve(__dirname, '../../../fmt-mobile-api/api/src')].filter(Boolean) as string[];
const API = candidates.find((dir) => existsSync(join(dir, 'mobile', 'mobile.controller.ts')));
const read = (file: string) => readFileSync(join(API!, file), 'utf8');

/** Field names of `export interface Name { … }` (first level only). */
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

describe.skipIf(!API)(`contrat avec l'API (${API ?? 'source introuvable'})`, () => {
  it('DossierSummary : mêmes champs que dossiers.core.ts', () => {
    const fields = interfaceFields('mobile/dossiers.core.ts', 'DossierSummary').sort();
    for (const d of F.dossierList) expect(keysOf(d)).toEqual(fields);
  });

  it('DocItem : les documents de la fixture n’ont que des champs de documents.core.ts', () => {
    const fields = interfaceFields('mobile/documents.core.ts', 'DocItem');
    for (const d of F2.documents) for (const k of Object.keys(d)) expect(fields).toContain(k);
  });

  it('CancellationQuote : l’aperçu d’annulation porte tous les champs de rules.ts, plus dryRun / applied / request', () => {
    const fields = interfaceFields('mobile/rules.ts', 'CancellationQuote');
    expect(keysOf(F2.cancelPreview)).toEqual([...fields, 'dryRun', 'applied', 'request'].sort());
    expect(read('mobile/changes.service.ts')).toMatch(/dryRun: true, applied: false, request:/);
  });

  it('Discount : la remise appliquée a les champs de changes.service.ts ; la demande renvoie applied / amount / percent / ceiling / request', () => {
    const fields = interfaceFields('mobile/changes.service.ts', 'Discount');
    if (F2.discountApplied.applied) for (const k of Object.keys(F2.discountApplied.discount)) expect(fields).toContain(k);
    expect(read('mobile/changes.service.ts')).toContain('return { applied: false, amount, percent: decision.percent, ceiling: decision.ceiling, request:');
    expect(keysOf(F2.discountRequested)).toEqual(['amount', 'applied', 'ceiling', 'percent', 'request']);
  });

  it('QuoteInput : la demande de devis de l’app n’utilise que des champs de quote.core.ts, chambres en { type, qty }', () => {
    const fields = interfaceFields('mobile/quote.core.ts', 'QuoteInput');
    const body = buildQuoteRequest({ prospectId: 'p', packageId: 'x', departureFrom: '14/02', categoryIndex: 0, hotelIndex: 0, rooms: { double: 1 }, children: 1 });
    for (const k of Object.keys(body).filter((k) => k !== 'prospectId')) expect(fields).toContain(k);
    expect(interfaceFields('mobile/quote.core.ts', 'RoomLine').sort()).toEqual(['qty', 'type']);
  });

  it('Devis : la réponse (vue du service) a les champs de la fixture', () => {
    const src = read('mobile/quotes.service.ts');
    for (const k of Object.keys(F2.quote)) expect(src, `quote.${k}`).toMatch(new RegExp(`\\b${k}:`));
  });

  it('Fiche dossier : participants est un nombre, paiements dans finance', () => {
    const src = read('mobile/dossiers.service.ts');
    expect(src).toContain('participants: participantsOf(d).length');
    expect(typeof F.dossierDetail.reservation.participants).toBe('number');
    expect(src).toContain('payments: paymentsView(row.data)');
    expect(F.finance.payments?.[0]).toHaveProperty('receiptFileId');
  });

  it('Aujourd’hui : types « à traiter », cible { filter: "new" }, réglages lus par l’app', () => {
    const src = read('mobile/today.ts');
    for (const kind of new Set(F.todayAgency.todo.map((i) => i.kind))) expect(src).toContain(`kind: "${kind}"`);
    expect(src).toContain('target: { screen: "dossiers", params: { filter: "new" } }');
    for (const k of Object.keys(F.todayAgency.settings ?? {})) expect(src).toContain(k);
  });

  it('Validations : { tab, tabs, counts, items } et champs des réponses de l’assistant', () => {
    const src = read('mobile/approvals.service.ts');
    expect(src).toContain('return { tab, tabs, counts, items }');
    const reply = F2.approvalsReplies.items[0];
    for (const k of Object.keys(reply)) expect(src, `reply.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
    expect(keysOf(F2.approvalsRequests.items[0])).toEqual(['createdAt', 'id', 'kind', 'payload', 'requestedBy', 'reservationId', 'type']);
  });

  it('Fiche client et accords : noms des accords et des champs', () => {
    const src = read('mobile/clients.service.ts');
    for (const k of CONSENT_KINDS) expect(src).toContain(k.field);
    for (const k of Object.keys(F2.clientDetail)) expect(src, `client.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
    expect(read('mobile/clients.service.ts')).toMatch(/whatsapp_utility/);
  });

  it('Pilotage : mine (conseiller), agency + treasury + team (gérant), treasury (comptable)', () => {
    const src = read('mobile/overview.service.ts');
    expect(src).toContain('scope: "me", mine:');
    expect(src).toContain('treasury: { collected: stats(all).collected, byMethod, receivables: receivables(all) }');
    for (const k of Object.keys(F2.kpisAdmin.agency!)) expect(src, `agency.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
    for (const k of Object.keys(F2.kpisAgent.mine!)) expect(src, `mine.${k}`).toMatch(new RegExp(`\\b${k}\\b`));
  });

  it('Routes : chaque appel de l’app existe dans le contrôleur mobile', () => {
    const src = read('mobile/mobile.controller.ts');
    for (const route of ['today', 'pipeline/counts', 'dossiers/:id/documents', 'dossiers/:id/travelers/:travelerId', 'dossiers/:id/validation/remind', 'travelers/:dossierId/:travelerId/reveal', 'travelers/:dossierId/:travelerId/request', 'prospects/:id', 'departures/:packageId/:from/close', 'approvals/:kind/:id', 'clients/:id/consents/:kind', 'kpis', ':id/payments', ':id/change', ':id/cancel', ':id/discount', ':id/send']) {
      expect(src, route).toContain(`"${route}"`);
    }
  });
});
