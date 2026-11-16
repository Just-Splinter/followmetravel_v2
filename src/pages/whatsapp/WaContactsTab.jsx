import { useEffect, useState } from "react";
import { Badge, Card, Chips, ErrorNote, SearchField } from "../../components/ops/OpsUI";
import { CONSENT_SOURCES, listContacts, updateContact } from "../../services/whatsapp";
import { Msg } from "./WaShared";

const FILTERS = [
  { key: "", label: "Tous" },
  { key: "utility", label: "Suivi de dossier accepté" },
  { key: "marketing", label: "Offres acceptées" },
  { key: "stopped", label: "Offres arrêtées" },
];
const PAGE = 50;
const fmt = (iso) => (iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "");

function Consent({ title, ok, at, source, proof, status }) {
  return (
    <div>
      <div className="wa-row">
        <span>{title}</span>
        {status === "stopped" ? <Badge cls="danger">Arrêtées dans WhatsApp</Badge> : status === "opted_out" ? <Badge cls="muted">Retirées</Badge> : ok ? <Badge cls="ok">Oui</Badge> : <Badge cls="muted">Non</Badge>}
      </div>
      {ok && (
        <span className="wa-muted">
          {fmt(at)}{source ? ` · ${CONSENT_SOURCES[source] || source}` : ""}
          {proof ? <> · « {proof} »</> : null}
        </span>
      )}
    </div>
  );
}

/**
 * Contacts WhatsApp et du chat, avec la preuve de chaque consentement (date,
 * source, texte accepté). Les consentements ne se modifient pas ici : seul
 * le client les donne ou les retire (site, espace client, WhatsApp).
 */
export default function WaContactsTab() {
  const [search, setSearch] = useState("");
  const [consent, setConsent] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      listContacts({ search: search.trim() || undefined, consent: consent || undefined, limit: PAGE, offset })
        .then((r) => alive && (setData(r), setError(null)))
        .catch((e) => alive && setError(e));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [search, consent, offset, version]);

  const toggleBlock = async (c) => {
    setMsg(null);
    try {
      await updateContact(c.id, { blocked: !c.blocked });
      setMsg({ tone: "ok", text: c.blocked ? "Contact débloqué." : "Contact bloqué : plus aucun envoi ni réponse de l'assistant." });
      setVersion((n) => n + 1);
    } catch (e) {
      setMsg({ tone: "danger", text: e?.message || "Action impossible." });
    }
  };

  const total = data?.total ?? 0;
  return (
    <Card flush label="Contacts et consentements">
      <div className="ops-card-bar">
        <SearchField small value={search} onChange={(v) => { setSearch(v); setOffset(0); }} placeholder="Nom, numéro, email" label="Rechercher un contact" />
        <div className="wa-filters"><Chips options={FILTERS} value={consent} onChange={(v) => { setConsent(v); setOffset(0); }} /></div>
        <span className="ops-spacer" />
        <span className="ops-card-note">{total} contact{total > 1 ? "s" : ""}</span>
      </div>
      <div style={{ padding: "0 14px" }}><Msg msg={msg} /></div>
      <ErrorNote error={error} />
      <div className="wa-table-wrap">
        <table className="ops-table">
          <thead><tr><th>Contact</th><th>Suivi de dossier</th><th>Offres</th><th>Dernier message</th><th /></tr></thead>
          <tbody>
            {(data?.contacts || []).map((c) => (
              <tr key={c.id}>
                <td>
                  <div className="ops-2l">
                    <b>{c.name || c.username || "Sans nom"}</b>
                    <span className="s">{[c.phone, c.email, c.hasBsuid && "identifiant WhatsApp (BSUID)"].filter(Boolean).join(" · ") || "visiteur du site"}</span>
                  </div>
                </td>
                <td><Consent title="" ok={c.utility.optIn} at={c.utility.at} source={c.utility.source} proof={c.utility.proof} /></td>
                <td><Consent title="" ok={c.marketing.status === "opted_in"} status={c.marketing.status} at={c.marketing.at} source={c.marketing.source} proof={c.marketing.proof} /></td>
                <td className="nowrap wa-muted">{fmt(c.lastInboundAt) || "—"}</td>
                <td style={{ textAlign: "right" }}>
                  <button type="button" className={`res-btn small ${c.blocked ? "" : "ghost"}`} onClick={() => toggleBlock(c)}>{c.blocked ? "Débloquer" : "Bloquer"}</button>
                </td>
              </tr>
            ))}
            {data && !data.contacts?.length && <tr><td colSpan={5} className="wa-muted">Aucun contact.</td></tr>}
          </tbody>
        </table>
      </div>
      {total > PAGE && (
        <div className="ops-card-bar">
          <button type="button" className="res-btn ghost small" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Précédents</button>
          <span className="ops-card-note">{offset + 1}–{Math.min(total, offset + PAGE)} sur {total}</span>
          <button type="button" className="res-btn ghost small" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>Suivants</button>
        </div>
      )}
    </Card>
  );
}
