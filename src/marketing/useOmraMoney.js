import { useLocale } from "./i18n";

/** Montant « 12.900 DH » / « 12.900 درهم » dans la langue courante. */
export function useOmraMoney() {
  const { t, locale } = useLocale();
  const nf = new Intl.NumberFormat(locale === "ar" ? "ar-MA" : "fr-MA");
  return (n) => `${nf.format(n)} ${t("om_currency")}`;
}
