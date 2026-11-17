import { afterEach, describe, expect, it } from 'vitest';
import { I18nManager } from 'react-native';
import { ar } from '@/lib/messages/ar';
import { fr } from '@/lib/messages/fr';
import { directionPending, setLocale, t } from '@/lib/i18n';
import { pluralForm } from '@/lib/plural';
import { font, fontFamily } from '@/theme';

afterEach(() => setLocale('fr'));

const placeholders = (m: unknown) => [...new Set(JSON.stringify(m).match(/\{\w+\}/g) ?? [])].sort();

describe('traductions FR / AR', () => {
  it('chaque clé existe dans les deux langues, sans texte vide', () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(fr).sort());
    for (const [k, v] of Object.entries(ar)) {
      const values = typeof v === 'string' ? [v] : Object.values(v);
      expect(values.every((s) => s.trim().length > 0), k).toBe(true);
    }
  });
  it('mêmes variables dans les deux langues', () => {
    for (const k of Object.keys(fr) as (keyof typeof fr)[]) {
      const frVars = placeholders(fr[k]);
      const arVars = placeholders(ar[k]);
      // Arabic may spell "1" and "2" in words (one / two forms): {count} can be absent there only.
      expect(arVars.filter((v) => v !== '{count}'), k).toEqual(frVars.filter((v) => v !== '{count}'));
    }
  });
  it('l’arabe est vraiment en arabe', () => {
    expect(t('today.title', {}, 'ar')).toBe('اليوم');
    expect(t('collect.title', {}, 'ar')).toMatch(/[؀-ۿ]/);
  });
  it('interpolation et pluriels FR', () => {
    expect(t('todo.overdue_payments', { count: 1 })).toBe('1 paiement en retard');
    expect(t('todo.overdue_payments', { count: 2 })).toBe('2 paiements en retard');
    expect(t('offline.banner', { count: 0 })).toBe('Hors ligne · données du dernier passage');
    expect(t('offline.banner', { count: 2 })).toBe('Hors ligne · 2 encaissements partiront au retour du réseau');
    expect(t('collect.submit', { amount: '9 980 DH' })).toBe('Enregistrer 9 980 DH');
  });
  it('règles du pluriel arabe : zéro, un, deux, quelques, beaucoup', () => {
    expect([0, 1, 2, 3, 10, 11, 99, 100, 103].map((n) => pluralForm('ar', n))).toEqual(['zero', 'one', 'two', 'few', 'few', 'many', 'many', 'other', 'few']);
    expect(t('todo.overdue_payments', { count: 2 }, 'ar')).toBe('دفعتان متأخرتان');
    expect(t('departures.inDays', { count: 8 }, 'ar')).toBe('بعد 8 أيام');
    expect(pluralForm('fr', 0)).toBe('one');
    expect(pluralForm('fr', 1.5)).toBe('one');
  });
  it('passer en arabe : polices arabes tout de suite, sens RTL au prochain lancement', () => {
    setLocale('ar');
    expect(fontFamily.regular).toBe('IBMPlexSansArabic_400Regular');
    expect(font.hero.fontFamily).toBe('Amiri_700Bold');
    expect(font.label.letterSpacing).toBe(0);
    expect(I18nManager.isRTL).toBe(true);
    expect(directionPending()).toBe(false);
    setLocale('fr');
    expect(font.hero.fontFamily).toBe('Fraunces_600SemiBold');
    expect(font.label.letterSpacing).toBe(1.2);
  });
});
