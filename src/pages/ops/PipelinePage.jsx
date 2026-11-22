import { useEffect, useMemo, useState } from "react";
import { useDetailModal } from "../../services/detailModal";
import { useAuth } from "../../context/AuthContext";
import db, { Collections, Query } from "../../services/database";
import { dateShort, money } from "../../services/opsFormat";
import { Check, ErrorNote, Loading, Page, SearchField } from "../../components/ops/OpsUI";

const parse = (raw) => {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const paidOf = (r) => parse(r.payments).reduce((s, p) => s + (Number(p.amount) || 0), 0);

/** Texte comparable : minuscules, sans accents. */
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** FMT-20261018-AWSW → FMT-…AWSW (la référence complète reste en infobulle). */
const shortRef = (ref) => String(ref || "").replace(/^([A-Z]+-)\d{8}-/, "$1…");

/**
 * Étape commerciale d'un dossier, déduite du statut, des paiements et des
 * dates de voyage — pas de saisie en plus pour l'équipe.
 */
function stageOf(r, today) {
  if (r.status === "cancelled") return "cancelled";
  if (r.status === "completed") return "done";
  const total = Number(r.totalEstimate) || 0;
  const paid = paidOf(r);
  if (r.travelStart && r.travelStart <= today) return "travelling";
  if (r.status === "pending") return "request";
  if (paid <= 0) return "confirmed";
  if (paid < total) return "deposit";
  return "settled";
}

const STAGES = [
  { key: "lead", label: "Prospects", hint: "Clients enregistrés sans réservation", color: "#a1a1aa" },
  { key: "request", label: "Demandes", hint: "À rappeler / confirmer", color: "#f59e0b" },
  { key: "confirmed", label: "Confirmées", hint: "Acompte attendu", color: "#3b82f6" },
  { key: "deposit", label: "Acompte versé", hint: "Solde à encaisser", color: "#f9871d" },
  { key: "settled", label: "Soldées", hint: "Prêtes au départ", color: "#22c55e" },
  { key: "travelling", label: "En voyage / rentrés", hint: "À clôturer (avis client)", color: "#8b5cf6" },
  { key: "done", label: "Terminées", hint: "30 derniers jours", color: "#52525b" },
];

export default function PipelinePage() {
  const { openReservation, openClient } = useDetailModal();
  const { user } = useAuth();
  const [reservations, setReservations] = useState(null);
  const [clients, setClients] = useState([]);
  const [error, setError] = useState(null);
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  // Instant de référence figé au chargement de la page (rendu pur).
  const [now] = useState(() => Date.now());

  useEffect(() => {
    Promise.all([
      db.listAll(Collections.RESERVATIONS, [Query.orderDesc("$createdAt")]),
      db.listAll(Collections.CLIENTS, [Query.orderDesc("$createdAt")]),
    ])
      .then(([r, c]) => {
        setReservations(r.documents);
        setClients(c.documents);
      })
      .catch(setError);
  }, []);

  const today = new Date(now).toISOString().slice(0, 10);
  const columns = useMemo(() => {
    const cols = Object.fromEntries(STAGES.map((s) => [s.key, []]));
    if (!reservations) return cols;
    const monthAgo = new Date(now - 30 * 864e5).toISOString();
    const needle = norm(q.trim());
    const match = (...fields) => !needle || fields.some((f) => norm(f).includes(needle));
    const bookedEmails = new Set(reservations.map((r) => (r.userEmail || "").toLowerCase()).filter(Boolean));
    // Les prospects (fiches clients) n'ont pas de conseiller attribué : masqués avec « Mes dossiers ».
    if (!mine) {
      for (const c of clients) {
        if (bookedEmails.has((c.email || "").toLowerCase())) continue;
        if (!match(c.name, c.email, c.phone, c.notes)) continue;
        cols.lead.push({ kind: "client", doc: c });
      }
    }
    for (const r of reservations) {
      const stage = stageOf(r, today);
      if (stage === "cancelled") continue;
      if (stage === "done" && (r.$updatedAt || "") < monthAgo) continue;
      if (mine && r.assignedTo !== user?.$id) continue;
      if (!match(r.userName, r.userEmail, r.packageTitle, r.ref)) continue;
      cols[stage].push({ kind: "reservation", doc: r });
    }
    return cols;
  }, [reservations, clients, today, now, q, mine, user]);

  const cancelled = (reservations || []).filter((r) => r.status === "cancelled").length;
  const filtered = q.trim() || mine;

  return (
    <Page
      title="Pipeline commercial"
      subtitle={`Où en est chaque dossier, du prospect au retour de voyage.${cancelled ? ` ${cancelled} dossier(s) annulé(s) non affiché(s).` : ""}`}
      actions={
        <>
          <SearchField value={q} onChange={setQ} placeholder="Filtrer client, voyage…" label="Filtrer le pipeline" style={{ width: 240 }} />
          <Check checked={mine} onChange={setMine}>Mes dossiers</Check>
        </>
      }
    >
      <ErrorNote error={error} />
      {!reservations ? (
        <Loading variant="board" />
      ) : (
        <div className="ops-kanban">
          {STAGES.map((s) => {
            const list = columns[s.key];
            const amount = list.reduce((sum, x) => sum + (x.kind === "reservation" ? Number(x.doc.totalEstimate) || 0 : 0), 0);
            return (
              <section key={s.key} className="ops-col" aria-label={s.label}>
                <header className="ops-col-head">
                  <div className="ops-col-title">
                    <h2><i style={{ background: s.color }} />{s.label}<span className="n">{list.length}</span></h2>
                    <span className="sum">{amount > 0 ? money(amount) : "—"}</span>
                  </div>
                  <span className="ops-col-hint">{s.hint}</span>
                </header>
                {list.length === 0 && (
                  <div className="ops-col-empty">{filtered ? "Aucun résultat" : "Aucun dossier"}</div>
                )}
                {list.map(({ kind, doc }) =>
                  kind === "client" ? (
                    <div key={doc.$id} className="ops-tile" role="button" tabIndex={0} onClick={() => openClient({ email: doc.email, name: doc.name })} onKeyDown={(e) => e.key === "Enter" && openClient({ email: doc.email, name: doc.name })}>
                      <span className="ops-tile-top"><b>{doc.name || doc.email || "—"}</b></span>
                      {(doc.phone || (doc.name && doc.email)) && (
                        <span className="ops-tile-l1">{[doc.phone, doc.name && doc.email].filter(Boolean).join(" · ")}</span>
                      )}
                      {doc.notes && <span className="ops-tile-l2 clamp" title={doc.notes}>{doc.notes}</span>}
                    </div>
                  ) : (
                    <div key={doc.$id} className="ops-tile" role="button" tabIndex={0} onClick={() => openReservation(doc.$id)} onKeyDown={(e) => e.key === "Enter" && openReservation(doc.$id)}>
                      <span className="ops-tile-top"><b title={doc.userName}>{doc.userName || "—"}</b><span>{money(doc.totalEstimate)}</span></span>
                      <span className="ops-tile-l1">{doc.packageTitle}</span>
                      <span className="ops-tile-l2" title={doc.ref}>
                        {shortRef(doc.ref)} · départ {doc.travelStart ? dateShort(doc.travelStart) : doc.dateFrom || "—"} · {doc.totalPax} pers.
                      </span>
                      {s.key === "deposit" && <span className="ops-tile-paid">Réglé {money(paidOf(doc))}</span>}
                    </div>
                  ),
                )}
              </section>
            );
          })}
        </div>
      )}
    </Page>
  );
}
