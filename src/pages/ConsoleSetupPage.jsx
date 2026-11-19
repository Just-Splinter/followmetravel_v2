// Console › Mise en route : ce qui reste à configurer (clés, indexation, réseaux, fiche agence,
// notifications de cet appareil). Admin › Aujourd'hui n'en garde qu'une ligne qui mène ici.
import { CheckCircle2 } from "lucide-react";
import { Page } from "../components/ops/OpsUI";
import SetupCard from "./analytics/SetupCard";

export default function ConsoleSetupPage() {
  return (
    <Page title="Mise en route" subtitle="Les réglages qui restent à faire pour que la plateforme tourne seule, dans l'ordre.">
      <SetupCard
        variant="card"
        empty={
          <p className="su-line" role="status">
            <CheckCircle2 size={16} aria-hidden="true" style={{ color: "var(--adm-success-fg)" }} />
            <span><b>Tout est configuré.</b> Les réglages restent modifiables dans les panneaux de la Console.</span>
          </p>
        }
      />
    </Page>
  );
}
