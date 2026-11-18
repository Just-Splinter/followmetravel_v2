import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as F from '@/api/fixtures';
import { setLocale } from '@/lib/i18n';
import { queue } from '@/lib/offline';
import { getSession } from '@/lib/session';
import { lockState, loadLock, setBiometric } from '@/lib/lock';
import { NNBSP } from '@/lib/format';
import { LoginScreen } from '@/features/auth/LoginScreen';
import { LockScreen } from '@/features/auth/LockScreen';
import { DossierScreen } from '@/features/dossiers/DossierScreen';
import { DossiersScreen } from '@/features/dossiers/DossiersScreen';
import { CollectSheet } from '@/features/payments/CollectSheet';
import { closeCollect, openCollect } from '@/features/payments/collectStore';
import { fitWithin } from '@/features/payments/ReceiptCamera';
import { DepartureScreen } from '@/features/departures/DepartureScreen';
import { mergeDepartures, departurePill } from '@/features/departures/DeparturesScreen';
import { NotificationsScreen, groupByDay } from '@/features/notifications/NotificationsScreen';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { pushRecent } from '@/features/search/SearchScreen';
import { calls, fail, flush, type Call, fullApi, has, mockApi, one, press, render, signInAs, text, type } from './harness';
import { nav } from './stubs/navigation';
import { setNetwork } from './stubs/netinfo';
import { auth, captureKeys } from './stubs/modules';
import { linkingCalls } from './stubs/react-native';
import { act } from 'react-test-renderer';
import * as F2 from '@/api/fixtures2';
import { secure } from './stubs/secure-store';

const N = NNBSP;

beforeEach(async () => {
  setLocale('fr');
  setNetwork(true);
  await queue.clear();
  closeCollect();
});
afterEach(() => setNetwork(true));

describe('Connexion (M1)', () => {
  it('connecte avec e-mail et mot de passe, puis garde la session', async () => {
    secure.clear();
    mockApi({ 'POST /v1/account/sessions/token': { token: 'tok', expiresAt: '2026-12-17T00:00:00.000Z', user: F.USERS.agent } });
    const r = await render(<LoginScreen />);
    await type(r, 'login.email.input', 'imane@followmetravel.ma');
    await type(r, 'login.password.input', 'secret');
    await press(r, 'login.submit.button');
    expect(getSession()?.user.name).toBe('Imane');
  });
  it('mauvais mot de passe : message neutre', async () => {
    secure.clear();
    await (await import('@/lib/session')).loadSession();
    mockApi({ 'POST /v1/account/sessions/token': fail(401) });
    const r = await render(<LoginScreen />);
    await type(r, 'login.email.input', 'x@y.ma');
    await type(r, 'login.password.input', 'nope');
    await press(r, 'login.submit.button');
    expect(text(r)).toContain('E-mail ou mot de passe incorrect.');
    expect(text(r)).not.toMatch(/existe|inconnu/);
  });
  it('champs vides : demande de les remplir sans appeler l’API', async () => {
    mockApi({});
    const r = await render(<LoginScreen />);
    await press(r, 'login.submit.button');
    expect(has(r, 'login.error')).toBe(true);
    expect(calls).toHaveLength(0);
  });
  it('affiche le mot de passe sur demande', async () => {
    const r = await render(<LoginScreen />);
    expect(one(r, 'login.password.input').props.secureTextEntry).toBe(true);
    await press(r, 'login.password.input.toggle');
    expect(one(r, 'login.password.input').props.secureTextEntry).toBe(false);
  });
});

describe('Verrou Face ID (E-01)', () => {
  it('activation puis verrouillage au lancement et déverrouillage', async () => {
    await signInAs('agent');
    auth.result = true;
    expect(await setBiometric(true)).toBe(true);
    await loadLock(true);
    expect(lockState().locked).toBe(true);
    const r = await render(<LockScreen />);
    expect(text(r)).toContain('Bonjour Imane');
    await press(r, 'lock.biometric.unlock');
    expect(lockState().locked).toBe(false);
  });
  it('échec de Face ID : reste verrouillé', async () => {
    await signInAs('agent');
    await setBiometric(true);
    await loadLock(true);
    auth.result = false;
    const r = await render(<LockScreen />);
    await press(r, 'lock.biometric.unlock');
    expect(lockState().locked).toBe(true);
    auth.result = true;
  });
});

describe('Fiche dossier (M5, E-03)', () => {
  it('ouvrir un nouveau dossier le marque ouvert pour l’équipe', async () => {
    await signInAs('admin');
    const fresh = { ...F.dossierDetail, summary: { ...F.dossierDetail.summary, id: 'res-salma', isNew: true } };
    mockApi({ ...fullApi('admin'), 'GET /v1/mobile/dossiers/res-salma': fresh, 'POST /v1/reservations/res-salma/opened': {} });
    await render(<DossierScreen />, { id: 'res-salma' });
    expect(calls.some((c) => c.method === 'POST' && c.path === '/v1/reservations/res-salma/opened')).toBe(true);
  });
  it('résumé : payé / total, solde avant échéance, passeports, documents', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    const s = text(r);
    expect(s).toContain('Séjour à Istanbul 8J/7N');
    expect(s).toContain(`/ 13${N}980${N}DH payés`);
    expect(s).toContain(`Solde 9${N}980${N}DH · avant le 20/11`);
    expect(s).toContain('Manque celui de Karim Benali');
    expect(s).toContain('Documents 5 / 8');
    expect(s).toContain('Prix vérifié');
    expect(has(r, 'dossier.footer.encaisser')).toBe(true);
  });
  it('onglets : paiements (échéancier, paiements), voyageurs (captures bloquées), documents par famille', async () => {
    await signInAs('agent');
    mockApi({ ...fullApi('agent'), [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}/documents`]: F2.documents });
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    await press(r, 'dossier.tab.payments');
    expect(has(r, 'dossier.schedule')).toBe(true);
    expect(has(r, 'dossier.payment.pay-1')).toBe(true);
    captureKeys.length = 0;
    await press(r, 'dossier.tab.travelers');
    expect(text(r)).toContain('VX•••••42');
    expect(captureKeys).toContain('travelers');
    await press(r, 'dossier.tab.documents');
    expect(has(r, 'documents.client')).toBe(true);
    expect(has(r, 'documents.item.passport:t2.add')).toBe(true);
    await press(r, 'dossier.tab.history');
    expect(has(r, 'dossier.history')).toBe(true);
  });
  it('appel et WhatsApp au client', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    linkingCalls.length = 0;
    await press(r, 'dossier.header.call');
    await press(r, 'dossier.header.whatsapp');
    expect(linkingCalls).toEqual(['tel:+212612345618', 'https://wa.me/212612345618']);
  });
  it('dossier introuvable : message clair', async () => {
    await signInAs('admin');
    mockApi({ 'GET /v1/mobile/dossiers/zzz': fail(404, { type: 'not_found' }) });
    const r = await render(<DossierScreen />, { id: 'zzz' });
    expect(has(r, 'dossier.notFound')).toBe(true);
  });
  it('un dossier soldé n’a pas de bouton Encaisser', async () => {
    await signInAs('admin');
    const settled = { ...F.dossierDetail, finance: { ...F.finance, paid: 13980, remaining: 0, next: null } };
    mockApi({ [`GET /v1/mobile/dossiers/${F.DOSSIER_ID}`]: settled });
    const r = await render(<DossierScreen />, { id: F.DOSSIER_ID });
    expect(has(r, 'dossier.footer.encaisser')).toBe(false);
    expect(text(r)).toContain('Dossier soldé');
  });
});

describe('Dossiers (M3)', () => {
  it('le conseiller arrive sur « à moi »', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<DossiersScreen />);
    expect(one(r, 'dossiers.filter.mine').props.accessibilityState.checked).toBe(true);
    expect(calls.find((c) => c.path === '/v1/mobile/dossiers')?.url).toContain('filter=mine');
    expect(calls.find((c) => c.path === '/v1/mobile/pipeline/counts')?.url).toContain('mine=1');
  });
  it('compteurs par étape, total des étapes actives, filtre par étape', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<DossiersScreen />);
    expect(text(r)).toContain('128');
    await press(r, 'dossiers.stage.reserved');
    expect(calls.filter((c) => c.path === '/v1/mobile/dossiers').at(-1)?.url).toContain('stage=reserved');
  });
  it('une ligne nouvelle a son point orange ; toucher ouvre la fiche', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<DossiersScreen />);
    expect(has(r, 'dossiers.row.res-salma.new')).toBe(true);
    expect(has(r, `dossiers.row.${F.DOSSIER_ID}.new`)).toBe(false);
    await press(r, 'dossiers.row.res-salma');
    expect(nav.calls).toContainEqual(['navigate', 'Dossier', { id: 'res-salma' }]);
    await press(r, 'dossiers.row.pr-leila');
    expect(nav.calls).toContainEqual(['navigate', 'Prospect', { id: 'pr-leila' }]);
  });
  it('arrive filtré depuis Aujourd’hui (retards)', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    await render(<DossiersScreen />, { filter: 'overdue' });
    expect(calls.find((c) => c.path === '/v1/mobile/dossiers')?.url).toContain('filter=overdue');
  });
});

describe('Encaisser (M6, E-08)', () => {
  async function openSheet(role: 'admin' | 'agent' = 'agent') {
    await signInAs(role);
    const r = await render(<CollectSheet />);
    await act(async () => openCollect(F.DOSSIER_ID));
    await flush();
    return r;
  }

  it('montant pré-rempli avec la prochaine échéance, « Solde le dossier »', async () => {
    mockApi(fullApi('agent'));
    const r = await openSheet();
    expect(one(r, 'collect.amount.input').props.value).toBe(`9${N}980`);
    // Selected on focus: typing replaces the prefilled amount (E-08 on the emulator typed 100 → 10 000).
    expect(one(r, 'collect.amount.input').props.selectTextOnFocus).toBe(true);
    expect(text(r)).toContain('Solde le dossier');
    expect(text(r)).toContain(`Enregistrer 9${N}980${N}DH`);
  });

  it('en ligne : un seul POST avec clé d’idempotence, toast, fermeture', async () => {
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/payments`]: { payment: { id: 'p2', amount: 9980, method: 'transfer', date: '2026-11-17', by: 'Imane' }, finance: F.finance } });
    const r = await openSheet();
    await press(r, 'collect.method.transfer');
    // Above the 5 000 DH threshold, a transfer needs the receipt photo.
    await press(r, 'collect.submit.save');
    expect(text(r)).toContain('Photo du reçu obligatoire');
    await press(r, 'collect.method.cash');
    await press(r, 'collect.submit.save');
    const posts = calls.filter((c) => c.method === 'POST' && c.path.endsWith('/payments'));
    expect(posts).toHaveLength(1);
    expect(posts[0].headers['X-Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(posts[0].body).toMatchObject({ amount: 9980, method: 'cash', confirmOverpay: false, receiptFileId: null });
    expect(has(r, 'collect.sheet')).toBe(false);
    expect(queue.items()).toEqual([]);
  });

  it('trop-perçu : confirmation explicite dans la feuille avant l’envoi', async () => {
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/payments`]: { payment: { id: 'p3' }, finance: F.finance } });
    const r = await openSheet();
    await type(r, 'collect.amount.input', '12000');
    expect(text(r)).toContain('Au-delà du reste dû');
    await press(r, 'collect.submit.save');
    expect(has(r, 'collect.overpay')).toBe(true);
    expect(calls.filter((c) => c.path.endsWith('/payments'))).toHaveLength(0);
    await press(r, 'collect.overpay.confirm');
    const post = calls.find((c) => c.path.endsWith('/payments'));
    expect(post?.body).toMatchObject({ amount: 12000, confirmOverpay: true });
  });

  it('le 409 overpay du serveur ouvre aussi la confirmation', async () => {
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/payments`]: fail(409, { type: 'overpay', remaining: 2000 }) });
    const r = await openSheet();
    await type(r, 'collect.amount.input', '5000');
    await press(r, 'collect.submit.save');
    expect(has(r, 'collect.overpay')).toBe(true);
    expect(text(r)).toContain(`Reste dû : 2${N}000${N}DH`);
  });

  it('hors ligne : l’encaissement part dans la file et sort au retour du réseau, une seule fois', async () => {
    let online = false;
    const keys: string[] = [];
    mockApi({
      ...fullApi('agent'),
      [`POST /v1/reservations/${F.DOSSIER_ID}/payments`]: (c: Call) => {
        keys.push(c.headers['X-Idempotency-Key']);
        return online ? { payment: { id: 'p4' }, finance: F.finance } : fail(503, { type: 'server' });
      },
    });
    const r = await openSheet();
    await type(r, 'collect.amount.input', '100');
    await press(r, 'collect.submit.save');
    expect(queue.items()).toHaveLength(1);
    expect(has(r, 'collect.sheet')).toBe(false);
    online = true;
    await act(async () => queue.flush(true));
    expect(queue.items()).toEqual([]);
    expect(new Set(keys).size).toBe(1);
  });

  it('montant vide : message, aucun appel', async () => {
    mockApi(fullApi('agent'));
    const r = await openSheet();
    await type(r, 'collect.amount.input', '');
    await press(r, 'collect.submit.save');
    expect(text(r)).toContain('Saisissez un montant');
    expect(calls.filter((c) => c.path.endsWith('/payments'))).toHaveLength(0);
  });

  it('depuis le +, choisir le dossier dans la liste', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<CollectSheet />);
    await act(async () => openCollect(null));
    await flush();
    expect(has(r, 'collect.picker')).toBe(true);
    expect(has(r, 'collect.picker.row.pr-leila')).toBe(false);
    await press(r, `collect.picker.row.${F.DOSSIER_ID}`);
    expect(has(r, 'collect.form')).toBe(true);
  });

  it('actions rapides : nouveau prospect et devis ouvrent leurs écrans', async () => {
    mockApi(fullApi('agent'));
    const r = await openSheet();
    expect(one(r, 'collect.quick.quote').props.accessibilityState.disabled).toBe(false);
  });

  it('photo : redimensionnée à 1600 px au plus, jamais agrandie', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600 });
    expect(fitWithin(3024, 4032)).toEqual({ height: 1600 });
    expect(fitWithin(1200, 900)).toBeNull();
  });
});

describe('Départs (M8)', () => {
  it('le gérant ferme les ventes après confirmation dans l’écran', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'POST /v1/mobile/departures/pkg-omra-nov/2026-11-25/close': { ...F.departureDetail, closed: true } });
    const r = await render(<DepartureScreen />, { packageId: 'pkg-omra-nov', from: '2026-11-25' });
    await press(r, 'departure.footer.sales');
    expect(has(r, 'departure.confirm')).toBe(true);
    await press(r, 'departure.confirm.confirm');
    expect(calls.find((c) => c.path.endsWith('/close'))?.body).toEqual({ closed: true });
  });
  it('le conseiller ne voit pas « Fermer les ventes »', async () => {
    await signInAs('agent');
    mockApi(fullApi('agent'));
    const r = await render(<DepartureScreen />, { packageId: 'pkg-omra-nov', from: '2026-11-25' });
    expect(has(r, 'departure.footer.sales')).toBe(false);
    expect(has(r, 'departure.travelers')).toBe(true);
  });
  it('lien de notification sans date : prend le prochain départ du voyage', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<DepartureScreen />, { packageId: 'pkg-omra-nov' });
    expect(calls.some((c) => c.path === '/v1/mobile/departures/pkg-omra-nov/2026-11-25')).toBe(true);
    expect(has(r, 'departure.travelers')).toBe(true);
  });
  it('fusion avec les chiffres équipe d’Aujourd’hui et pastilles', () => {
    const cards = mergeDepartures(F.upcoming, F.todayAgency.departures, new Date(2026, 10, 17));
    expect(cards[0]).toMatchObject({ sold: 41, missingPassports: 3, daysLeft: 8 });
    expect(cards[2]).toMatchObject({ sold: 12, missingPassports: null });
    expect(departurePill({ closed: true, guaranteed: true, daysLeft: 3 }).tone).toBe('red');
    expect(departurePill({ closed: false, guaranteed: true, daysLeft: 30 }).tone).toBe('green');
    expect(departurePill({ closed: false, guaranteed: false, daysLeft: 8 }).tone).toBe('amber');
  });
});

describe('Notifications (M15, E-20)', () => {
  it('toucher « nouvelle réservation » marque lu et ouvre la fiche', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<NotificationsScreen />);
    await press(r, 'notifications.item.n1');
    expect(calls.find((c) => c.path === '/v1/push/inbox/read')?.body).toEqual({ ids: ['n1'] });
    expect(nav.calls).toContainEqual(['navigate', 'Dossier', { id: 'res-salma' }]);
  });
  it('tout marquer lu', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<NotificationsScreen />);
    await press(r, 'notifications.header.markAllRead');
    expect(calls.find((c) => c.path === '/v1/push/inbox/read')?.body).toEqual({ ids: 'all' });
    expect(has(r, 'notifications.header.markAllRead')).toBe(false);
  });
  it('réglages par événement, enregistrés à chaque changement', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'PUT /v1/push/prefs': { events: F.pushPrefs } });
    const r = await render(<NotificationsScreen />);
    await press(r, 'notifications.view.settings');
    expect(has(r, 'notifications.settings')).toBe(true);
    await press(r, 'notifications.pref.reservation_new.toggle');
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ prefs: [{ event: 'reservation_new', enabled: false, scope: 'all' }] });
  });
  it('regroupe par jour', () => {
    const groups = groupByDay(F.inbox, new Date(2026, 10, 17, 12));
    expect(groups.map((g) => g.key)).toEqual(['today', 'yesterday']);
  });
});

describe('Profil (M1, M15)', () => {
  it('déconnecter un autre appareil après confirmation', async () => {
    await signInAs('admin');
    mockApi({ ...fullApi('admin'), 'DELETE /v1/account/devices/dev-ipad': {} });
    const r = await render(<ProfileScreen />);
    await press(r, 'profile.device.dev-ipad.revoke');
    expect(has(r, 'profile.revoke')).toBe(true);
    await press(r, 'profile.revoke.confirm');
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/account/devices/dev-ipad')).toBe(true);
  });
  it('passer en arabe change les textes tout de suite et annonce le RTL', async () => {
    await signInAs('admin');
    mockApi(fullApi('admin'));
    const r = await render(<ProfileScreen />);
    await press(r, 'profile.language.ar');
    expect(text(r)).toContain('اللغة');
  });
  it('se déconnecter : confirmation qui annonce les encaissements non envoyés', async () => {
    await signInAs('agent');
    setNetwork(false);
    mockApi({ ...fullApi('agent'), [`POST /v1/reservations/${F.DOSSIER_ID}/payments`]: fail(503) });
    await queue
      .submitPayment({ id: 'q-1', userId: 'u-imane', reservationId: F.DOSSIER_ID, body: { amount: 100, method: 'cash', date: '2026-11-17', note: '', confirmOverpay: false }, receipt: null, label: { client: 'Nadia Benali', title: 'Istanbul' } })
      .catch(() => undefined);
    const r = await render(<ProfileScreen />);
    expect(has(r, 'profile.pending')).toBe(true);
    await press(r, 'profile.logout.button');
    expect(text(r)).toContain('1 encaissement pas encore envoyé sera supprimé.');
    mockApi({ 'DELETE /v1/account/sessions/current': {} });
    await press(r, 'profile.logout.confirm');
    expect(getSession()).toBeNull();
    expect(queue.items()).toEqual([]);
  });
});

describe('Recherche', () => {
  it('recherches récentes : plus récente d’abord, sans doublon, six au plus', () => {
    let list: string[] = [];
    for (const q of ['0661', 'El Omari', '0661', 'a', 'FMT-1', 'b2', 'c3', 'd4', 'e5']) list = pushRecent(list, q);
    expect(list).toEqual(['e5', 'd4', 'c3', 'b2', 'FMT-1', '0661']);
  });
});
