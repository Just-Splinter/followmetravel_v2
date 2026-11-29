import { useCallback, useEffect, useMemo, useState } from "react";
import { useDetailModal } from "../../services/detailModal";
import { ScrollText } from "lucide-react";
import { listAudit } from "../../services/operations";
import { useTeam } from "../../services/opsFormat";
import { describeChanges } from "../../services/auditFormat";
import { Badge, Card, Empty, ErrorNote, Loading, Page, SearchField } from "../../components/ops/OpsUI";

const PAGE = 50;
const ACTIONS = {
  create: ["ok", "Création"], update: ["info", "Modification"], delete: ["danger", "Suppression"],
  note: ["warn", "Note"], email: ["muted", "Email"], document: ["muted", "Document"],
};
const COLLECTIONS = {
  reservations: "Réservation", products: "Package / réglage", hotels: "Hôtel", clients: "Client", users: "Compte",
  email_templates: "Template email", destinations: "Destination", tours: "Circuit (supprimé)", adventures: "Thème",
  team: "Équipe (site)", testimonials: "Avis", news: "Actualité", integrations: "Intégration (clé API)",
};

const summarize = (e, nameOf) => e.message || describeChanges(e.changes, { nameOf });

/** 12/11 10:48 (année ajoutée si ce n'est pas l'année en cours). */
const stamp = (at) => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at || "—";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", ...(sameYear ? {} : { year: "2-digit" }), hour: "2-digit", minute: "2-digit" });
};

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// Collections qui ont une fiche dans la modale de détail.
const OPENABLE = { reservations: "openReservation", products: "openPackage", hotels: "openHotel" };

export default function AuditPage() {
  const detail = useDetailModal();
  const team = useTeam();
  const [collection, setCollection] = useState("");
  const [userId, setUserId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // Auteurs rencontrés dans le journal (l'équipe actuelle ne couvre pas les comptes supprimés ou clients).
  const [seen, setSeen] = useState({});

  const load = useCallback(() => {
    listAudit({ collection, userId, limit: PAGE, offset: page * PAGE }).then((d) => {
      setError(null);
      setData(d);
      setSeen((prev) => {
        const next = { ...prev };
        for (const e of d.entries) if (e.userId && !next[e.userId]) next[e.userId] = e.userName || e.userId;
        return next;
      });
    }).catch(setError);
  }, [collection, userId, page]);
  useEffect(load, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  // Noms des membres : équipe actuelle + auteurs rencontrés dans le journal.
  const names = useMemo(() => {
    const map = { ...seen };
    for (const u of team) map[u.$id] = u.name || u.email;
    return map;
  }, [seen, team]);
  const members = useMemo(() => Object.entries(names).sort((a, b) => a[1].localeCompare(b[1], "fr")), [names]);
  const nameOf = useCallback((id) => names[id], [names]);

  // La recherche filtre la page chargée (l'API filtre par élément et par membre).
  const entries = useMemo(() => {
    const list = data?.entries || [];
    const needle = norm(q.trim());
    if (!needle) return list;
    return list.filter((e) =>
      [e.userName, COLLECTIONS[e.collection] || e.collection, e.documentId, summarize(e, nameOf), (ACTIONS[e.action] || [])[1] || e.action].some((f) => norm(f).includes(needle)),
    );
  }, [data, q, nameOf]);
  const first = data && data.total ? page * PAGE + 1 : 0;
  const last = data ? Math.min(data.total, page * PAGE + data.entries.length) : 0;

  return (
    <Page title="Journal d'activité" subtitle="Qui a modifié quoi, et quand — réservations, paiements, catalogue, comptes, emails envoyés.">
      <ErrorNote error={error} />
      <Card flush label="Journal">
        <div className="ops-card-bar">
          <SearchField small value={q} onChange={setQ} placeholder="Élément, référence, détail…" label="Rechercher dans la page du journal" style={{ flex: "1 1 220px", maxWidth: 300 }} />
          <label className="ops-select">
            Membre
            <select value={userId} onChange={(e) => { setUserId(e.target.value); setPage(0); }}>
              <option value="">Tous</option>
              {members.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="ops-select">
            Élément
            <select value={collection} onChange={(e) => { setCollection(e.target.value); setPage(0); }}>
              <option value="">Tous</option>
              {Object.entries(COLLECTIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </div>
        {!data ? (
          <Loading rows={8} cols={5} />
        ) : entries.length === 0 ? (
          <Empty icon={ScrollText} title={data.entries.length ? "Aucune entrée de cette page ne correspond" : "Aucune activité enregistrée"} />
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 860 }}>
              <thead><tr><th>Date</th><th>Membre</th><th>Action</th><th>Élément</th><th>Détail</th></tr></thead>
              <tbody>
                {entries.map((e) => {
                  const [cls, label] = ACTIONS[e.action] || ["muted", e.action];
                  return (
                    <tr key={e.id}>
                      <td className="nowrap" style={{ color: "var(--adm-text-2)", fontVariantNumeric: "tabular-nums" }} title={new Date(e.at).toLocaleString("fr-FR")}>{stamp(e.at)}</td>
                      <td className="nowrap">{e.userName || <span style={{ color: "var(--adm-text-2)" }}>Système</span>}</td>
                      <td><Badge cls={cls}>{label}</Badge></td>
                      <td>
                        <div className="ops-2l">
                          <span className="s">{COLLECTIONS[e.collection] || e.collection}</span>
                          {OPENABLE[e.collection] && e.action !== "delete"
                            ? <button className="adm-link ops-mono" onClick={() => detail[OPENABLE[e.collection]](e.documentId)}>{e.documentId}</button>
                            : <span className="ops-mono" style={{ color: "var(--adm-text-2)" }}>{e.documentId}</span>}
                        </div>
                      </td>
                      <td style={{ color: "var(--adm-text-2)", maxWidth: 520, overflowWrap: "anywhere" }}>{summarize(e, nameOf)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > 0 && (
          <div className="ops-pager">
            <span><b>{first} – {last}</b> sur {data.total.toLocaleString("fr-FR")} · {PAGE} par page{pages > 1 ? ` · page ${page + 1} / ${pages}` : ""}</span>
            <div className="nav">
              <button className="res-btn small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Précédent</button>
              <button className="res-btn small" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Suivant</button>
            </div>
          </div>
        )}
      </Card>
    </Page>
  );
}
