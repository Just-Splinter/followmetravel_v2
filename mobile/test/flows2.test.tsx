import { beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import * as F from '@/api/fixtures';
import * as F2 from '@/api/fixtures2';
import { setLocale } from '@/lib/i18n';
import { ProspectScreen } from '@/features/prospects/ProspectScreen';
import { NewProspectScreen } from '@/features/prospects/NewProspectScreen';
import { QuoteScreen } from '@/features/prospects/QuoteScreen';
import { ConversationScreen, MessagesTab } from '@/features/messages/MessagesScreens';
import { ApprovalsScreen } from '@/features/approvals/ApprovalsScreen';
import { ClientScreen } from '@/features/clients/ClientScreen';
import { CancelScreen, ChangeScreen, DiscountScreen, ValidationScreen } from '@/features/changes/ChangeScreens';
import { TravelerScreen } from '@/features/travelers/TravelerScreen';
import { DossierScreen } from '@/features/dossiers/DossierScreen';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { calls, fail, flush, fullApi, has, mockApi, one, press, render, signInAs, text, type, type Call } from './harness';
import { nav } from './stubs/navigation';
import { toastsNow } from '@/components/Sheet';
import { linkingCalls } from './stubs/react-native';

const D = { id: F.DOSSIER_ID };
const posted = (path: string) => calls.filter((c) => c.path === path && c.method !== 'GET');
/** The discount preview waits 300 ms after typing before asking the server. */
const debounce = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 350));
  });
  await flush();
};

beforeEach(() => setLocale('fr'));

describe('Devis (M4, E-05)', () => {
  it('calcule le prix côté serveur puis envoie sur WhatsApp', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<QuoteScreen />, { prospectId: 'pr-leila', packageId: 'pkg-thai', clientName: 'Leïla Mansouri', phone: '+212661234567' });
    await press(r, 'quote.room.double.plus');
    await press(r, 'quote.children.plus');
    await press(r, 'quote.footer.compute');
    expect(posted('/v1/quotes')[0].body).toEqual({ prospectId: 'pr-leila', packageId: 'pkg-thai', departureFrom: '14/02', category: 0, hotels: [0], rooms: [{ type: 'double', qty: 2 }], children: 1 });
    expect(text(r)).toContain(`59 800 DH`);
    await press(r, 'quote.footer.whatsapp');
    expect(posted('/v1/quotes/q-1/send')[0].body).toEqual({ channel: 'whatsapp', phone: '+212661234567' });
    await press(r, 'quote.footer.pdf');
    expect(linkingCalls.at(-1)).toBe(F2.quote.pdfUrl);
  });
  it('fenêtre WhatsApp fermée : propose l’e-mail ou un modèle', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/quotes/q-1/send': fail(409, { type: 'wa_window_closed', code: 'wa_window_closed' }) });
    const r = await render(<QuoteScreen />, { prospectId: 'pr-leila', packageId: 'pkg-thai' });
    await press(r, 'quote.footer.compute');
    await press(r, 'quote.footer.whatsapp');
    expect(text(r)).toContain('Fenêtre WhatsApp de 24 h fermée');
    // The inline line can sit behind the footer: the error is also toasted, as an error.
    const last = toastsNow().at(-1)!;
    expect(last.tone).toBe('error');
    expect(last.message).toContain('Fenêtre WhatsApp de 24 h fermée');
  });
  it('modifier une option après le calcul demande un nouveau prix', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<QuoteScreen />, { packageId: 'pkg-thai' });
    await press(r, 'quote.footer.compute');
    expect(has(r, 'quote.result')).toBe(true);
    await press(r, 'quote.departure.21/02');
    expect(has(r, 'quote.result')).toBe(false);
    expect(has(r, 'quote.footer.compute')).toBe(true);
  });
});

describe('Prospect (M4)', () => {
  it('perdu avec une raison, confirmé dans l’écran', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'PATCH /v1/mobile/prospects/pr-leila': { ...F2.prospectFull, lost: { reason: 'prix' } }, 'POST /v1/mobile/prospects/pr-leila/opened': {} });
    const r = await render(<ProspectScreen />, { id: 'pr-leila' });
    await press(r, 'prospect.footer.lost');
    await press(r, 'prospect.lostReason.prix');
    await press(r, 'prospect.lostConfirm.confirm');
    expect(posted('/v1/mobile/prospects/pr-leila')[0].body).toEqual({ lost: { reason: 'prix' } });
  });
  it('note et attribution à soi', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'PATCH /v1/mobile/prospects/pr-leila': F2.prospectFull, 'POST /v1/mobile/prospects/pr-leila/opened': {} });
    const r = await render(<ProspectScreen />, { id: 'pr-leila' });
    await type(r, 'prospect.note.input', 'Rappeler après 18 h');
    await press(r, 'prospect.note.save');
    await press(r, 'prospect.assign.me');
    expect(posted('/v1/mobile/prospects/pr-leila').map((c) => c.body)).toEqual([{ notes: 'Rappeler après 18 h' }, { assignedTo: 'u-imane' }]);
  });
  it('« Créer le devis » ouvre le devis du voyage suggéré', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/prospects/pr-leila/opened': {} });
    const r = await render(<ProspectScreen />, { id: 'pr-leila' });
    await press(r, 'prospect.footer.quote');
    expect(nav.calls.at(-1)).toEqual(['navigate', 'Quote', { prospectId: 'pr-leila', packageId: 'pkg-thai', clientName: 'Leïla Mansouri', phone: '+212661234567', email: 'leila.m@example.ma' }]);
  });
  it('nouveau prospect : création puis fiche', async () => {
    await signInAs('agent');
    mockApi({ 'POST /v1/mobile/prospects': { ...F2.prospectFull, id: 'pr-new' } });
    const r = await render(<NewProspectScreen />);
    await press(r, 'newProspect.footer.save');
    expect(has(r, 'newProspect.error')).toBe(true);
    await type(r, 'newProspect.name.input', 'Leïla Mansouri');
    await type(r, 'newProspect.phone.input', '0661234567');
    await press(r, 'newProspect.footer.save');
    expect(posted('/v1/mobile/prospects')[0].body).toMatchObject({ name: 'Leïla Mansouri', phone: '+212661234567', pax: 2 });
    expect(nav.calls.at(-1)).toEqual(['dispatch', { type: 'REPLACE', payload: { name: 'Prospect', params: { id: 'pr-new' } } }]);
  });
});

describe('Messages (M11, E-16)', () => {
  it('filtre « à répondre » puis ouvre la conversation', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<MessagesTab />);
    expect(has(r, 'messages.row.conv-karim')).toBe(false);
    await press(r, 'messages.filter.all');
    expect(has(r, 'messages.row.conv-karim')).toBe(true);
    await press(r, 'messages.row.conv-youssef');
    expect(nav.calls.at(-1)).toEqual(['navigate', 'Conversation', { id: 'conv-youssef' }]);
  });
  it('dans la fenêtre : envoi libre ; suggestion modifiée puis envoyée', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/conversations/conv-youssef/messages': { message: { id: 'm', status: 'sent' } }, 'POST /v1/agent-runs/run-1/approve': {} });
    const r = await render(<ConversationScreen />, { id: 'conv-youssef' });
    expect(has(r, 'conversation.window.open')).toBe(true);
    await type(r, 'conversation.composer.input', 'Bonjour Youssef');
    await press(r, 'conversation.composer.send');
    expect(posted('/v1/conversations/conv-youssef/messages')[0].body).toEqual({ text: 'Bonjour Youssef' });
    await press(r, 'conversation.suggestion.edit');
    await type(r, 'conversation.suggestion.input', 'Version corrigée');
    await press(r, 'conversation.suggestion.send');
    expect(posted('/v1/agent-runs/run-1/approve')[0].body).toEqual({ text: 'Version corrigée' });
  });
  it('hors fenêtre : seulement des modèles autorisés (pas de marketing sans accord)', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/conversations/conv-karim/template': { message: { id: 't' } } });
    const r = await render(<ConversationScreen />, { id: 'conv-karim' });
    expect(has(r, 'conversation.window.closed')).toBe(true);
    expect(has(r, 'conversation.composer.input')).toBe(false);
    await press(r, 'conversation.composer.template');
    expect(has(r, 'conversation.template.suivi_dossier')).toBe(true);
    expect(has(r, 'conversation.template.offre_omra')).toBe(false);
    await press(r, 'conversation.template.suivi_dossier');
    expect(posted('/v1/conversations/conv-karim/template')[0].body).toEqual({ name: 'suivi_dossier', language: 'fr' });
  });
  it('prendre la main', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<ConversationScreen />, { id: 'conv-youssef' });
    await press(r, 'conversation.header.takeover');
    expect(posted('/v1/conversations/conv-youssef').map((c) => c.body)).toContainEqual({ action: 'takeover' });
  });
});

describe('À valider (M11, E-12, E-16)', () => {
  it('envoyer une réponse de l’assistant', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/approvals/reply/run-1': { id: 'run-1', kind: 'reply', status: 'approved' } });
    const r = await render(<ApprovalsScreen />);
    await press(r, 'approvals.action.approve');
    expect(posted('/v1/mobile/approvals/reply/run-1')[0].body).toEqual({ decision: 'approve' });
  });
  it('glisser vers la fin envoie', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/approvals/reply/run-1': {} });
    const r = await render(<ApprovalsScreen />);
    const card = one(r, 'approvals.card.run-1');
    const handlers = (card.props.__handlers ?? {}) as { onPanResponderRelease?: (e: unknown, g: { dx: number; vx: number }) => void };
    await act(async () => handlers.onPanResponderRelease?.({}, { dx: 300, vx: 1 }));
    await flush();
    expect(posted('/v1/mobile/approvals/reply/run-1')[0]?.body).toEqual({ decision: 'approve' });
  });
  it('modifier puis envoyer (decision edit)', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), 'POST /v1/mobile/approvals/reply/run-1': {} });
    const r = await render(<ApprovalsScreen />);
    await press(r, 'approvals.action.edit');
    await type(r, 'approvals.edit.input', 'Texte revu');
    await press(r, 'approvals.action.approve');
    expect(posted('/v1/mobile/approvals/reply/run-1')[0].body).toEqual({ decision: 'edit', text: 'Texte revu' });
  });
  it('refuser un post exige un motif ; demandes de remise pour le gérant', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'GET /v1/mobile/approvals': (c: Call) => (c.url.includes('tab=posts') ? F2.approvalsPosts : c.url.includes('tab=requests') ? F2.approvalsRequests : F2.approvalsReplies), 'POST /v1/mobile/approvals/post/post-1': {}, 'POST /v1/mobile/approvals/request/req-1': {} });
    const r = await render(<ApprovalsScreen />);
    await press(r, 'approvals.tab.posts');
    await press(r, 'approvals.action.reject');
    await press(r, 'approvals.reject.confirm');
    expect(posted('/v1/mobile/approvals/post/post-1')).toHaveLength(0);
    await type(r, 'approvals.reject.reason', 'Photo floue');
    await press(r, 'approvals.reject.confirm');
    expect(posted('/v1/mobile/approvals/post/post-1')[0].body).toEqual({ decision: 'reject', text: 'Photo floue' });
    await press(r, 'approvals.tab.requests');
    expect(text(r)).toContain('Remise de 8 %');
    await press(r, 'approvals.action.approve');
    expect(posted('/v1/mobile/approvals/request/req-1')[0].body).toEqual({ decision: 'approve' });
  });
});

describe('Fiche client (M14, E-19)', () => {
  it('retirer l’accord e-mail : confirmé, envoyé, plus d’offres', async () => {
    await signInAs('agent');
    const after = { ...F2.clientDetail.consents, emailMarketing: { ...F2.clientDetail.consents.emailMarketing, granted: false, withdrawnAt: '2026-11-17T12:00:00.000Z' } };
    mockApi({ ...fullApi('agent'), 'DELETE /v1/mobile/clients/c-nadia/consents/email_marketing': { kind: 'email_marketing', withdrawnAt: '2026-11-17T12:00:00.000Z', consents: after } });
    const r = await render(<ClientScreen />, { id: 'c-nadia' });
    expect(has(r, 'client.marketingBlocked')).toBe(false);
    await press(r, 'client.consent.email_marketing.withdraw');
    await press(r, 'client.withdraw.confirm');
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/mobile/clients/c-nadia/consents/email_marketing')).toBe(true);
    expect(has(r, 'client.marketingBlocked')).toBe(true);
    expect(has(r, 'client.consent.email_marketing.withdraw')).toBe(false);
  });
});

describe('Modifier, annuler, remise (M7, E-10, E-11, E-12)', () => {
  it('modifier la date : aperçu serveur puis enregistrement', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`GET /v1/collections/products/documents/pkg-istanbul`]: { ...F2.packageDocument, $id: 'pkg-istanbul', data: JSON.stringify({ departureDates: [{ from: '05/12' }, { from: '12/12' }], hotelCategories: [] }) } });
    const r = await render(<ChangeScreen />, D);
    await press(r, 'change.departure.12/12');
    await act(async () => new Promise((res) => setTimeout(res, 350)));
    await flush();
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/change`)[0].body).toEqual({ dryRun: true, dateFrom: '12/12' });
    expect(text(r)).toContain(`+ 1 500 DH`);
    await press(r, 'change.footer.save');
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/change`).at(-1)!.body).toEqual({ dryRun: false, dateFrom: '12/12' });
  });
  it('annulation : raison, aperçu des frais, seconde confirmation ; un conseiller crée une demande', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/cancel`]: (c: Call) => ((c.body as { dryRun?: boolean }).dryRun === false ? { ...F2.cancelPreview, dryRun: false, applied: false, request: { id: 'req-9', status: 'pending' } } : F2.cancelPreview) });
    const r = await render(<CancelScreen />, D);
    expect(text(r)).toContain('18 jours avant le départ · frais de 30 %');
    await press(r, 'cancel.footer.confirm');
    expect(has(r, 'cancel.confirm')).toBe(false);
    await press(r, 'cancel.reason.visa');
    await press(r, 'cancel.footer.confirm');
    await press(r, 'cancel.confirm.confirm');
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/cancel`).at(-1)!.body).toEqual({ dryRun: false, reason: 'Visa refusé', settlement: 'refund' });
    expect(nav.calls.at(-1)).toEqual(['goBack']);
  });
  it('remise au-delà du plafond du conseiller : « Demander la validation »', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/discount`]: (c: { body: unknown }) => ((c.body as { dryRun?: boolean }).dryRun ? F2.discountPreviewOver : F2.discountRequested) });
    const r = await render(<DiscountScreen />, D);
    await type(r, 'discount.value.input', '1000');
    await debounce();
    // The server's preview (dryRun), not a local estimate.
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/discount`)[0].body).toEqual({ dryRun: true, amount: 1000 });
    expect(text(r)).toContain('12 980 DH');
    expect(text(r)).toContain('validation du gérant nécessaire');
    expect(one(r, 'discount.footer.submit').props.accessibilityLabel).toBe('Demander la validation');
    await press(r, 'discount.footer.submit');
    expect(text(r)).toContain('Choisissez une raison.');
    await press(r, 'discount.reason.loyalty');
    await press(r, 'discount.footer.submit');
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/discount`).at(-1)!.body).toEqual({ amount: 1000, reason: 'Fidélité' });
  });
  it('remise interdite au rôle : bouton désactivé, explication', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/discount`]: { ...F2.discountPreviewOk, ceiling: 0, action: 'forbidden' } });
    const r = await render(<DiscountScreen />, D);
    await press(r, 'discount.mode.percent');
    await type(r, 'discount.value.input', '3');
    await debounce();
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/discount`)[0].body).toEqual({ dryRun: true, percent: 3 });
    expect(one(r, 'discount.footer.submit').props.accessibilityState?.disabled).toBe(true);
    expect(text(r)).toContain('Remise non autorisée pour votre rôle.');
  });
  it('annulation : grille complète du barème, palier appliqué en évidence', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<CancelScreen />, D);
    expect(has(r, 'cancel.tiers')).toBe(true);
    expect(has(r, 'cancel.tiers.15.applied')).toBe(true);
    expect(has(r, 'cancel.tiers.30')).toBe(true);
    expect(text(r)).toContain('À J-30 et plus : 10 % de frais');
    expect(text(r)).toContain('Barème d’annulation de l’agence.');
  });
  it('validation client : relance par e-mail', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`POST /v1/mobile/dossiers/${F.DOSSIER_ID}/validation/remind`]: { channel: 'email', sent: true, to: null } });
    const r = await render(<ValidationScreen />, D);
    await press(r, 'validation.remind.email');
    expect(posted(`/v1/mobile/dossiers/${F.DOSSIER_ID}/validation/remind`)[0].body).toEqual({ channel: 'email' });
  });
});

describe('Fiche dossier : confirmer, voyageurs, documents (M5, E-06, E-07)', () => {
  it('« Confirmer » une réservation en attente, avec confirmation', async () => {
    await signInAs('admin');
    const pending = { ...F.dossierDetail, reservation: { ...F.dossierDetail.reservation, status: 'pending' } };
    mockApi({ ...fullApi('admin'), [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: pending, [`POST /v1/mobile/dossiers/${F.DOSSIER_ID}/confirm`]: { id: F.DOSSIER_ID, status: 'confirmed', confirmedAt: '2026-11-18T09:00:00.000Z', finance: F.finance } });
    const r = await render(<DossierScreen />, D);
    await press(r, 'dossier.footer.confirm');
    await press(r, 'dossier.confirm.confirm');
    expect(posted(`/v1/mobile/dossiers/${F.DOSSIER_ID}/confirm`)).toHaveLength(1);
    expect(toastsNow().map((x) => x.message)).toContain('Réservation confirmée');
  });
  it('« Confirmer » déjà fait ailleurs : 409 already_confirmed expliqué', async () => {
    await signInAs('agent');
    const pending = { ...F.dossierDetail, reservation: { ...F.dossierDetail.reservation, status: 'pending' } };
    mockApi({ ...fullApi('agent'), [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: pending, [`POST /v1/mobile/dossiers/${F.DOSSIER_ID}/confirm`]: fail(409, { type: 'conflict', code: 'already_confirmed' }) });
    const r = await render(<DossierScreen />, D);
    await press(r, 'dossier.footer.confirm');
    await press(r, 'dossier.confirm.confirm');
    expect(toastsNow().map((x) => x.message)).toContain('Ce dossier est déjà confirmé.');
  });
  it('fiche client depuis le dossier (clientId) ; signalement Omra affiché', async () => {
    await signInAs('agent');
    const flagged = { ...F.dossierDetail, omraAlert: { kind: 'visa_refused', travelerId: 't1', at: '2026-11-17T12:00:00.000Z', by: 'u-imane' } };
    mockApi({ ...fullApi('agent'), [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: flagged });
    const r = await render(<DossierScreen />, D);
    expect(has(r, 'dossier.omraAlert')).toBe(true);
    expect(text(r)).toContain('Visa Omra refusé');
    nav.calls.length = 0;
    await press(r, 'dossier.action.client');
    expect(nav.calls).toContainEqual(['navigate', 'Client', { id: 'c-nadia' }]);
  });
  it('sans fiche client ni signalement : rien de plus', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: { ...F.dossierDetail, clientId: null } });
    const r = await render(<DossierScreen />, D);
    expect(has(r, 'dossier.action.client')).toBe(false);
    expect(has(r, 'dossier.omraAlert')).toBe(false);
  });
  it('la comptable ne voit pas « Confirmer » ni les actions de modification', async () => {
    await signInAs('accounting' as 'admin');
    const pending = { ...F.dossierDetail, reservation: { ...F.dossierDetail.reservation, status: 'pending' } };
    mockApi({ ...fullApi('admin'), [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: pending });
    const r = await render(<DossierScreen />, D);
    expect(has(r, 'dossier.footer.confirm')).toBe(false);
    expect(has(r, 'dossier.action.discount')).toBe(false);
  });
  it('voir le numéro de passeport (journalisé) et demander au client', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`POST /v1/mobile/travelers/${F.DOSSIER_ID}/t1/reveal`]: { travelerId: 't1', fullName: 'Nadia Benali', passportNumber: 'VX1234542', passportExpiry: '2031-03-01' }, [`POST /v1/mobile/travelers/${F.DOSSIER_ID}/t2/request`]: { url: 'https://x', channel: 'whatsapp', sent: true } });
    const r = await render(<DossierScreen />, D);
    await press(r, 'dossier.tab.travelers');
    await press(r, 'dossier.traveler.t1.reveal');
    expect(text(r)).toContain('VX1234542');
    await press(r, 'dossier.traveler.t2.request');
    await press(r, 'dossier.request.whatsapp');
    expect(posted(`/v1/mobile/travelers/${F.DOSSIER_ID}/t2/request`)[0].body).toEqual({ channel: 'whatsapp' });
  });
  it('envoyer le carnet après confirmation', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/send-documents`]: { sent: true } });
    const r = await render(<DossierScreen />, D);
    await press(r, 'dossier.tab.documents');
    await press(r, 'documents.sendPack');
    await press(r, 'documents.pack.confirm');
    expect(posted(`/v1/reservations/${F.DOSSIER_ID}/send-documents`)).toHaveLength(1);
  });
  it('voyageur : date mal saisie refusée, puis enregistrement', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`PUT /v1/mobile/dossiers/${F.DOSSIER_ID}/travelers/t2`]: {} });
    const r = await render(<TravelerScreen />, { dossierId: F.DOSSIER_ID, travelerId: 't2' });
    await type(r, 'traveler.passportNumber.input', 'vx 99 88 77');
    await type(r, 'traveler.passportExpiry.input', '03/2031');
    await press(r, 'traveler.footer.save');
    expect(has(r, 'traveler.problem')).toBe(true);
    await type(r, 'traveler.passportExpiry.input', '2031-03-01');
    expect(text(r)).toContain('Valable pour ce voyage');
    await press(r, 'traveler.footer.save');
    expect(posted(`/v1/mobile/dossiers/${F.DOSSIER_ID}/travelers/t2`)[0].body).toEqual({ type: 'adult', fullName: 'Karim Benali', passportNumber: 'VX998877', passportExpiry: '2031-03-01' });
  });
});

describe('Profil : signature et journal (finitions)', () => {
  it('la signature est fusionnée dans les préférences', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'PATCH /v1/account/prefs': {} });
    const r = await render(<ProfileScreen />);
    expect(has(r, 'profile.journal.a1')).toBe(true);
    await press(r, 'profile.signature.edit');
    await type(r, 'profile.signature.input', 'Saad — FMT');
    await press(r, 'profile.signature.save');
    expect(posted('/v1/account/prefs')[0].body).toEqual({ prefs: { messageSignature: 'Saad — FMT' } });
  });
  it('journal des passeports : le gérant voit tout, le conseiller ses propres consultations', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    let r = await render(<ProfileScreen />);
    expect(text(r)).toContain('Journal d’accès · passeports');
    expect(calls.some((c) => c.method === 'GET' && c.path === '/v1/mobile/audit/passports')).toBe(true);
    await signInAs('agent');
    mockApi(fullApi('agent'));
    r = await render(<ProfileScreen />);
    expect(has(r, 'profile.journal.a1')).toBe(true);
    expect(text(r)).toContain('Mes passeports consultés');
  });
});
