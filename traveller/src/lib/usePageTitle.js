import { useEffect } from "react";
import { useI18n } from "../i18n.jsx";

/** Titre de l'onglet : « Page · Follow Me Traveller ». */
export function usePageTitle(title) {
  const { t } = useI18n();
  useEffect(() => {
    document.title = title ? `${title} · ${t("brand")}` : t("brand");
  }, [title, t]);
}
