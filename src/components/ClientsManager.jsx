import { useState, useEffect, useMemo, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useReservation } from "../context/ReservationContext";
import { useClients } from "../context/ClientsContext";
import { mergeClients } from "../services/clients";
import { DetailDrawer } from "./ReservationsManager";
import { useInjectStyles as useInjectReservationStyles, useMediaQuery, WIDE_QUERY, STATUS_TRIGGER } from "../services/reservationShared";
import { sendTriggerEmail } from "../services/emailSender";
import AddClientModal from "./AddClientModal";
import { Skeleton } from "./skeleton/Skeleton";
import { AdminTableSkeleton } from "./skeleton/AdminSkeletons";
import { Search, X, ArrowRight } from "lucide-react";

const STATUS_MAP = {
  pending: { label: "En attente", className: "pending" },
  confirmed: { label: "Confirmée", className: "confirmed" },
  paid: { label: "Payée", className: "paid" },
  cancelled: { label: "Annulée", className: "cancelled" },
  completed: { label: "Terminée", className: "completed" },
};
const PROSPECT_BADGE = { label: "Prospect", className: "prospect" };

// Styles propres à la page Clients (maquette v2). Les pastilles de statut
// réutilisent .res-status (services/reservationShared.js).
const CL_CSS = `
.cl-root { background: var(--adm-bg); font-family: var(--adm-font); color: var(--adm-text); }
.cl-container { padding: 24px 28px 40px; display: flex; flex-direction: column; gap: 20px; }
.cl-h1 { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: -.01em; line-height: 1.25; color: var(--adm-ink); }
.cl-sub { margin: 4px 0 0; font-size: 13.5px; color: var(--adm-text-2); }

.cl-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.cl-kpi { padding: 14px 16px; background: var(--adm-surface); border: 1px solid var(--adm-line); border-radius: 12px; display: flex; flex-direction: column; gap: 2px; }
.cl-kpi-label { font-size: 12.5px; color: var(--adm-text-2); }
.cl-kpi-value { font-size: 22px; font-weight: 600; letter-spacing: -.02em; line-height: 1.3; color: var(--adm-ink); font-variant-numeric: tabular-nums; }
.cl-kpi-hint { font-size: 12px; color: var(--adm-muted); }

.cl-layout { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
.cl-card { flex: 999 1 520px; min-width: 0; background: var(--adm-surface); border: 1px solid var(--adm-line); border-radius: 12px; overflow: hidden; }
.cl-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--adm-line); }
.cl-search { display: flex; align-items: center; gap: 8px; height: 36px; flex: 1 1 260px; max-width: 380px; padding: 0 10px; border: 1px solid var(--adm-line); border-radius: 8px; background: var(--adm-surface); color: var(--adm-muted); }
.cl-search:focus-within { border-color: var(--adm-line-strong); box-shadow: 0 0 0 3px rgba(24,24,27,.08); }
.cl-search input { flex: 1 1 auto; min-width: 0; border: 0; outline: none; background: transparent; font: inherit; font-size: 13px; color: var(--adm-text); }
.cl-search input::-webkit-search-cancel-button { display: none; }
.cl-search button { display: flex; padding: 2px; border: 0; background: none; color: var(--adm-muted); cursor: pointer; border-radius: 4px; }
.cl-search button:hover { color: var(--adm-ink); }
.cl-sort { font-size: 12.5px; color: var(--adm-muted); }
.cl-count { margin-left: auto; font-size: 12.5px; color: var(--adm-muted); }

.cl-scroll { overflow-x: auto; }
.cl-table { width: 100%; min-width: 680px; border-collapse: collapse; font-size: 13px; }
.cl-table th { padding: 10px 8px; text-align: left; font-size: 12px; font-weight: 500; color: var(--adm-text-2); background: var(--adm-surface-2); border-bottom: 1px solid var(--adm-line); white-space: nowrap; }
.cl-table td { padding: 11px 8px; border-bottom: 1px solid var(--adm-line-soft); vertical-align: middle; }
.cl-table th:first-child, .cl-table td:first-child { padding-left: 14px; }
.cl-table th:last-child, .cl-table td:last-child { padding-right: 14px; }
.cl-table tbody tr:last-child td { border-bottom: 0; }
.cl-table .num { text-align: right; font-variant-numeric: tabular-nums; }
.cl-row { cursor: pointer; }
.cl-row:hover td { background: var(--adm-surface-2); }
.cl-row.is-selected td { background: #fcf8ef; }
.cl-row:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: -2px; }
.cl-who { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cl-avatar { width: 30px; height: 30px; flex-shrink: 0; border-radius: 999px; background: var(--adm-surface-3); color: var(--adm-text-2); display: flex; align-items: center; justify-content: center; font-size: 11.5px; font-weight: 600; }
.cl-name { font-weight: 500; color: var(--adm-ink); }
.cl-contact { display: flex; flex-direction: column; line-height: 1.35; }
.cl-contact span + span { font-size: 12px; color: var(--adm-muted); }
.cl-total { font-weight: 500; color: var(--adm-ink); white-space: nowrap; }
.cl-empty { padding: 48px 20px; text-align: center; font-size: 13px; color: var(--adm-muted); }
.cl-empty button { margin-top: 8px; border: 0; background: none; padding: 0; font: inherit; font-weight: 500; color: var(--adm-brand-fg); cursor: pointer; text-decoration: underline; }
body.adm .res-status.prospect { color: var(--adm-text-2); background: var(--adm-surface-3); }

/* Fiche client (panneau à droite ≥ 1280px, tiroir en dessous) */
.cl-sheet { display: flex; flex-direction: column; gap: 14px; }
.cl-panel { flex: 1 1 320px; max-width: 380px; padding: 18px; background: var(--adm-surface); border: 1px solid var(--adm-line); border-radius: 12px; position: sticky; top: 84px; max-height: calc(100vh - 104px); overflow-y: auto; }
.cl-sheet-head { display: flex; align-items: flex-start; gap: 12px; }
.cl-sheet-avatar { width: 44px; height: 44px; flex-shrink: 0; border-radius: 999px; background: #ffe4cc; color: var(--adm-brand-fg); display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 600; }
.cl-sheet-id { display: flex; flex-direction: column; line-height: 1.35; min-width: 0; flex: 1 1 auto; }
.cl-sheet-id b { font-size: 16px; font-weight: 600; color: var(--adm-ink); }
.cl-sheet-id a, .cl-sheet-id span { font-size: 12.5px; color: var(--adm-muted); text-decoration: none; overflow-wrap: anywhere; }
.cl-sheet-id a:hover { color: var(--adm-ink); text-decoration: underline; }
.cl-close { display: flex; padding: 6px; border: 0; border-radius: 7px; background: none; color: var(--adm-muted); cursor: pointer; }
.cl-close:hover { background: var(--adm-surface-3); color: var(--adm-ink); }
.cl-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.cl-stat { padding: 10px 12px; border-radius: 10px; background: var(--adm-surface-2); border: 1px solid var(--adm-line-soft); }
.cl-stat span { font-size: 12px; color: var(--adm-muted); }
.cl-stat b { display: block; font-size: 18px; font-weight: 600; color: var(--adm-ink); font-variant-numeric: tabular-nums; }
.cl-notes { padding: 10px 12px; border-radius: 10px; background: var(--adm-warning-bg); font-size: 13px; color: #78350f; white-space: pre-line; }
.cl-h2 { margin: 4px 0 0; font-size: 13.5px; font-weight: 600; color: var(--adm-ink); }
.cl-none { margin: 0; font-size: 13px; color: var(--adm-muted); }
.cl-res { display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 10px 12px; border: 1px solid var(--adm-line); border-radius: 10px; background: var(--adm-surface); text-align: left; font: inherit; color: var(--adm-text); cursor: pointer; }
.cl-res:hover { border-color: var(--adm-line-strong); background: var(--adm-surface-2); }
.cl-res:focus-visible { outline: 2px solid var(--adm-brand); outline-offset: 1px; }
.cl-res-top, .cl-res-bottom { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.cl-res-top b { font-size: 13px; font-weight: 600; }
.cl-res-meta { font-size: 12px; color: var(--adm-muted); }
.cl-res-bottom { font-size: 12.5px; }
.cl-res-bottom b { font-weight: 600; font-variant-numeric: tabular-nums; }
.cl-res-bottom span { display: inline-flex; align-items: center; gap: 4px; color: var(--adm-brand-fg); font-weight: 500; }

/* Sous la fenêtre de détail réservation (.res-drawer, z 40-50) qu’elle peut ouvrir. */
.cl-drawer-backdrop { position: fixed; inset: 0; z-index: 35; display: flex; justify-content: flex-end; background: rgba(24,24,27,.45); }
.cl-drawer { width: 100%; max-width: 440px; height: 100%; overflow-y: auto; padding: 20px; background: var(--adm-surface); box-shadow: -12px 0 40px rgba(24,24,27,.15); animation: clSlideIn .2s ease; }
@keyframes clSlideIn { from { transform: translateX(100%); } to { transform: translateX(0); } }
.cl-toast { position: fixed; bottom: 24px; right: 24px; z-index: 1100; padding: 12px 18px; border-radius: 10px; background: var(--adm-primary); color: var(--adm-on-primary); font-size: 13px; font-weight: 500; box-shadow: 0 8px 24px rgba(24,24,27,.2); }

@media (max-width: 640px) {
  .cl-container { padding: 20px 16px 32px; }
  .cl-kpis { grid-template-columns: 1fr 1fr; }
  .cl-kpis > :last-child { grid-column: 1 / -1; }
  .cl-search { max-width: none; }
  .cl-count { margin-left: 0; }
}
@media (prefers-reduced-motion: reduce) { .cl-drawer { animation: none; } }
`;

function useInjectClientsStyles() {
  useEffect(() => {
    let el = document.getElementById("cl-global-styles");
    if (!el) {
      el = document.createElement("style");
      el.id = "cl-global-styles";
      document.head.appendChild(el);
    }
    if (el.textContent !== CL_CSS) el.textContent = CL_CSS;
  }, []);
}

const fmt = (n) =>
  new Intl.NumberFormat("fr-MA", { style: "currency", currency: "MAD", maximumFractionDigits: 0 }).format(n || 0);

const initials = (name = "") =>
  name.replace(/[[\]—]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

function StatusPill({ st }) {
  return <span className={`res-status ${st.className}`}>{st.className !== "prospect" && <i className="res-status-dot" aria-hidden="true" />}{st.label}</span>;
}

/** Contenu de la fiche client : panneau (≥ 1280px) ou tiroir. */
function ClientSheet({ client, onClose, onOpenReservation }) {
  const isProspect = client.count === 0;
  return (
    <div className="cl-sheet">
      <div className="cl-sheet-head">
        <span className="cl-sheet-avatar" aria-hidden="true">{initials(client.userName === "—" ? client.userEmail : client.userName)}</span>
        <div className="cl-sheet-id">
          <b>{client.userName}</b>
          {client.userEmail && <a href={`mailto:${client.userEmail}`}>{client.userEmail}</a>}
          {client.phone && <a href={`tel:${client.phone.replace(/\s+/g, "")}`}>{client.phone}</a>}
        </div>
        <button type="button" className="cl-close" onClick={onClose} aria-label="Fermer la fiche"><X size={16} /></button>
      </div>

      <div className="cl-stats">
        <div className="cl-stat"><span>Réservations</span><b>{client.count}</b></div>
        <div className="cl-stat"><span>Total estimé</span><b>{client.count ? fmt(client.totalEstimate) : "—"}</b></div>
      </div>

      {client.notes && <div className="cl-notes">Notes : {client.notes}</div>}

      <h2 className="cl-h2">Historique des réservations</h2>
      {isProspect ? (
        <p className="cl-none">Aucune réservation pour l'instant.</p>
      ) : (
        client.reservations.map((r) => {
          const st = STATUS_MAP[r.status] || STATUS_MAP.pending;
          return (
            <button key={r.$id} type="button" className="cl-res" onClick={() => onOpenReservation(r)}>
              <span className="cl-res-top"><b>{r.packageTitle || "—"}</b><StatusPill st={st} /></span>
              <span className="cl-res-meta">
                <span className="res-mono">{r.ref}</span> · {r.dateFrom || "—"} → {r.dateTo || "—"} · {r.totalPax || 0} pers.
              </span>
              <span className="cl-res-bottom"><b>{fmt(r.totalEstimate)}</b><span>Voir le détail complet <ArrowRight size={13} /></span></span>
            </button>
          );
        })
      )}
    </div>
  );
}

export default function ClientsManager() {
  useInjectClientsStyles();
  useInjectReservationStyles(); // DetailDrawer below needs .res-* classes even if ReservationsManager never mounts
  const { reservations, setReservations, findAllReservations, updateReservation } = useReservation();
  const { clients: clientDocs, findAllClients, createClient } = useClients();
  const isWide = useMediaQuery(WIDE_QUERY);
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState(null);
  const [viewRes, setViewRes] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const notify = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }, []);

  // `loading` démarre à true : pas de mise à jour synchrone dans l'effet.
  useEffect(() => {
    Promise.all([findAllReservations(), findAllClients()]).finally(() => setLoading(false));
  }, [findAllReservations, findAllClients]);

  // Liens entrants (palette ⌘K, bouton « Ajouter un client » de la barre du
  // haut) : ?q=<texte> pré-remplit la recherche, ?new=1 ouvre l'ajout.
  useEffect(() => {
    const q = searchParams.get("q");
    const wantsNew = searchParams.get("new") === "1";
    if (q === null && !wantsNew) return;
    /* eslint-disable react-hooks/set-state-in-effect -- état dérivé d'un lien entrant, appliqué une fois */
    if (q !== null) setSearch(q);
    if (wantsNew) setAddOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    setSearchParams((p) => { p.delete("q"); p.delete("new"); return p; }, { replace: true });
  }, [searchParams, setSearchParams]);

  const clients = useMemo(() => mergeClients(clientDocs, reservations), [clientDocs, reservations]);
  const selected = useMemo(() => clients.find((c) => c.key === selectedKey) || null, [clients, selectedKey]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      c.userName.toLowerCase().includes(q) ||
      c.userEmail.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q)
    );
  }, [clients, search]);

  const sorted = useMemo(
    () => [...filtered].sort((a, b) => new Date(b.lastReservation?.$createdAt || 0) - new Date(a.lastReservation?.$createdAt || 0)),
    [filtered]
  );

  // Panier moyen calculé sur les clients ayant au moins une réservation
  // (les prospects feraient baisser la moyenne sans rien dire du panier).
  const withBooking = clients.filter((c) => c.count > 0);
  const kpi = {
    total: clients.length,
    prospects: clients.length - withBooking.length,
    ca: clients.reduce((s, c) => s + c.totalEstimate, 0),
    avg: withBooking.length ? withBooking.reduce((s, c) => s + c.totalEstimate, 0) / withBooking.length : 0,
  };

  const handleCreateClient = async (data) => {
    await createClient(data);
  };

  // Mirrors ReservationsManager.jsx's handleSave/handleStatusChange — this
  // page has its own ReservationProvider instance (per-route in Starter.jsx),
  // so edits made here don't share state with that page; each re-fetches on
  // its own mount.
  const handleSaveReservation = async (data) => {
    try {
      const result = await updateReservation(data.$id, data);
      setReservations((rs) => rs.map((r) => (r.$id === result.$id ? { ...r, ...result } : r)));
      setViewRes((v) => (v?.$id === result.$id ? { ...v, ...result } : v));
      return result;
    } catch {
      throw new Error("Erreur de sauvegarde");
    }
  };

  const handleStatusChange = async (id, newStatus) => {
    try {
      const res = reservations.find((r) => r.$id === id);
      if (!res) return;
      const result = await updateReservation(id, { ...res, status: newStatus });
      setReservations((rs) => rs.map((r) => (r.$id === id ? { ...r, status: newStatus, ...result } : r)));
      setViewRes((v) => (v?.$id === id ? { ...v, status: newStatus } : v));
      notify(`Statut → ${STATUS_MAP[newStatus]?.label || newStatus}`);

      const triggerKey = STATUS_TRIGGER[newStatus];
      if (triggerKey) {
        sendTriggerEmail(triggerKey, { reservationId: id });
      }
    } catch {
      notify("Erreur lors du changement de statut");
    }
  };

  // Échap ferme la fiche (sauf si une fenêtre est ouverte par-dessus).
  useEffect(() => {
    if (!selectedKey || viewRes || addOpen) return;
    const onKey = (e) => e.key === "Escape" && setSelectedKey(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedKey, viewRes, addOpen]);

  const toggleRow = (key) => setSelectedKey((k) => (k === key ? null : key));
  const sheet = selected && (
    <ClientSheet client={selected} onClose={() => setSelectedKey(null)} onOpenReservation={setViewRes} />
  );

  return (
    <div className="cl-root">
      <div className="cl-container">
        <div>
          <h1 className="cl-h1">Clients</h1>
          <p className="cl-sub">
            Clients ajoutés manuellement et clients issus d'une réservation — cliquez une ligne pour voir le détail.
          </p>
        </div>

        <section className="cl-kpis" aria-label="Indicateurs">
          <article className="cl-kpi">
            <span className="cl-kpi-label">Clients</span>
            <b className="cl-kpi-value">{loading ? <Skeleton width={72} height={22} /> : kpi.total}</b>
            <span className="cl-kpi-hint">dont {kpi.prospects} prospect{kpi.prospects > 1 ? "s" : ""}</span>
          </article>
          <article className="cl-kpi">
            <span className="cl-kpi-label">CA estimé (hors annulées)</span>
            <b className="cl-kpi-value">{loading ? <Skeleton width={72} height={22} /> : fmt(kpi.ca)}</b>
            <span className="cl-kpi-hint">toutes réservations</span>
          </article>
          <article className="cl-kpi">
            <span className="cl-kpi-label">Panier moyen / client</span>
            <b className="cl-kpi-value">{loading ? <Skeleton width={72} height={22} /> : fmt(kpi.avg)}</b>
            <span className="cl-kpi-hint">clients avec réservation</span>
          </article>
        </section>

        <div className="cl-layout">
          <section className="cl-card" aria-label="Liste des clients">
            <div className="cl-bar">
              <label className="cl-search">
                <Search size={15} strokeWidth={1.8} aria-hidden="true" />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Chercher un client (nom, email, téléphone)…" aria-label="Chercher un client" />
                {search && <button type="button" onClick={() => setSearch("")} aria-label="Effacer la recherche"><X size={14} /></button>}
              </label>
              <span className="cl-sort">Tri : dernière réservation</span>
              {!loading && <span className="cl-count">{sorted.length} client{sorted.length > 1 ? "s" : ""}</span>}
            </div>

            {loading ? (
              <AdminTableSkeleton label="Chargement des clients…" rows={8} cols={5} />
            ) : sorted.length === 0 ? (
              <div className="cl-empty">
                {search ? (
                  <>Aucun client ne correspond à « {search} ».<br /><button type="button" onClick={() => setSearch("")}>Effacer la recherche</button></>
                ) : "Aucun client pour l'instant — ajoutez-en un ou attendez la première réservation."}
              </div>
            ) : (
              <div className="cl-scroll">
                <table className="cl-table">
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Contact</th>
                      <th className="num">Réservations</th>
                      <th className="num">Total estimé</th>
                      <th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((c) => {
                      const st = c.count === 0 ? PROSPECT_BADGE : (STATUS_MAP[c.lastReservation?.status] || STATUS_MAP.pending);
                      const isSel = c.key === selectedKey;
                      return (
                        <tr
                          key={c.key}
                          className={`cl-row ${isSel ? "is-selected" : ""}`}
                          onClick={() => toggleRow(c.key)}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleRow(c.key); } }}
                          tabIndex={0}
                          aria-selected={isSel}
                        >
                          <td>
                            <span className="cl-who">
                              <span className="cl-avatar" aria-hidden="true">{initials(c.userName === "—" ? c.userEmail : c.userName)}</span>
                              <span className="cl-name">{c.userName}</span>
                            </span>
                          </td>
                          <td>
                            <span className="cl-contact">
                              <span>{c.userEmail || "—"}</span>
                              <span>{c.phone || "—"}</span>
                            </span>
                          </td>
                          <td className="num">{c.count}</td>
                          <td className="num"><span className="cl-total">{c.count ? fmt(c.totalEstimate) : "—"}</span></td>
                          <td><StatusPill st={st} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {isWide && sheet && <aside className="cl-panel" aria-label="Fiche client">{sheet}</aside>}
        </div>
      </div>

      {!isWide && sheet && (
        <div className="cl-drawer-backdrop" onClick={() => setSelectedKey(null)}>
          <aside className="cl-drawer" aria-label="Fiche client" onClick={(e) => e.stopPropagation()}>{sheet}</aside>
        </div>
      )}

      <DetailDrawer
        open={!!viewRes}
        res={viewRes}
        onClose={() => setViewRes(null)}
        onSave={handleSaveReservation}
        onStatusChange={handleStatusChange}
        onLocalUpdate={(doc) => {
          setReservations((rs) => rs.map((r) => (r.$id === doc.$id ? { ...r, ...doc } : r)));
          setViewRes((v) => (v?.$id === doc.$id ? { ...v, ...doc } : v));
        }}
        notify={notify}
      />

      <AddClientModal open={addOpen} onClose={() => setAddOpen(false)} onCreate={handleCreateClient} notify={notify} />

      {toast && <div className="cl-toast" role="status">{toast}</div>}
    </div>
  );
}
