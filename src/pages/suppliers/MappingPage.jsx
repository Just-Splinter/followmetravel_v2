import { useCallback, useState } from "react";
import { Page } from "../../components/ops/OpsUI";
import MappingPanel from "./MappingPanel";

/**
 * Admin › Follow Me Traveller › À mapper : la file des codes de fournisseurs
 * inconnus, ouverte aux conseillers (la configuration reste dans la Console).
 */
export default function MappingPage() {
  const [toast, setToast] = useState(null);
  const notify = useCallback((msg, kind = "ok") => {
    setToast({ msg, kind });
    setTimeout(() => setToast(null), 3500);
  }, []);
  return (
    <Page title="À mapper" subtitle="Codes des fournisseurs à relier à notre modèle. Tant qu'un code n'est pas relié, les offres concernées ne sont jamais montrées au client.">
      {toast && <div className={`ops-alert ${toast.kind === "error" ? "danger" : "ok"}`}>{toast.msg}</div>}
      <MappingPanel notify={notify} />
    </Page>
  );
}
