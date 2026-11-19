import { useEffect, useMemo, useState } from "react";
import { useDetailModal } from "../../services/detailModal";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { canEditCatalog, hasRole } from "../../services/roles";
import { Check as CheckIcon, Mail, MessageCircle, Send, ShoppingCart } from "lucide-react";
import db, { Collections, Query } from "../../services/database";
import { lookupUsers, sendAbandonFollowup } from "../../services/operations";
import { waAbandonFollowup } from "../../services/whatsapp";
import { dateFr } from "../../services/opsFormat";
import { Badge, Card, Chips, Empty, ErrorNote, Kpis, Loading, Page } from "../../components/ops/OpsUI";

const DAYS = 30;

/**
 * Réservations abandonnées (événement analytics « abandon » : formulaire de
 * réservation ouvert puis quitté). Un visiteur connecté peut être relancé
 * par email ; un anonyme compte seulement dans les statistiques.
 */
export default function FollowupsPage() {
  const { openPackage, openClient } = useDetailModal();
  const { user } = useAuth();
  const [events, setEvents] = useState(null);
  const [users, setUsers] = useState({});
  const [bookings, setBookings] = useState([]);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState({});
  const [sending, setSending] = useState(null);
  // Relance WhatsApp (modèle MARKETING : le client doit avoir accepté les offres sur WhatsApp).
  const [waSent, setWaSent] = useState({});
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    const since = new Date(Date.now() - DAYS * 864e5).toISOString();
    Promise.all([
      db.list(Collections.EVENTS, [Query.equal("event", "abandon"), Query.greaterThanEqual("createdAt", since), Query.orderDesc("createdAt"), Query.limit(2000)]),
      db.listAll(Collections.RESERVATIONS, [Query.greaterThanEqual("$createdAt", since)]),
    ])
      .then(async ([ev, res]) => {
        setEvents(ev.documents);
        setBookings(res.documents);
        const ids = [...new Set(ev.documents.map((e) => e.userId).filter(Boolean))];
        if (ids.length) {
          const found = await lookupUsers(ids);
          setUsers(Object.fromEntries(found.users.map((u) => [u.$id, u])));
        }
      })
      .catch(setError);
  }, []);

  // Un abandon par (visiteur, package), le plus récent ; « a réservé » si une
  // réservation du même compte sur le même package a suivi.
  const rows = useMemo(() => {
    if (!events) return [];
    const map = new Map();
    for (const e of events) {
      const who = e.userId || `session:${e.sessionId}`;
      const key = `${who}|${e.targetId}`;
      if (!map.has(key)) map.set(key, { ...e, who, count: 0 });
      map.get(key).count += 1;
    }
    return [...map.values()].map((r) => ({
      ...r,
      user: r.userId ? users[r.userId] : null,
      booked: bookings.some((b) => b.userId === r.userId && b.packageId === r.targetId && (b.$createdAt || "") >= (r.createdAt || "")),
    }));
  }, [events, users, bookings]);

  const identified = rows.filter((r) => r.user);
  const recovered = rows.filter((r) => r.booked).length;
  // « À relancer » : client identifié, sans réservation ensuite, pas encore relancé depuis cette page.
  const toFollow = identified.filter((r) => !r.booked && sent[r.who + r.targetId] !== "ok");
  const visible = filter === "identified" ? identified : filter === "todo" ? toFollow : rows;
  const pct = rows.length ? Math.round((recovered / rows.length) * 1000) / 10 : 0;

  const relaunch = async (r) => {
    setSending(r.who + r.targetId);
    try {
      await sendAbandonFollowup(r.userId, r.targetId);
      setSent((s) => ({ ...s, [r.who + r.targetId]: "ok" }));
    } catch (e) {
      setSent((s) => ({ ...s, [r.who + r.targetId]: e.message || "Échec" }));
    } finally {
      setSending(null);
    }
  };

  const relaunchWa = async (r) => {
    const k = r.who + r.targetId;
    setSending(`wa:${k}`);
    try {
      await waAbandonFollowup(r.userId, r.targetId);
      setWaSent((s) => ({ ...s, [k]: "ok" }));
    } catch (e) {
      setWaSent((s) => ({ ...s, [k]: e.message || "Échec" }));
    } finally {
      setSending(null);
    }
  };

  return (
    <Page
      title="Relances — réservations non finalisées"
      subtitle={`Visiteurs qui ont ouvert le formulaire de réservation sans l'envoyer, sur les ${DAYS} derniers jours.`}
      actions={canEditCatalog(user) && (
        // Admin : le contenu du template (Mail Manager) ; conseiller : le choix du template (Paramètres).
        <Link to={hasRole(user, "admin") ? "/dashboard/mail?trigger=booking_abandoned" : "/dashboard/settings?rubrique=notifications"} className="res-btn">
          <Mail size={14} aria-hidden="true" /> Template « Réservation non finalisée »
        </Link>
      )}
    >
      <ErrorNote error={error} />
      <Kpis
        items={[
          { label: "Abandons", value: events ? rows.length : "—", hint: `${DAYS} derniers jours` },
          { label: "Clients identifiés", value: events ? identified.length : "—", hint: "relançables par email" },
          { label: "Anonymes", value: events ? rows.length - identified.length : "—", hint: "non connectés" },
          { label: "Ont réservé ensuite", value: events ? recovered : "—", hint: rows.length ? `${pct.toLocaleString("fr-FR")} % des abandons` : "" },
        ]}
      />
      <Card flush label="Réservations non finalisées">
        <div className="ops-card-bar">
          <Chips
            value={filter}
            onChange={setFilter}
            options={[
              { key: "all", label: "Tous", count: events ? rows.length : undefined },
              { key: "identified", label: "Identifiés", count: events ? identified.length : undefined },
              { key: "todo", label: "À relancer", count: events ? toFollow.length : undefined },
            ]}
          />
        </div>
        {!events ? (
          <Loading rows={6} cols={6} />
        ) : visible.length === 0 ? (
          <Empty icon={ShoppingCart} title={rows.length ? "Aucune ligne avec ce filtre" : "Aucune réservation abandonnée sur la période"} />
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 820 }}>
              <thead><tr><th>Date</th><th>Visiteur</th><th>Voyage</th><th className="num">Tentatives</th><th>Suite</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {visible.map((r) => {
                  const k = r.who + r.targetId;
                  return (
                    <tr key={k}>
                      <td className="nowrap" style={{ color: "var(--adm-text-2)", fontVariantNumeric: "tabular-nums" }}>{dateFr(r.createdAt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                      <td>
                        {r.user ? (
                          <div className="ops-2l">
                            <button className="adm-link mid" onClick={() => openClient({ email: r.user.email, name: r.user.name })}>{r.user.name || r.user.email}</button>
                            <span className="s">{r.user.email}</span>
                          </div>
                        ) : (
                          <div className="ops-2l">
                            <span style={{ color: "var(--adm-text-2)" }}>Visiteur anonyme</span>
                            <span className="s">{r.device || "appareil inconnu"}</span>
                          </div>
                        )}
                      </td>
                      <td>
                        {r.targetId ? <button className="adm-link plain" style={{ textDecoration: "underline", textUnderlineOffset: 2 }} onClick={() => openPackage(r.targetId)}>{r.label || r.targetId}</button> : r.label}
                      </td>
                      <td className="num">{r.count}</td>
                      <td>{r.booked ? <Badge cls="ok">A réservé</Badge> : <Badge cls="muted">Pas de réservation</Badge>}</td>
                      <td style={{ textAlign: "right" }}>
                        {r.user && !r.booked && (
                          <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                            {sent[k] && sent[k] !== "ok" && <span className="ops-danger-text" style={{ fontSize: 12, maxWidth: 260 }}>{sent[k]}</span>}
                            {waSent[k] && waSent[k] !== "ok" && <span className="ops-danger-text" style={{ fontSize: 12, maxWidth: 260 }}>WhatsApp : {waSent[k]}</span>}
                            <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                              {sent[k] === "ok" ? (
                                <span className="ops-ok-text" style={{ fontSize: 12.5, fontWeight: 500, display: "inline-flex", alignItems: "center", gap: 4 }}>Email envoyé <CheckIcon size={13} strokeWidth={2} /></span>
                              ) : (
                                <button className="res-btn small" disabled={sending === k} onClick={() => relaunch(r)}><Send size={13} strokeWidth={1.8} /> Relancer</button>
                              )}
                              {waSent[k] === "ok" ? (
                                <span className="ops-ok-text" style={{ fontSize: 12.5, fontWeight: 500, display: "inline-flex", alignItems: "center", gap: 4 }}>WhatsApp en file <CheckIcon size={13} strokeWidth={2} /></span>
                              ) : (
                                <button
                                  className="res-btn small"
                                  disabled={sending === `wa:${k}`}
                                  onClick={() => relaunchWa(r)}
                                  title="Modèle WhatsApp « Réservation abandonnée » (catégorie MARKETING) : seulement si le client a accepté les offres sur WhatsApp."
                                >
                                  <MessageCircle size={13} strokeWidth={1.8} /> Relancer sur WhatsApp
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
