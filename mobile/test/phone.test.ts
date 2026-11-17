import { describe, expect, it } from 'vitest';
import { fold, formatPhone, highlight, looksLikePhone, maskPhone, normalizeMoroccanPhone, searchQuery, whatsappDigits } from '@/lib/phone';

describe('U-SEARCH-01 · normalisation des numéros marocains', () => {
  it.each([
    ['0612345678'],
    ['06 12 34 56 78'],
    ['06.12.34.56.78'],
    ['06-12-34-56-78'],
    ['612345678'],
    ['+212612345678'],
    ['+212 612 345 678'],
    ['+212 (0)6 12 34 56 78'.replace('(0)', '')],
    ['00212612345678'],
    ['212612345678'],
    ['٠٦١٢٣٤٥٦٧٨'],
  ])('%s → +212612345678', (input) => {
    expect(normalizeMoroccanPhone(input)).toBe('+212612345678');
  });
  it('« 0612345678 » et « +212 612 345 678 » donnent la même recherche', () => {
    expect(searchQuery('0612345678')).toBe(searchQuery('+212 612 345 678'));
  });
  it('accepte les fixes et le 7', () => {
    expect(normalizeMoroccanPhone('0522123456')).toBe('+212522123456');
    expect(normalizeMoroccanPhone('0700112233')).toBe('+212700112233');
  });
  it('refuse ce qui n’est pas un numéro marocain complet', () => {
    expect(normalizeMoroccanPhone('0612')).toBeNull();
    expect(normalizeMoroccanPhone('+33612345678')).toBeNull();
    expect(normalizeMoroccanPhone('0012345678')).toBeNull();
    expect(normalizeMoroccanPhone('FMT-20261117')).toBeNull();
    expect(normalizeMoroccanPhone('')).toBeNull();
    expect(normalizeMoroccanPhone(null)).toBeNull();
  });
  it('distingue un téléphone d’un nom ou d’une référence', () => {
    expect(looksLikePhone('0661')).toBe(true);
    expect(looksLikePhone('+21')).toBe(false);
    expect(looksLikePhone('+212 6')).toBe(true);
    expect(looksLikePhone('bena')).toBe(false);
    expect(looksLikePhone('FMT-20261117')).toBe(false);
  });
  it('envoie un numéro partiel en chiffres et un nom tel quel', () => {
    expect(searchQuery('06 61')).toBe('0661');
    expect(searchQuery('  Nadia   Benali ')).toBe('Nadia Benali');
    expect(searchQuery('FMT-20261117-K4PZ')).toBe('FMT-20261117-K4PZ');
  });
  it('affiche et masque un numéro', () => {
    expect(formatPhone('+212612345618')).toBe('06 12 34 56 18');
    expect(maskPhone('+212612345618')).toBe('06 •• •• •• 18');
    expect(formatPhone('+33612345678')).toBe('+33612345678');
    expect(maskPhone(null)).toBe('');
  });
  it('liens WhatsApp', () => {
    expect(whatsappDigits('0612345678')).toBe('212612345678');
    expect(whatsappDigits('+33 6 12 34 56 78')).toBe('33612345678');
    expect(whatsappDigits(null)).toBeNull();
  });
});

describe('surlignage sans accents', () => {
  it('garde la longueur du texte', () => {
    expect(fold('Béna').length).toBe(4);
    expect(fold('Leïla Mansouri')).toBe('leila mansouri');
  });
  it('surligne « bena » dans « Nadia Benali » et « Bénalmádena »', () => {
    expect(highlight('Nadia Benali', 'bena')).toEqual([
      { text: 'Nadia ', match: false },
      { text: 'Bena', match: true },
      { text: 'li', match: false },
    ]);
    expect(highlight('Circuit Bénalmádena', 'bena').filter((p) => p.match).map((p) => p.text)).toEqual(['Béna']);
  });
  it('ne surligne rien sous deux caractères', () => {
    expect(highlight('Nadia', 'n')).toEqual([{ text: 'Nadia', match: false }]);
  });
});
