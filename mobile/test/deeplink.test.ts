import { describe, expect, it } from 'vitest';
import { linkSegments, parseDeepLink, routeForNotification, routeForTarget, stateForRoute, TODAY } from '@/lib/deeplink';

const admin = ['admin'];
const agent = ['agent'];
const accounting = ['accounting'];

describe('liens profonds fmtagence://', () => {
  it('routes du contrat', () => {
    expect(parseDeepLink('fmtagence://dossier/res-k4pz', admin)).toEqual({ name: 'Dossier', params: { id: 'res-k4pz' } });
    expect(parseDeepLink('fmtagence://prospect/pr-1', admin)).toEqual({ name: 'Prospect', params: { id: 'pr-1' } });
    expect(parseDeepLink('fmtagence://messages/conv-9', admin)).toEqual({ name: 'Soon', params: { feature: 'messages', conversationId: 'conv-9' } });
    expect(parseDeepLink('fmtagence://approvals', admin)).toEqual({ name: 'Soon', params: { feature: 'approvals' } });
    expect(parseDeepLink('fmtagence://departures/pkg-omra', admin)).toEqual({ name: 'Departure', params: { packageId: 'pkg-omra' } });
    expect(parseDeepLink('fmtagence://today', admin)).toEqual(TODAY);
  });
  it('routes ajoutées par l’app', () => {
    expect(parseDeepLink('fmtagence://departures/pkg-omra/2026-11-25', admin)).toEqual({ name: 'Departure', params: { packageId: 'pkg-omra', from: '2026-11-25' } });
    expect(parseDeepLink('fmtagence://departures', admin)).toEqual({ name: 'Departures' });
    expect(parseDeepLink('fmtagence://notifications', admin)).toEqual({ name: 'Notifications' });
    expect(parseDeepLink('fmtagence://dossiers/reserved', admin)).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: { stage: 'reserved' } } });
  });
  it('accepte les variantes d’écriture (///, requête, majuscules du schéma)', () => {
    expect(parseDeepLink('fmtagence:///dossier/abc?from=push', admin)).toEqual({ name: 'Dossier', params: { id: 'abc' } });
    expect(parseDeepLink('FMTAGENCE://dossier/abc', admin)).toEqual({ name: 'Dossier', params: { id: 'abc' } });
    expect(linkSegments('fmtagence://dossier/a%20b')).toEqual(['dossier', 'a b']);
  });
  it('refuse les liens étrangers ou malformés', () => {
    expect(parseDeepLink('https://evil.example/dossier/1', admin)).toBeNull();
    expect(parseDeepLink('fmtagence://dossier/', admin)).toBeNull();
    expect(parseDeepLink('fmtagence://dossier/../../x', admin)).toBeNull();
    expect(parseDeepLink('fmtagence://inconnu', admin)).toBeNull();
    expect(parseDeepLink(null, admin)).toBeNull();
    expect(parseDeepLink('fmtagence://', admin)).toEqual(TODAY);
  });
  it('E-17 : un lien profond n’ouvre jamais Pilotage pour un conseiller', () => {
    expect(parseDeepLink('fmtagence://pilotage', admin)).toEqual({ name: 'Tabs', params: { screen: 'Pilotage' } });
    expect(parseDeepLink('fmtagence://pilotage', agent)).toEqual(TODAY);
    expect(parseDeepLink('fmtagence://messages/1', accounting)).toEqual(TODAY);
    expect(parseDeepLink('fmtagence://approvals', accounting)).toEqual(TODAY);
  });
  it('état de navigation : la fiche s’ouvre au-dessus des onglets', () => {
    expect(stateForRoute({ name: 'Dossier', params: { id: 'x' } })).toEqual({ routes: [{ name: 'Tabs' }, { name: 'Dossier', params: { id: 'x' } }] });
    expect(stateForRoute(TODAY)).toEqual({ routes: [{ name: 'Tabs', state: { routes: [{ name: 'Today', params: undefined }] } }] });
  });
});

describe('cibles « À traiter »', () => {
  it('nouveaux dossiers (stage "new" du contrat = filtre Nouveaux)', () => {
    expect(routeForTarget({ screen: 'dossiers', params: { stage: 'new' } }, admin)).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: { filter: 'new' } } });
  });
  it('retards, départ, validations', () => {
    expect(routeForTarget({ screen: 'dossiers', params: { filter: 'overdue' } }, admin)).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: { filter: 'overdue' } } });
    expect(routeForTarget({ screen: 'departure', params: { packageId: 'p1' } }, admin)).toEqual({ name: 'Departure', params: { packageId: 'p1' } });
    expect(routeForTarget({ screen: 'departure' }, admin)).toEqual({ name: 'Departures' });
    expect(routeForTarget({ screen: 'approvals', params: { tab: 'posts' } }, admin)).toEqual({ name: 'Soon', params: { feature: 'approvals' } });
    expect(routeForTarget({ screen: 'approvals' }, accounting)).toBeNull();
    expect(routeForTarget({ screen: 'dossier', params: { id: 'd1' } }, admin)).toEqual({ name: 'Dossier', params: { id: 'd1' } });
    expect(routeForTarget({ screen: 'futur' }, admin)).toBeNull();
    expect(routeForTarget(null, admin)).toBeNull();
  });
});

describe('U-NOTIF-01 · route du lien profond par type', () => {
  it('l’url de la notification décide (E-20 : nouvelle réservation → fiche)', () => {
    expect(routeForNotification({ type: 'reservation_new', url: 'fmtagence://dossier/res-salma' }, admin)).toEqual({ name: 'Dossier', params: { id: 'res-salma' } });
    expect(routeForNotification({ data: { type: 'reservation_new', url: 'fmtagence://dossier/res-salma' } }, admin)).toEqual({ name: 'Dossier', params: { id: 'res-salma' } });
  });
  it('sans url, le type décide', () => {
    expect(routeForNotification({ type: 'reservation_new' }, admin)).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: {} } });
    expect(routeForNotification({ type: 'installment_overdue' }, admin)).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: { filter: 'overdue' } } });
    expect(routeForNotification({ type: 'lead_new' }, admin)).toEqual({ name: 'Tabs', params: { screen: 'Dossiers', params: { stage: 'prospect' } } });
    expect(routeForNotification({ type: 'wa_handoff' }, agent)).toEqual({ name: 'Soon', params: { feature: 'messages' } });
    expect(routeForNotification({ type: 'wa_handoff' }, accounting)).toEqual(TODAY);
    expect(routeForNotification({ type: 'social_post_pending' }, agent)).toEqual(TODAY);
    expect(routeForNotification({ type: 'social_post_pending' }, admin)).toEqual({ name: 'Soon', params: { feature: 'approvals' } });
    expect(routeForNotification({ type: 'inconnu' }, admin)).toEqual({ name: 'Notifications' });
  });
});
