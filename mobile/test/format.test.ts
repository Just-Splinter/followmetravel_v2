import { describe, expect, it } from 'vitest';
import {
  dayBucket,
  daysUntil,
  formatDayMonth,
  formatFullDate,
  formatLongDay,
  formatMoney,
  formatNumber,
  formatPercent,
  formatShortDate,
  formatStamp,
  formatTime,
  formatWeekdayShort,
  initials,
  isoDay,
  NNBSP,
  parseAmount,
  previousMonthName,
  ratio,
} from '@/lib/format';

const N = NNBSP;

describe('montants (U-KPI-01)', () => {
  it('formate 13 980 DH avec une espace fine insécable', () => {
    expect(formatMoney(13980)).toBe(`13${N}980${N}DH`);
    expect(formatMoney(13980)).not.toContain(' ');
    expect(formatMoney(412600, 'fr')).toBe(`412${N}600${N}DH`);
  });
  it('garde les chiffres latins en arabe, avec درهم', () => {
    expect(formatMoney(13980, 'ar')).toBe(`13${N}980${N}درهم`);
    expect(formatMoney(13980, 'ar')).toMatch(/^[0-9 ]+ درهم$/);
  });
  it('gère décimales, zéro, négatifs et grands nombres', () => {
    expect(formatNumber(1250.5)).toBe(`1${N}250,50`);
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(-1200)).toBe(`−1${N}200`);
    expect(formatNumber(1234567)).toBe(`1${N}234${N}567`);
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(0.1 + 0.2)).toBe('0,30');
  });
  it('affiche un tiret pour une valeur absente', () => {
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney(undefined)).toBe('—');
    expect(formatMoney(Number.NaN)).toBe('—');
  });
  it('pourcentages signés FR / AR', () => {
    expect(formatPercent(12, 'fr', true)).toBe(`+12${N}%`);
    expect(formatPercent(12, 'ar', true)).toBe(`+12${N}٪`);
    expect(formatPercent(-3.4, 'fr', true)).toBe(`−3${N}%`);
    expect(formatPercent(68.8)).toBe(`69${N}%`);
    expect(formatPercent(null)).toBe('—');
  });
  it('ratio borné pour les barres de progression', () => {
    expect(ratio(412600, 600000)).toBeCloseTo(0.6877, 3);
    expect(ratio(700, 600)).toBe(1);
    expect(ratio(10, 0)).toBe(0);
    expect(ratio(null, 10)).toBe(0);
  });
  it('lit un montant saisi (espaces, virgule, point de milliers, chiffres arabes)', () => {
    expect(parseAmount('9 980')).toBe(9980);
    expect(parseAmount(`9${N}980`)).toBe(9980);
    expect(parseAmount('9980,5')).toBe(9980.5);
    expect(parseAmount('9.980')).toBe(9980);
    expect(parseAmount('12.5')).toBe(12.5);
    expect(parseAmount('٩٩٨٠')).toBe(9980);
    expect(parseAmount('')).toBeNaN();
    expect(parseAmount('abc')).toBeNaN();
    expect(parseAmount('1,234,5')).toBeNaN();
  });
});

describe('dates FR et AR', () => {
  const tue = new Date(2026, 10, 17, 10, 42);
  it('jour long « Mardi 17 novembre » / « الثلاثاء 17 نونبر »', () => {
    expect(formatLongDay(tue, 'fr')).toBe('Mardi 17 novembre');
    expect(formatLongDay(tue, 'ar')).toBe('الثلاثاء 17 نونبر');
  });
  it('jour court « mar. 17 nov. »', () => {
    expect(formatWeekdayShort(tue, 'fr')).toBe('mar. 17 nov.');
  });
  it('lit une date calendaire sans décalage de fuseau', () => {
    expect(formatDayMonth('2026-11-25', 'fr')).toBe('25 nov.');
    expect(formatDayMonth('2026-12-05', 'ar')).toBe('5 دجنبر');
    expect(formatShortDate('2026-11-20')).toBe('20/11');
    expect(formatFullDate('2031-03-01')).toBe('01/03/2031');
  });
  it('heure 24 h et jour ISO local', () => {
    expect(formatTime(tue)).toBe('10:42');
    expect(isoDay(tue)).toBe('2026-11-17');
  });
  it('mois précédent pour « vs octobre »', () => {
    expect(previousMonthName(tue, 'fr')).toBe('octobre');
    expect(previousMonthName(new Date(2026, 0, 5), 'fr')).toBe('décembre');
    expect(previousMonthName(tue, 'ar')).toBe('أكتوبر');
  });
  it('jours restants avant un départ', () => {
    expect(daysUntil('2026-11-25', tue)).toBe(8);
    expect(daysUntil('2026-11-17', tue)).toBe(0);
    expect(daysUntil('2026-11-16', tue)).toBe(-1);
  });
  it('horodatage de notification : minutes, heure, hier, date', () => {
    const words = { minutes: (n: number) => `${n} min`, yesterday: (time: string) => `hier ${time}` };
    expect(formatStamp(new Date(2026, 10, 17, 10, 33), tue, words)).toBe('9 min');
    expect(formatStamp(new Date(2026, 10, 17, 8, 2), tue, words)).toBe('08:02');
    expect(formatStamp(new Date(2026, 10, 16, 18, 40), tue, words)).toBe('hier 18:40');
    expect(formatStamp(new Date(2026, 10, 12, 9, 0), tue, words)).toBe('12/11');
    expect(dayBucket(new Date(2026, 10, 17, 0, 1), tue)).toBe('today');
  });
  it('initiales', () => {
    expect(initials('Nadia Benali')).toBe('NB');
    expect(initials('Saad')).toBe('S');
    expect(initials('')).toBe('·');
  });
});
