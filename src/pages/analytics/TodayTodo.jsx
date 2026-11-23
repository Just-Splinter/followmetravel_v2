import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import db, { Collections, Query } from "../../services/database";
import { getPlanning, getReceivables, lookupUsers } from "../../services/operations";
import { travelersStatus } from "../../services/travelers";
import { rolesOf } from "../../services/roles";
import { useAuth } from "../../context/AuthContext";
import { findNav } from "../../components/adminNav";
import { reviewQueue } from "../../services/bookingLogic";
import { Skeleton } from "../../components/skeleton/Skeleton";

const nf = (n) => new Intl.NumberFormat("fr-FR").format(Math.round(Number(n) || 0));
const iso = (d) => d.toISOString().slice(0, 10);
const dayMonth = (s) => new Date(`${s}T00:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

// Fenêtres des cartes : mêmes règles que les écrans ciblés.
const PASSPORT_DAYS = 30; // départs à venir dont les dossiers sont contrôlés
const FOLLOWUP_DAYS = 30; // période de la page Relances

/** Réservations en attente : même compte que le badge de la barre latérale. */
async function loadPending() {
  const total = await db.count(Collections.RESERVATIONS, [Query.equal("status", "pending")]);
  return {
    count: total,
    tone: "brand",
    hint: total ? "à rappeler / confirmer" : "aucune demande en attente",
  };
}

/**
 * Pré-réservations « à étudier » au-delà du délai d'alerte : elles bloquent leurs places
 * tant que personne ne les traite (rien n'est libéré automatiquement, audit E2).
 */
async function loadReviewLate() {
  const { documents } = await db.list(Collections.RESERVATIONS, [Query.equal("status", "pending"), Query.equal("bookingStep", "review"), Query.limit(200)]);
  const late = reviewQueue(documents).filter((q) => q.overdue);
  const seats = late.reduce((a, q) => a + (Number(q.r.totalPax) || 0), 0);
  return {
    count: late.length,
    tone: "danger",
    hint: late.length ? `${nf(seats)} place${seats > 1 ? "s" : ""} bloquée${seats > 1 ? "s" : ""} · à traiter ou libérer` : "aucune demande en retard",
    // Une seule demande : on ouvre directement le dossier.
    to: late.length === 1 ? `/dashboard/reservations?open=${encodeURIComponent(late[0].r.$id)}` : null,
  };
}

/** Échéances en retard : synthèse de l'échéancier (/v1/finance/receivables). */
async function loadOverdue() {
  const { summary } = await getReceivables();
  const count = Number(summary?.overdueCount) || 0;
  return {
    count,
    tone: "danger",
    hint: count ? `${nf(summary.overdue)} DH à encaisser` : "aucun retard de paiement",
  };
}

/**
 * Passeports à vérifier : voyageurs manquants ou passeports à problème
 * (même règle que le détail d'un départ du planning) sur les départs des
 * PASSPORT_DAYS prochains jours.
 */
async function loadPassports() {
  const from = new Date();
  const to = new Date();
  to.setDate(to.getDate() + PASSPORT_DAYS);
  const { departures = [] } = await getPlanning(iso(from), iso(to));
  const deps = departures.filter((d) => d.dossiers > 0 && d.reservationIds?.length);
  const ids = deps.flatMap((d) => d.reservationIds);
  if (!ids.length) return { count: 0, tone: "info", hint: `aucun départ sous ${PASSPORT_DAYS} jours` };
  const { documents } = await db.listAll(Collections.RESERVATIONS, [Query.equal("$id", ids)]);
  const byId = new Map(documents.filter((r) => r.status !== "cancelled").map((r) => [r.$id, r]));
  let count = 0;
  let dossiers = 0;
  let first = null;
  for (const d of [...deps].sort((a, b) => a.start.localeCompare(b.start))) {
    for (const id of d.reservationIds) {
      const r = byId.get(id);
      if (!r) continue;
      const t = travelersStatus(r);
      if (t.complete) continue;
      count += t.missing + t.issues.length;
      dossiers += 1;
      if (!first) first = d.start;
    }
  }
  return {
    count,
    tone: "info",
    hint: count
      ? `${dossiers} dossier${dossiers > 1 ? "s" : ""} · départ du ${dayMonth(first)}`
      : `rien à signaler sous ${PASSPORT_DAYS} jours`,
  };
}

/**
 * Relances possibles : réservations abandonnées par un client identifié,
 * non suivies d'une réservation (même calcul que la page Relances).
 */
async function loadFollowups() {
  const since = new Date(Date.now() - FOLLOWUP_DAYS * 864e5).toISOString();
  const [ev, res] = await Promise.all([
    db.list(Collections.EVENTS, [Query.equal("event", "abandon"), Query.greaterThanEqual("createdAt", since), Query.orderDesc("createdAt"), Query.limit(2000)]),
    db.listAll(Collections.RESERVATIONS, [Query.greaterThanEqual("$createdAt", since)]),
  ]);
  // Un abandon par (client, voyage), le plus récent.
  const latest = new Map();
  for (const e of ev.documents) {
    if (!e.userId) continue;
    const key = `${e.userId}|${e.targetId}`;
    if (!latest.has(key)) latest.set(key, e);
  }
  const ids = [...new Set([...latest.values()].map((e) => e.userId))];
  const known = ids.length ? new Set((await lookupUsers(ids)).users.map((u) => u.$id)) : new Set();
  let count = 0;
  for (const e of latest.values()) {
    if (!known.has(e.userId)) continue;
    const booked = res.documents.some((b) => b.userId === e.userId && b.packageId === e.targetId && (b.$createdAt || "") >= (e.createdAt || ""));
    if (!booked) count += 1;
  }
  return {
    count,
    tone: "neutral",
    hint: count ? "réservations non finalisées" : `aucune relance sur ${FOLLOWUP_DAYS} jours`,
  };
}

const CARDS = [
  { key: "reviewLate", title: "Demandes en retard", to: "/dashboard/reservations?status=pending", load: loadReviewLate },
  { key: "pending", title: "Demandes en attente", to: "/dashboard/reservations?status=pending", load: loadPending },
  { key: "overdue", title: "Échéances en retard", to: "/dashboard/echeancier", load: loadOverdue },
  { key: "passports", title: "Passeports à vérifier", to: "/dashboard/planning", load: loadPassports },
  { key: "followups", title: "Relances possibles", to: "/dashboard/relances", load: loadFollowups },
];

/** L'écran ciblé est-il ouvert à l'un des rôles de l'utilisateur ? (adminNav.js) */
function canOpen(user, to) {
  const roles = findNav(to.split("?")[0])?.item.roles;
  if (!roles) return false;
  return rolesOf(user).some((r) => roles.includes(r));
}

/**
 * « À traiter aujourd'hui » : raccourcis vers les écrans de gestion, avec le
 * nombre d'éléments en attente. Une carte n'apparaît que si son écran est
 * accessible au rôle et si son chiffre a pu être lu (jamais de valeur par
 * défaut en cas d'erreur).
 */
export default function TodayTodo({ reloadKey = 0 }) {
  const { user } = useAuth() || {};
  const visible = CARDS.filter((c) => canOpen(user, c.to));
  const visibleKeys = visible.map((c) => c.key).join(",");
  // Résultats rattachés à leur « génération » (cartes visibles + actualisation) :
  // une nouvelle génération repart en chargement sans setState synchrone.
  const gen = `${visibleKeys}|${reloadKey}`;
  const [results, setResults] = useState({ gen: null, values: {} });

  useEffect(() => {
    let alive = true;
    const keys = visibleKeys ? visibleKeys.split(",") : [];
    const put = (key, value) =>
      alive && setResults((r) => ({ gen, values: { ...(r.gen === gen ? r.values : {}), [key]: value } }));
    for (const card of CARDS.filter((c) => keys.includes(c.key))) {
      card.load()
        .then((v) => put(card.key, v))
        .catch((e) => {
          console.warn(`[TodayTodo] ${card.key}`, e);
          put(card.key, { error: true });
        });
    }
    return () => {
      alive = false;
    };
  }, [gen, visibleKeys]);

  const state = results.gen === gen ? results.values : {};
  const cards = visible.filter((c) => !state[c.key]?.error);
  if (!cards.length) return null;

  return (
    <section className="td-root" aria-labelledby="td-title">
      <h2 id="td-title" className="td-title">À traiter aujourd'hui</h2>
      <div className="td-grid">
        {cards.map((c) => {
          const v = state[c.key];
          if (!v) {
            return (
              <div key={c.key} className="td-card is-loading" aria-hidden="true">
                <span className="td-count" />
                <span className="td-text">
                  <b>{c.title}</b>
                  <Skeleton width="60%" height={12} style={{ marginTop: 6 }} />
                </span>
              </div>
            );
          }
          return (
            <Link key={c.key} to={v.to || c.to} className="td-card">
              <span className={`td-count ${v.count ? v.tone : "zero"}`}>{nf(v.count)}</span>
              <span className="td-text">
                <b>{c.title}</b>
                <span>{v.hint}</span>
              </span>
              <ChevronRight size={15} className="td-chevron" aria-hidden="true" />
            </Link>
          );
        })}
      </div>
    </section>
  );
}
