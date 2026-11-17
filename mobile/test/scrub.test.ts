import { describe, expect, it } from 'vitest';
import { FILTERED, scrubBreadcrumb, scrubEvent, scrubText, scrubUrl } from '@/lib/scrub';

/** Spec §8: nothing personal in Sentry — names, phones, e-mails, amounts, references, passports. */
describe('scrubber Sentry', () => {
  it('texte : e-mail, téléphone, référence, montant, passeport, nom', () => {
    const out = scrubText('Nadia Benali (nadia.b@example.ma, +212 612 345 618 / 0612345678) FMT-20261117-K4PZ 9 980 DH passeport VX•••••42 AB1234567');
    expect(out).not.toMatch(/Nadia|Benali|nadia\.b|612|0612345678|K4PZ|9 980|VX•|AB1234567/);
    expect(out).toContain('[email]');
    expect(out).toContain('[phone]');
    expect(out).toContain('[ref]');
    expect(out).toContain('[amount]');
    expect(out).toContain('[passport]');
    expect(out).toContain('[name]');
  });
  it('noms en arabe', () => {
    expect(scrubText('خطأ عند نادية بنعلي')).toBe('[ar]');
  });
  it('garde les messages techniques utiles', () => {
    expect(scrubText('TypeError: undefined is not a function')).toBe('TypeError: undefined is not a function');
  });
  it('URL sans requête (une recherche contient des noms et téléphones)', () => {
    expect(scrubUrl('https://api.test/v1/search?q=0612345678#x')).toBe('https://api.test/v1/search');
  });
  it('événement : utilisateur réduit à son id, requête sans corps ni jeton, extras filtrés par clé', () => {
    const e = scrubEvent({
      message: 'Échec pour Karim Bennis',
      user: { id: 'u-imane', email: 'imane@followmetravel.ma', username: 'Imane' },
      request: { url: 'https://api.test/v1/search?q=bena', data: { amount: 9980 }, headers: { Authorization: 'Bearer secret', 'X-Idempotency-Key': 'k', Accept: 'application/json' }, cookies: 'sid=1' },
      exception: { values: [{ type: 'ApiError', value: 'Montant 13 980 DH supérieur pour FMT-20261117-K4PZ' }] },
      extra: { clientName: 'Nadia', total: 13980, dossierId: 'res-k4pz', nested: { phone: '+212612345678', note: 'appeler' } },
      breadcrumbs: [
        { category: 'touch', message: 'Nadia Benali, Istanbul', data: { target: 'dossiers.row.res-k4pz' } },
        { category: 'console', message: 'debug Nadia' },
        { category: 'fetch', data: { method: 'GET', url: 'https://api.test/v1/search?q=0612', status_code: 200, body: 'x' } },
      ],
    });
    expect(e.user).toEqual({ id: 'u-imane' });
    expect(e.message).toBe('Échec pour [name]');
    expect(e.request).toEqual({ url: 'https://api.test/v1/search', headers: { Accept: 'application/json' } });
    expect(e.exception!.values![0].value).toBe('Montant [amount] supérieur pour [ref]');
    expect(e.extra).toEqual({ clientName: FILTERED, total: FILTERED, dossierId: 'res-k4pz', nested: { phone: FILTERED, note: FILTERED } });
    expect(e.breadcrumbs).toEqual([
      { category: 'touch', data: { target: 'dossiers.row.res-k4pz' } },
      { category: 'fetch', data: { method: 'GET', url: 'https://api.test/v1/search', status_code: 200 } },
    ]);
  });
  it('fil d’Ariane navigation : données nettoyées', () => {
    expect(scrubBreadcrumb({ category: 'navigation', message: 'Dossier de Nadia Benali', data: { to: 'Dossier', params: { id: 'res-1' } } })).toEqual({ category: 'navigation', message: 'Dossier de [name]', data: { to: FILTERED, params: { id: 'res-1' } } });
  });
});
