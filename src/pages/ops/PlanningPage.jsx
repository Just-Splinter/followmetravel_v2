import { useCallback, useEffect, useMemo, useState } from "react";
import { useDetailModal } from "../../services/detailModal";
import { CalendarDays, ChevronRight, FileSpreadsheet } from "lucide-react";
import db, { Collections, Query } from "../../services/database";
import { downloadPlanningExcel, getPlanning } from "../../services/operations";
import { travelersStatus } from "../../services/travelers";
import { dateShort, money } from "../../services/opsFormat";
import { Badge, Card, Check, Empty, ErrorNote, FillBar, Kpis, Loading, Page, StatusBadge } from "../../components/ops/OpsUI";

const iso = (d) => d.toISOString().slice(0, 10);
const PERIODS = [
  { key: "3m", label: "3 mois", days: 92 },
  { key: "6m", label: "6 mois", days: 183 },
  { key: "12m", label: "12 mois", days: 366 },
];
const COLS = 10;

/** Réservations d'un départ (ids fournis par le planning). */
async function loadReservations(ids) {
  if (!ids.length) return [];
  const res = await db.listAll(Collections.RESERVATIONS, [Query.equal("$id", ids)]);
  return res.documents;
}

function DepartureDetail({ dep }) {
  const { openReservation, openClient } = useDetailModal();
  const [reservations, setReservations] = useState(null);
  useEffect(() => {
    let alive = true;
    loadReservations(dep.reservationIds).then((r) => alive && setReservations(r));
    return () => {
      alive = false;
    };
  }, [dep.reservationIds]);

  // Planning Excel « Asfari Voyage » du départ : voyageurs, passeports,
  // rooming list et paiements (remplace les exports CSV).
  const [exporting, setExporting] = useState(false);
  const exportExcel = async () => {
    setExporting(true);
    try {
      await downloadPlanningExcel({ packageId: dep.packageId, start: dep.start });
    } catch (e) {
      alert(e.message);
    } finally {
      setExporting(false);
    }
  };

  if (!reservations) return <div className="ops-subcard" style={{ padding: 14 }}><span className="res-spinner" /></div>;
  const incomplete = reservations.filter((r) => !travelersStatus(r).complete).length;

  return (
    <div className="ops-subcard">
      <div className="ops-subcard-head">
        <span>
          <b style={{ fontWeight: 600 }}>{reservations.length} dossier(s)</b>
          {incomplete > 0 && <span style={{ color: "var(--adm-warning-fg)" }}> · {incomplete} dossier(s) avec voyageurs ou passeports incomplets</span>}
        </span>
        <button className="res-btn small" disabled={!reservations.length || exporting} onClick={exportExcel} title="Voyageurs, passeports, rooming list et paiements du départ">
          {exporting ? "Export…" : "Planning Excel"}
        </button>
      </div>
      {reservations.length === 0 ? (
        <p className="ops-muted" style={{ padding: "10px 12px", margin: 0 }}>Aucune réservation sur ce départ pour l'instant.</p>
      ) : (
        <div className="ops-scroll">
          <table className="ops-table" style={{ minWidth: 640 }}>
            <thead><tr><th>Dossier</th><th>Client</th><th className="num">Voyageurs</th><th>Statut</th><th className="num">Total</th><th>Passeports</th></tr></thead>
            <tbody>
              {reservations.map((r) => {
                const t = travelersStatus(r);
                return (
                  <tr key={r.$id} className="is-clickable" onClick={() => openReservation(r.$id)}>
                    <td><button className="adm-link ops-mono" onClick={(e) => { e.stopPropagation(); openReservation(r.$id); }}>{r.ref}</button></td>
                    <td><button className="adm-link" style={{ fontWeight: 400 }} onClick={(e) => { e.stopPropagation(); openClient({ email: r.userEmail, name: r.userName }); }}>{r.userName || r.userEmail}</button></td>
                    <td className="num">{r.totalPax}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td className="num">{money(r.totalEstimate)}</td>
                    <td>{t.complete ? <Badge cls="ok">Complets</Badge> : <Badge cls="warn">{t.missing ? `${t.missing} à saisir` : `${t.issues.length} à vérifier`}</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function PlanningPage() {
  const { openPackage } = useDetailModal();
  const [period, setPeriod] = useState("6m");
  const [hideEmpty, setHideEmpty] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [exporting, setExporting] = useState(false);

  const range = useMemo(() => {
    const days = PERIODS.find((p) => p.key === period).days;
    const from = new Date();
    from.setDate(from.getDate() - 14);
    const to = new Date();
    to.setDate(to.getDate() + days);
    return { from: iso(from), to: iso(to) };
  }, [period]);

  const load = useCallback(() => {
    getPlanning(range.from, range.to).then((d) => {
      setError(null);
      setData(d);
    }).catch(setError);
  }, [range]);

  const exportAll = async () => {
    setExporting(true);
    try {
      await downloadPlanningExcel(range);
    } catch (e) {
      setError(e);
    } finally {
      setExporting(false);
    }
  };
  useEffect(load, [load]);

  const rows = useMemo(
    () => (data?.departures || []).filter((d) => d.packageStatus !== "draft" || d.dossiers > 0).filter((d) => !hideEmpty || d.dossiers > 0),
    [data, hideEmpty],
  );
  const today = iso(new Date());
  const totals = rows.reduce(
    (t, d) => ({
      pax: t.pax + d.pax, revenue: t.revenue + d.revenue, remaining: t.remaining + d.remaining, overdue: t.overdue + d.overdue, margin: t.margin + d.margin,
      costs: t.costs + (d.costs || 0), dossierCosts: t.dossierCosts + (d.dossierCosts || 0), departureCosts: t.departureCosts + (d.departureCosts || 0),
      capacity: t.capacity + (d.capacity || 0), unlimited: t.unlimited + (d.capacity ? 0 : 1),
    }),
    { pax: 0, revenue: 0, remaining: 0, overdue: 0, margin: 0, costs: 0, dossierCosts: 0, departureCosts: 0, capacity: 0, unlimited: 0 },
  );
  const periodLabel = PERIODS.find((p) => p.key === period).label;
  const marginPct = totals.revenue ? (totals.margin / totals.revenue) * 100 : null;

  return (
    <Page
      title="Planning des départs"
      subtitle="Remplissage, encaissements et marge par date de départ — dépliez un départ pour voir ses dossiers."
      actions={
        <>
          <div className="ops-seg" role="group" aria-label="Période">
            {PERIODS.map((p) => (
              <button key={p.key} type="button" aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>{p.label}</button>
            ))}
          </div>
          <Check checked={hideEmpty} onChange={setHideEmpty}>Avec réservations</Check>
          <button className="res-btn" disabled={exporting} onClick={exportAll} title="Tous les dossiers de la période : voyageurs, passeports, hébergement, paiements">
            <FileSpreadsheet size={14} strokeWidth={1.8} color="var(--adm-success-fg)" /> {exporting ? "Export…" : "Planning Asfari Voyage (Excel)"}
          </button>
        </>
      }
    >
      <ErrorNote error={error} />
      <Kpis
        items={[
          { label: "Départs", value: data ? rows.length : "—", hint: `sur ${periodLabel}` },
          {
            label: "Voyageurs vendus",
            value: data ? totals.pax : "—",
            hint: !rows.length ? "" : totals.unlimited ? `${totals.unlimited} départ(s) sans limite de places` : `sur ${totals.capacity} places`,
          },
          { label: "Chiffre d'affaires", value: money(totals.revenue), hint: "hors annulées" },
          { label: "Reste à encaisser", value: money(totals.remaining), hint: totals.overdue ? `dont ${money(totals.overdue)} en retard` : "rien en retard", hintTone: totals.overdue ? "danger" : "" },
          { label: "Coûts", value: money(totals.costs), hint: `dossiers ${money(totals.dossierCosts)} · départs ${money(totals.departureCosts)}` },
          { label: "Marge", value: money(totals.margin), hint: marginPct === null ? "" : `${marginPct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % du CA`, hintTone: totals.margin < 0 ? "danger" : "ok" },
        ]}
      />
      <Card flush label="Départs">
        {!data ? (
          <Loading rows={6} cols={8} />
        ) : rows.length === 0 ? (
          <Empty icon={CalendarDays} title="Aucun départ sur la période">Ajoutez des dates de départ dans l'éditeur de package.</Empty>
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 1100 }}>
              <thead>
                <tr>
                  <th style={{ width: 24 }} aria-label="Déplier" />
                  <th>Départ</th><th>Voyage</th><th style={{ width: 200 }}>Remplissage</th>
                  <th className="num">Dossiers</th><th className="num">CA</th><th className="num">Encaissé</th><th className="num">Reste</th><th className="num" title="Coûts des dossiers (onglet Coûts) + coûts fournisseurs du départ (fixes + par voyageur × voyageurs vendus)">Coûts</th><th className="num">Marge</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const isOpen = open === d.key;
                  const past = d.start < today;
                  const toggle = () => setOpen(isOpen ? null : d.key);
                  return [
                    <tr key={d.key} className={`is-clickable ${isOpen ? "is-open" : past ? "is-past" : ""}`} onClick={toggle}>
                      <td>
                        <button type="button" className="ops-chevron" aria-label={isOpen ? "Replier" : "Déplier"} aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); toggle(); }}>
                          <ChevronRight size={14} strokeWidth={2} />
                        </button>
                      </td>
                      <td className="nowrap">
                        <div className="ops-2l">
                          <b className="ops-strong" style={{ fontVariantNumeric: "tabular-nums" }} title={d.start}>{dateShort(d.start)}</b>
                          <span className="s">→ {dateShort(d.end)}</span>
                        </div>
                      </td>
                      <td>
                        <div className="ops-2l" style={{ gap: 4 }}>
                          <span style={{ fontWeight: 500, color: "var(--adm-ink)" }}>
                            {d.packageId ? (
                              <button className="adm-link" style={{ fontWeight: 500 }} onClick={(e) => { e.stopPropagation(); openPackage(d.packageId); }}>{d.packageTitle}</button>
                            ) : d.packageTitle}
                          </span>
                          {(d.guaranteed || d.closed || d.packageStatus === "draft" || d.supplement !== 0) && (
                            <span className="ops-tags">
                              {d.guaranteed && <Badge cls="ok">Départ garanti</Badge>}
                              {d.closed && <Badge cls="muted">Fermé / complet</Badge>}
                              {d.packageStatus === "draft" && <Badge cls="muted">Brouillon</Badge>}
                              {d.supplement !== 0 && <Badge cls="info">{d.supplement > 0 ? "+" : ""}{money(d.supplement)} / pers.</Badge>}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="ops-fill">
                          <span className="ops-fill-n">{d.pax}{d.capacity ? ` / ${d.capacity}` : ""}{!d.capacity && <span className="ops-muted"> · places illimitées</span>}</span>
                          {d.capacity ? <FillBar value={d.pax} max={d.capacity} /> : null}
                        </div>
                      </td>
                      <td className="num">{d.dossiers}</td>
                      <td className="num">{money(d.revenue)}</td>
                      <td className="num">{money(d.paid)}</td>
                      <td className="num">
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
                          <span>{money(d.remaining)}</span>
                          {d.overdue > 0 && <Badge cls="danger">{money(d.overdue)} en retard</Badge>}
                        </div>
                      </td>
                      <td className="num">
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
                          <span>{money(d.costs)}</span>
                          {(d.dossierCosts > 0 || d.departureCosts > 0) && (
                            <span className="ops-muted" style={{ fontSize: 11, whiteSpace: "nowrap" }} title={d.departureCosts > 0 ? `Départ : ${money(d.supplierFixed)} fixes + ${money(d.supplierPerPax)} × ${d.pax} voyageur(s)` : undefined}>
                              dossiers {money(d.dossierCosts)} · départ {money(d.departureCosts)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="num" style={{ fontWeight: 500, color: d.margin < 0 ? "var(--adm-danger-fg)" : "var(--adm-success-fg)" }}>{money(d.margin)}</td>
                    </tr>,
                    isOpen && (
                      <tr key={`${d.key}-detail`}>
                        <td colSpan={COLS} className="ops-sub-wrap"><DepartureDetail dep={d} /></td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
