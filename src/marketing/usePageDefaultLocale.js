import { useEffect } from "react";
import { useLocale } from "./i18n";

/**
 * Langue par défaut d'une page tant que le visiteur n'a rien choisi : appliquée
 * à l'arrivée (y compris en navigation interne), français rétabli en partant.
 */
export default function usePageDefaultLocale(lang) {
  const { suggestLocale } = useLocale();
  useEffect(() => {
    suggestLocale(lang);
    return () => suggestLocale("fr");
  }, [lang, suggestLocale]);
}
