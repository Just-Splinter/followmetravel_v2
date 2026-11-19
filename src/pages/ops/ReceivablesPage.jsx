import { useCallback, useEffect, useMemo, useState } from "react";
import { useDetailModal } from "../../services/detailModal";
import { Info, Send, Wallet } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { hasRole } from "../../services/roles";
import { getReceivables, runPaymentReminders } from "../../services/operations";
import { STATUS_META, dateShort, money, useTeam } from "../../services/opsFormat";
import { Badge, Card, Check, Chips, Empty, ErrorNote, Kpis, Loading, Page } from "../../components/ops/OpsUI";

const FILTERS = [
  { key: "all", label: "Tous" },
  { key: "overdue", label: "En retard" },
  { key: "week", label: "À 7 jours" },
  { key: "month", label: "À 30 jours" },
];

const KIND_LABEL = (k) => (k === "upcoming" ? "Rappel avant échéance" : k.startsWith("overdue") ? `Relance de retard n°${k.split("-")[1]}` : k);

export default function ReceivablesPage() {
  const { user } = useAuth();
  const team = useTeam();
  const canRun = hasRole(user, "admin", "accounting");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState("all");
  const [mine, setMine] = useState(false);
  const [run, setRun] = useState(null);
  const [running, setRunning] = useState(false);

  const load = useCallback(() => {
    getReceivables().then((d) => {
      setError(null);
      setData(d);
    }).catch(setError);
  }, []);
  useEffect(load, [load]);

  const items = useMemo(() => {
    const list = data?.items || [];
    return list.filter((i) => {
      if (mine && i.assignedTo !== user?.$id) return false;
      const d = i.next?.daysToDue;
      if (filter === "overdue") return i.overdue > 0;
      if (filter === "week") return d !== undefined && d >= 0 && d <= 7;
      if (filter === "month") return d !== undefined && d >= 0 && d <= 30;
      return true;
    });
  }, [data, filter, mine, user]);

  // Dossiers dont la prochaine échéance tombe dans les 30 jours (retards compris).
  const dueSoon = (data?.items || []).filter((i) => i.next && i.next.daysToDue <= 30).length;

  const reminders = async (dryRun) => {
    setRunning(true);
    try {
      const r = await runPaymentReminders(dryRun);
      setRun(r);
      if (!dryRun) load();
    } catch (e) {
      setError(e);
    } finally {
      setRunning(false);
    }
  };

  const nameOf = (id) => team.find((u) => u.$id === id)?.name || "";
  const { openReservation, openClient } = useDetailModal();

  return (
    <Page
      title="Échéancier & encaissements"
      subtitle="Prochaine échéance de chaque dossier, du plus urgent au moins urgent. Rappels automatiques chaque matin (Paramètres → Agence)."
      actions={
        canRun && (
          <>
            <button className="res-btn" disabled={running} onClick={() => reminders(true)}>Simuler les relances du jour</button>
            <button className="res-btn primary" disabled={running} onClick={() => reminders(false)}><Send size={14} strokeWidth={1.8} /> Envoyer maintenant</button>
          </>
        )
      }
    >
      <ErrorNote error={error} />
      {run && (
        <div className={`ops-alert ${run.dryRun || run.sent ? "info" : "warn"}`} role="status">
          <Info size={17} strokeWidth={1.8} />
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <strong style={{ fontWeight: 600 }}>{run.dryRun ? `Simulation du jour : ${run.count} relance(s) partiraient aujourd'hui.` : `${run.sent} relance(s) envoyée(s) sur ${run.count}.`}</strong>
            {run.report.length > 0 && (
              <span>
                {run.report.map((r) => `${r.ref} — ${r.installment} — ${KIND_LABEL(r.kind)}${r.reason && r.reason !== "dry-run" ? ` (${r.reason})` : ""}`).join(" · ")}
              </span>
            )}
          </div>
        </div>
      )}
      <Kpis
        items={[
          { label: "Reste à encaisser", value: data ? money(data.summary.remaining) : "—", hint: data ? `sur ${data.total} dossier(s)` : "" },
          { label: "En retard", value: data ? money(data.summary.overdue) : "—", tone: data?.summary.overdue ? "danger" : "", hint: `${data?.summary.overdueCount ?? 0} dossier(s)` },
          { label: "Dossiers à suivre", value: data ? dueSoon : "—", hint: "échéance sous 30 jours" },
        ]}
      />
      <Card flush label="Échéances">
        <div className="ops-card-bar">
          <Chips options={FILTERS} value={filter} onChange={setFilter} />
          <span className="ops-spacer" />
          <Check bare checked={mine} onChange={setMine}>Mes dossiers</Check>
        </div>
        {!data ? (
          <Loading rows={6} cols={7} />
        ) : items.length === 0 ? (
          <Empty icon={Wallet} title="Rien à encaisser avec ces filtres" />
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 960 }}>
              <thead><tr><th>Dossier</th><th>Client</th><th>Voyage</th><th>Prochaine échéance</th><th className="num">Reste</th><th className="num">En retard</th><th>Conseiller</th></tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.reservationId} className="is-clickable" onClick={() => openReservation(i.reservationId)}>
                    <td>
                      <div className="ops-2l">
                        <button className="adm-link ops-mono" onClick={(e) => { e.stopPropagation(); openReservation(i.reservationId); }}>{i.ref}</button>
                        <span className="s">{STATUS_META[i.status]?.label || i.status}</span>
                      </div>
                    </td>
                    <td>
                      <div className="ops-2l">
                        <button className="adm-link mid" onClick={(e) => { e.stopPropagation(); openClient({ email: i.email, name: i.client }); }}>{i.client}</button>
                        <span className="s">{i.email}</span>
                      </div>
                    </td>
                    <td>
                      <div className="ops-2l">
                        <span>{i.packageTitle}</span>
                        <span className="s">Départ {dateShort(i.travelStart)}</span>
                      </div>
                    </td>
                    <td>
                      {i.next ? (
                        <div className="ops-2l" style={{ gap: 3 }}>
                          <span>{i.next.label} · {money(i.next.remaining)}</span>
                          <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--adm-text-2)" }}>
                            {dateShort(i.next.dueDate)}
                            {i.next.daysToDue < 0 ? <Badge cls="danger">{-i.next.daysToDue} j de retard</Badge> : i.next.daysToDue === 0 ? <Badge cls="warn">aujourd'hui</Badge> : <Badge cls="muted">dans {i.next.daysToDue} j</Badge>}
                          </span>
                        </div>
                      ) : <span className="ops-muted">—</span>}
                      {i.mismatch && <div style={{ marginTop: 4 }}><Badge cls="warn" title="Le prix a changé depuis la saisie de l'échéancier">Échéancier à revoir</Badge></div>}
                    </td>
                    <td className="num">
                      <div className="ops-2l" style={{ alignItems: "flex-end" }}>
                        <span className="amount">{money(i.remaining)}</span>
                        <span className="s">sur {money(i.total)}</span>
                      </div>
                    </td>
                    <td className="num">{i.overdue > 0 ? <span className="ops-danger-text">{money(i.overdue)}</span> : <span className="ops-muted">—</span>}</td>
                    <td>{i.assignedTo ? nameOf(i.assignedTo) || <span className="ops-muted">—</span> : <span className="ops-muted">non attribué</span>}</td>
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
