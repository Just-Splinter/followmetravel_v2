// Crochets du parcours de réservation : montants, jours, heure courante.
import { useEffect, useState } from "react";
import { useLocale } from "../i18n";

/** Montant « 29 800 DH » dans la langue courante. */
export function useMoney() {
  const { locale } = useLocale();
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  return (n) => `${nf.format(Math.round(Number(n) || 0))} DH`;
}

/** Date ISO « AAAA-MM-JJ » → « sam. 13 déc. » (jour civil, sans fuseau). */
export function useDayLabel() {
  const { locale } = useLocale();
  const tag = locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR";
  return (iso, opts = { weekday: "short", day: "numeric", month: "short" }) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if (!m) return "";
    return new Intl.DateTimeFormat(tag, { ...opts, timeZone: "UTC" }).format(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  };
}

/** Heure courante, rafraîchie toutes les `everyMs` (comptes à rebours). */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
