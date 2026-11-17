import { describe, expect, it } from 'vitest';
import * as F2 from '@/api/fixtures2';
import { allowedTemplates, conversationStatus, filterConversations, needsAnswer, windowState } from '@/lib/chat';
import { cancelLines, canSendMarketing, changeDisplay, CONSENT_KINDS, decisionRules, discountMath, swipeDecision, withdraw } from '@/lib/decisions';
import { addMonths, cleanPassportNumber, maskPassport, passportCrop, passportIssue } from '@/lib/passport';
import { buildQuoteRequest, departureIso, paxOf, quoteOptionsFromDocument, quoteProblem, type QuoteState } from '@/lib/quote';
import { prospectInput } from '@/features/prospects/NewProspectScreen';
import { callbackPresets } from '@/features/prospects/ProspectScreen';
import { travelerUpdate } from '@/features/travelers/TravelerScreen';
import { attachKey, documentsByFamily } from '@/features/dossiers/DossierTabs2';
import { hotelNames } from '@/features/dossiers/DossierScreen';
import { withSignature } from '@/features/profile/ProfileExtras';

const today = new Date(2026, 10, 17, 10, 0);

describe('U-QUOTE-01 · construction de la demande de devis', () => {
  const options = quoteOptionsFromDocument(F2.packageDocument, today);
  it('lit le document du catalogue : départs dans l’ordre, fermés signalés, formules et hôtels', () => {
    expect(options.packageId).toBe('pkg-thai');
    expect(options.title).toBe('Grand Tour de Thaïlande');
    expect(options.departures.map((d) => [d.from, d.iso, d.closed])).toEqual([
      ['14/02', '2027-02-14', false],
      ['21/02', '2027-02-21', false],
      ['07/03', '2027-03-07', true],
    ]);
    expect(options.categories.map((c) => c.label)).toEqual(['Confort 4★', 'Premium 5★']);
    expect(options.categories[1].hotels[0]).toEqual({ index: 0, name: 'Banyan Tree Phuket' });
  });
  it('JJ/MM → prochaine occurrence ; ISO gardé', () => {
    expect(departureIso('25/11', today)).toBe('2026-11-25');
    expect(departureIso('14/02', today)).toBe('2027-02-14');
    expect(departureIso('2027-01-18', today)).toBe('2027-01-18');
    expect(departureIso('n’importe', today)).toBeNull();
  });
  const state: QuoteState = { prospectId: 'pr-leila', packageId: 'pkg-thai', departureFrom: '14/02', categoryIndex: 1, hotelIndex: 0, rooms: { double: 1, single: 0 }, children: 2 };
  it('corps de POST /v1/quotes : formule et hôtel par index, chambres { type, qty }, enfants', () => {
    expect(buildQuoteRequest(state)).toEqual({ prospectId: 'pr-leila', packageId: 'pkg-thai', departureFrom: '14/02', category: 1, hotels: [0], rooms: [{ type: 'double', qty: 1 }], children: 2 });
  });
  it('sans prospect ni formule : champs omis', () => {
    expect(buildQuoteRequest({ ...state, prospectId: null, categoryIndex: null, hotelIndex: null })).toEqual({ packageId: 'pkg-thai', departureFrom: '14/02', rooms: [{ type: 'double', qty: 1 }], children: 2 });
  });
  it('voyageurs déduits des chambres', () => {
    expect(paxOf({ double: 1 }, 2)).toBe(4);
    expect(paxOf({ triple: 1, single: 1 })).toBe(4);
    expect(paxOf({})).toBe(0);
  });
  it('ce qui empêche de demander le prix', () => {
    expect(quoteProblem(state, options)).toBeNull();
    expect(quoteProblem({ ...state, departureFrom: null }, options)).toBe('departure');
    expect(quoteProblem({ ...state, departureFrom: '07/03' }, options)).toBe('closed');
    expect(quoteProblem({ ...state, rooms: {} }, options)).toBe('rooms');
  });
});

describe('U-MSG-01 · fenêtre WhatsApp de 24 h', () => {
  const now = new Date('2026-11-17T12:00:00.000Z');
  it('ouverte jusqu’à 24 h après le dernier message du client', () => {
    expect(windowState({ channel: 'whatsapp', cswExpiresAt: '2026-11-18T09:28:00.000Z' }, now)).toMatchObject({ open: true, minutesLeft: 1288 });
    expect(windowState({ channel: 'whatsapp', lastInboundAt: '2026-11-16T13:00:00.000Z' }, now)).toMatchObject({ open: true, minutesLeft: 60 });
    expect(windowState({ channel: 'whatsapp', lastInboundAt: '2026-11-16T11:59:00.000Z' }, now).open).toBe(false);
  });
  it('le chat du site n’a pas de fenêtre', () => {
    expect(windowState({ channel: 'web' }, now).open).toBe(true);
  });
  it('sans date : le drapeau du serveur', () => {
    expect(windowState({ channel: 'whatsapp', windowOpen: false }, now).open).toBe(false);
  });
  it('modèles : approuvés seulement, marketing avec accord (U-CONS-01)', () => {
    expect(allowedTemplates(F2.chatOverview.templates, { marketingStatus: 'unknown', utilityOptIn: true }).map((x) => x.name)).toEqual(['suivi_dossier']);
    expect(allowedTemplates(F2.chatOverview.templates, { marketingStatus: 'opted_in', utilityOptIn: true }).map((x) => x.name)).toEqual(['suivi_dossier', 'offre_omra']);
    expect(allowedTemplates(F2.chatOverview.templates, { marketingStatus: 'opted_out', utilityOptIn: false })).toEqual([]);
  });
  it('filtres « à répondre / à moi / toutes » et statut de la ligne', () => {
    expect(filterConversations(F2.conversations, 'toAnswer', 'u-imane').map((c) => c.id)).toEqual(['conv-youssef', 'conv-hind']);
    expect(filterConversations(F2.conversations, 'mine', 'u-imane').map((c) => c.id)).toEqual(['conv-hind', 'conv-karim']);
    expect(filterConversations(F2.conversations, 'all', null)).toHaveLength(3);
    expect(F2.conversations.map(needsAnswer)).toEqual([true, true, false]);
    expect(F2.conversations.map((c) => conversationStatus(c, now))).toEqual(['suggestion', 'handoff', 'closedWindow']);
  });
});

describe('U-APPR-01 · glissement → décision', () => {
  it('vers la fin envoie, vers le début rejette, un petit geste ne fait rien', () => {
    expect(swipeDecision(200, 0, 390)).toBe('approve');
    expect(swipeDecision(-200, 0, 390)).toBe('reject');
    expect(swipeDecision(50, 1.2, 390)).toBe('approve');
    expect(swipeDecision(-50, -1.2, 390)).toBe('reject');
    expect(swipeDecision(60, 0.1, 390)).toBeNull();
  });
  it('en arabe le sens s’inverse', () => {
    expect(swipeDecision(-200, 0, 390, true)).toBe('approve');
    expect(swipeDecision(200, 0, 390, true)).toBe('reject');
  });
  it('règles : modifier seulement une réponse ; refuser un post demande un motif', () => {
    expect(decisionRules({ kind: 'reply' })).toEqual({ canEdit: true, reasonRequired: false, canSwipe: true });
    expect(decisionRules({ kind: 'post' })).toEqual({ canEdit: false, reasonRequired: true, canSwipe: false });
    expect(decisionRules({ kind: 'request' }).canEdit).toBe(false);
  });
});

describe('U-CHG-01 · écart d’une modification (aperçu serveur)', () => {
  it('ancien, nouveau, écart et reste après', () => {
    expect(changeDisplay(F2.changePreview, 4000)).toEqual({ before: 13980, after: 15480, delta: 1500, sign: 'up', paid: 4000, remainingAfter: 11480 });
    expect(changeDisplay({ ...F2.changePreview, after: { total: 12000, lines: [] }, delta: -1980 }, 4000).sign).toBe('down');
  });
});

describe('U-CXL-01 · affichage de l’annulation', () => {
  it('lignes selon la forme : remboursement, avoir, partiel', () => {
    expect(cancelLines(F2.cancelPreview).map((l) => l.key)).toEqual(['paid', 'fee', 'refund']);
    expect(cancelLines({ ...F2.cancelPreview, settlement: 'credit' }).map((l) => l.key)).toEqual(['paid', 'fee', 'credit']);
    expect(cancelLines({ ...F2.cancelPreview, settlement: 'partial' }).map((l) => l.key)).toEqual(['paid', 'fee', 'refund', 'credit']);
    expect(cancelLines(F2.cancelPreview).find((l) => l.key === 'fee')).toMatchObject({ amount: 4194, negative: true });
  });
});

describe('U-DISC-01 · plafond de remise par rôle', () => {
  it('montant ou pourcentage, sur le total', () => {
    expect(discountMath({ mode: 'amount', value: 1000, total: 13980, ceiling: 5 })).toMatchObject({ amount: 1000, percent: 7.15, newTotal: 12980, overCeiling: true, valid: true });
    expect(discountMath({ mode: 'percent', value: 5, total: 13980, ceiling: 5 })).toMatchObject({ amount: 699, percent: 5, overCeiling: false });
  });
  it('le gérant n’a pas de plafond ; la comptable a 0 %', () => {
    expect(discountMath({ mode: 'percent', value: 30, total: 1000, ceiling: null }).overCeiling).toBe(false);
    expect(discountMath({ mode: 'amount', value: 1, total: 1000, ceiling: 0 }).overCeiling).toBe(true);
  });
  it('invalide : nul, négatif, au-delà du total', () => {
    expect(discountMath({ mode: 'amount', value: 0, total: 1000, ceiling: 5 }).valid).toBe(false);
    expect(discountMath({ mode: 'amount', value: 2000, total: 1000, ceiling: 5 }).valid).toBe(false);
  });
});

describe('U-CONS-01 · un retrait bloque les envois marketing', () => {
  const c = F2.clientDetail.consents;
  it('marketing permis seulement avec un accord', () => {
    expect(canSendMarketing(c, 'whatsapp')).toBe(false);
    expect(canSendMarketing(c, 'email')).toBe(true);
    expect(canSendMarketing(null, 'email')).toBe(false);
  });
  it('retirer l’accord e-mail bloque l’e-mail', () => {
    const after = withdraw(c, 'email_marketing', '2026-11-17T12:00:00.000Z');
    expect(canSendMarketing(after, 'email')).toBe(false);
    expect(after.emailMarketing.withdrawnAt).toBe('2026-11-17T12:00:00.000Z');
    expect(withdraw(c, 'whatsapp_utility', 'x').whatsappUtility.granted).toBe(false);
  });
  it('les trois accords de la loi 09-08 (noms de l’API)', () => {
    expect(CONSENT_KINDS.map((k) => k.kind)).toEqual(['whatsapp_utility', 'whatsapp_marketing', 'email_marketing']);
  });
});

describe('U-PASS-01 / U-PASS-02 · passeport', () => {
  it('valable 6 mois après le retour', () => {
    expect(passportIssue({ number: 'VX1234542', expiry: '2031-03-01', travelEnd: '2026-12-12', today: '2026-11-17' })).toBeNull();
    expect(passportIssue({ number: 'VX1234542', expiry: '2027-05-01', travelEnd: '2026-12-12', today: '2026-11-17' })).toBe('too_short');
    expect(passportIssue({ number: 'VX1234542', expiry: '2026-10-01', travelEnd: '2026-12-12', today: '2026-11-17' })).toBe('expired');
    expect(passportIssue({ number: '', expiry: '2031-03-01', travelEnd: null, today: '2026-11-17' })).toBe('missing');
  });
  it('ajout de mois en fin de mois', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-12-12', 6)).toBe('2027-06-12');
  });
  it('masquage et saisie', () => {
    expect(maskPassport('vx 1234542')).toBe('VX•••••42');
    expect(cleanPassportNumber(' ab-12 34 ')).toBe('AB1234');
    expect(maskPassport(null)).toBeNull();
  });
  it('recadrage centré au format de la page du passeport', () => {
    const c = passportCrop(4000, 3000);
    expect(c.width / c.height).toBeCloseTo(125 / 88, 1);
    expect(c.originX).toBeGreaterThan(0);
    expect(c.originX * 2 + c.width).toBeLessThanOrEqual(4001);
  });
});

describe('formulaires du lot 2', () => {
  it('nouveau prospect : nom, et téléphone ou e-mail', () => {
    const base = { name: 'Leïla', phone: '', email: '', destination: '', dates: '', pax: 2, budget: '', message: '' };
    expect(prospectInput({ ...base, name: ' ' })).toEqual({ ok: false, error: 'name' });
    expect(prospectInput(base)).toEqual({ ok: false, error: 'contact' });
    const ok = prospectInput({ ...base, phone: '06 61 23 45 67', destination: 'Thaïlande' });
    expect(ok).toEqual({ ok: true, body: { name: 'Leïla', phone: '+212661234567', email: null, destination: 'Thaïlande', dates: null, pax: 2, budget: null, message: null } });
    expect(prospectInput({ ...base, email: 'L@X.MA' })).toMatchObject({ ok: true, body: { email: 'l@x.ma' } });
  });
  it('voyageur : dates AAAA-MM-JJ, numéro nettoyé, seulement ce qui est saisi', () => {
    expect(travelerUpdate({ fullName: 'Karim Benali', type: 'adult', birthDate: '12/04/1990', phone: '', passportNumber: '', passportExpiry: '' })).toEqual({ ok: false, error: 'date' });
    expect(travelerUpdate({ fullName: 'Karim Benali', type: 'adult', birthDate: '', phone: '', passportNumber: 'vx 99', passportExpiry: '2031-01-01' })).toEqual({ ok: true, body: { type: 'adult', fullName: 'Karim Benali', passportNumber: 'VX99', passportExpiry: '2031-01-01' } });
  });
  it('rappels proposés', () => {
    expect(callbackPresets(new Date(2026, 10, 17, 10, 0)).map((c) => c.key)).toEqual(['in1h', 'tonight', 'tomorrow']);
    expect(callbackPresets(new Date(2026, 10, 17, 20, 0)).map((c) => c.key)).toEqual(['in1h', 'tomorrow']);
  });
  it('documents par famille (U-DOC-01) et clés d’ajout de l’API', () => {
    expect(documentsByFamily(F2.documents).map((g) => [g.family, g.items.length])).toEqual([
      ['agency', 3],
      ['client', 3],
      ['trip', 2],
    ]);
    expect(attachKey({ key: 'passport:t2' })).toBe('passport:t2');
    expect(attachKey({ key: 'tickets' })).toBe('tickets');
    expect(attachKey({ key: 'facture' })).toBe('other');
  });
  it('hôtels du dossier (lignes JSON de l’API)', () => {
    expect(hotelNames([{ hotelId: 'h', name: 'Golden Age 5★' }, { name: 'Sofitel' }])).toBe('Golden Age 5★ → Sofitel');
    expect(hotelNames('Hôtel X')).toBe('Hôtel X');
    expect(hotelNames(null)).toBeNull();
  });
  it('signature fusionnée dans les préférences du compte', () => {
    expect(withSignature({ favorites: ['a'] }, ' Saad — FMT ')).toEqual({ favorites: ['a'], messageSignature: 'Saad — FMT' });
  });
});
