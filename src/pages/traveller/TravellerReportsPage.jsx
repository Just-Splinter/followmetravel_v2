import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, MessageSquareWarning, X } from "lucide-react";
import { dateFr } from "../../services/opsFormat";
import { LANG_LABELS, REPORT_KIND_LABELS, listReports, moderateReport } from "../../services/traveller";
import { Badge, Card, Chips, Empty, ErrorNote, Loading, Page } from "../../components/ops/OpsUI";

/**
 * Follow Me Traveller › Signalements : ce que les voyageurs remontent
 * (délais de rendez-vous visa, pièces demandées, refus, passage à l'arrivée).
 * Rien n'est compté ni affiché sur le site avant d'être approuvé ici.
 */
export default function TravellerReportsPage() {
  const [status, setStatus] = useState("pending");
  // Réponse rangée avec le filtre qui l'a demandée : changer de filtre réaffiche le chargement.
  const [loaded, setLoaded] = useState({ status: null, reports: [] });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const reports = loaded.status === status ? loaded.reports : null;
  const setReports = (fn) => setLoaded((l) => ({ ...l, reports: fn(l.reports) }));

  useEffect(() => {
    let live = true;
    listReports(status)
      .then((r) => live && setLoaded({ status, reports: r.reports }))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [status]);

  const decide = async (id, decision) => {
    setBusy(id);
    setError(null);
    try {
      await moderateReport(id, decision);
      setReports((list) => list.filter((r) => r.id !== id));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page
      title="Signalements des voyageurs"
      subtitle="Follow Me Traveller : approuvés, ils entrent dans la synthèse affichée sur la fiche du pays (30 derniers jours). Aucune donnée personnelle n'est demandée."
      actions={<Link to="/dashboard/traveller/pays" className="res-btn">Pays & visas</Link>}
    >
      <ErrorNote error={error} />
      <Card flush label="Signalements">
        <div className="ops-card-bar">
          <Chips
            value={status}
            onChange={setStatus}
            options={[
              { key: "pending", label: "À modérer" },
              { key: "approved", label: "Approuvés" },
              { key: "rejected", label: "Rejetés" },
            ]}
          />
        </div>
        {!reports ? (
          <Loading rows={5} cols={5} />
        ) : reports.length === 0 ? (
          <Empty icon={MessageSquareWarning} title={status === "pending" ? "Rien à modérer" : "Aucun signalement"} />
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 820 }}>
              <thead><tr><th>Reçu le</th><th>Pays</th><th>Type</th><th>Détail</th><th>Langue</th><th aria-label="Décision" /></tr></thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{dateFr(r.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td>{r.countryName?.fr || r.country}</td>
                    <td><Badge cls={r.kind === "refusal" ? "warn" : "info"}>{REPORT_KIND_LABELS[r.kind] || r.kind}</Badge></td>
                    <td style={{ maxWidth: 380 }}>
                      <div className="ops-2l">
                        <span>{[r.city, r.days !== null && r.days !== undefined ? `${r.days} jours` : ""].filter(Boolean).join(" · ") || "—"}</span>
                        {r.text && <span className="s" dir={r.lang === "ar" ? "rtl" : "ltr"} style={{ whiteSpace: "pre-wrap" }}>{r.text}</span>}
                      </div>
                    </td>
                    <td>{LANG_LABELS[r.lang] || r.lang}</td>
                    <td className="nowrap">
                      {status === "pending" ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button className="res-btn primary small" disabled={busy === r.id} onClick={() => decide(r.id, "approved")}><Check size={13} /> Approuver</button>
                          <button className="res-btn small" disabled={busy === r.id} onClick={() => decide(r.id, "rejected")}><X size={13} /> Rejeter</button>
                        </div>
                      ) : (
                        <span className="ops-muted">{r.moderatedBy || ""}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
