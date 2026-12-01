// Onglet « Follow Me Pass » du détail d'une réservation : le conseiller active
// le Pass (Follow Me Traveller, followmetravel.ma), renseigne les contacts sur
// place, copie le lien du client et publie des alertes (push + e-mail).
import { useEffect, useState } from "react";
import { BellRing, Compass, Copy, ExternalLink, Plus, Save, Send, Trash2 } from "lucide-react";
import { useOpsStyles, dateFr } from "../../services/opsFormat";
import { ALERT_LEVEL_LABELS, addPassAlert, getPass, savePass } from "../../services/traveller";
import { Badge } from "../ops/OpsUI";

const LEVEL_BADGE = { info: "info", action: "warn", resolved: "ok" };

export default function PassTab({ res, notify }) {
  useOpsStyles();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ advisor: "", emergency: [] });
  const [alert, setAlert] = useState({ level: "info", title: "", body: "", email: true });
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let live = true;
    getPass(res.$id)
      .then((r) => {
        if (!live) return;
        setData(r);
        setForm({ advisor: r.pass?.advisor || "", emergency: r.pass?.emergency || [] });
      })
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [res.$id]);

  const run = async (label, fn) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      notify(e?.message || "Action impossible", "error");
    } finally {
      setBusy("");
    }
  };

  const save = (active) => run("save", async () => {
    const r = await savePass(res.$id, { active, advisor: form.advisor, emergency: form.emergency });
    setData(r);
    notify(active ? "Follow Me Pass enregistré ✓" : "Follow Me Pass désactivé ✓");
  });

  const publish = () => run("alert", async () => {
    const r = await addPassAlert(res.$id, alert);
    setData(r);
    setAlert({ level: "info", title: "", body: "", email: alert.email });
    notify(r.emailed ? "Alerte publiée et envoyée par e-mail ✓" : "Alerte publiée dans le Pass ✓");
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.url);
      notify("Lien du Pass copié ✓");
    } catch {
      notify("Copie impossible : sélectionnez le lien à la main", "error");
    }
  };

  const setContact = (i, k) => (e) => setForm((f) => ({ ...f, emergency: f.emergency.map((c, j) => (j === i ? { ...c, [k]: e.target.value } : c)) }));

  if (error) return <div className="ops-alert danger">{error.message || String(error)}</div>;
  if (!data) return <div className="ops-muted">Chargement…</div>;

  const active = !!data.pass?.active;
  const cancelled = res.status === "cancelled";

  return (
    <div>
      <div className="res-tab-header">
        <div className="res-tab-header-title"><Compass size={16} />Follow Me Pass</div>
        <div className="res-tab-header-actions">
          {active ? <Badge cls="ok">Actif</Badge> : data.pass ? <Badge cls="muted">Désactivé</Badge> : <Badge cls="muted">Pas encore activé</Badge>}
        </div>
      </div>

      <p className="ops-muted" style={{ marginBottom: 12 }}>
        L'accompagnement sur place de Follow Me Traveller : le client ouvre son Pass sur followmetravel.ma avec un lien propre au Pass. Il y trouve le programme du jour, ses documents de voyage (programme, bons d'hôtel, contrat, jamais la facture), vos alertes et les contacts ci-dessous.
      </p>

      {cancelled && <div className="ops-alert warn">Dossier annulé : le Pass n'est plus accessible au client.</div>}

      {data.url && active && (
        <div className="ops-alert ok" style={{ marginBottom: 12, alignItems: "center" }}>
          <Compass size={16} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <b>Lien du client</b>
            <div className="ops-muted" style={{ wordBreak: "break-all", userSelect: "all" }}>{data.url}</div>
          </div>
          <button className="res-btn small" onClick={copy}><Copy size={13} /> Copier</button>
          <a className="res-btn small" href={data.url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Ouvrir</a>
        </div>
      )}

      <h4 className="qv-h">Contacts sur place</h4>
      <div className="ops-form">
        <label style={{ gridColumn: "1 / -1" }}>Conseiller ou ambassadeur référent
          <input value={form.advisor} onChange={(e) => setForm((f) => ({ ...f, advisor: e.target.value }))} placeholder="ex : Youssef, ambassadeur à Tunis" />
        </label>
      </div>
      {form.emergency.map((c, i) => (
        <div key={i} className="ops-form" style={{ marginTop: 6, alignItems: "end" }}>
          <label>Libellé
            <input value={c.label} onChange={setContact(i, "label")} placeholder="Ambassadeur, hôtel, guide…" />
          </label>
          <label>Téléphone
            <input value={c.phone} onChange={setContact(i, "phone")} placeholder="+216 …" inputMode="tel" />
          </label>
          <button className="res-btn small" aria-label="Retirer ce contact" onClick={() => setForm((f) => ({ ...f, emergency: f.emergency.filter((_, j) => j !== i) }))}><Trash2 size={13} /></button>
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <button className="res-btn small" disabled={form.emergency.length >= 8} onClick={() => setForm((f) => ({ ...f, emergency: [...f.emergency, { label: "", phone: "" }] }))}><Plus size={13} /> Ajouter un contact</button>
        <button className="res-btn primary small" disabled={!!busy || cancelled} onClick={() => save(true)}><Save size={13} /> {busy === "save" ? "Enregistrement…" : active ? "Enregistrer" : "Activer le Pass"}</button>
        {active && <button className="res-btn small" disabled={!!busy} onClick={() => save(false)}>Désactiver</button>}
      </div>
      <p className="ops-muted" style={{ marginTop: 6 }}>Les contacts sans numéro valide ne sont pas gardés. Le téléphone et le WhatsApp de l'agence s'affichent toujours.</p>

      {active && (
        <>
          <h4 className="qv-h" style={{ marginTop: 18 }}><BellRing size={14} style={{ verticalAlign: -2 }} /> Nouvelle alerte</h4>
          <div className="ops-form">
            <label>Type
              <select value={alert.level} onChange={(e) => setAlert((a) => ({ ...a, level: e.target.value }))}>
                {Object.entries(ALERT_LEVEL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label style={{ gridColumn: "span 2" }}>Titre
              <input value={alert.title} maxLength={140} onChange={(e) => setAlert((a) => ({ ...a, title: e.target.value }))} placeholder="Vol retour avancé de 45 min" />
            </label>
            <label style={{ gridColumn: "1 / -1" }}>Message
              <textarea rows={3} value={alert.body} maxLength={2000} onChange={(e) => setAlert((a) => ({ ...a, body: e.target.value }))} placeholder="Ce qui change et ce que l'équipe a déjà fait." />
            </label>
            <label style={{ gridColumn: "1 / -1", flexDirection: "row", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={alert.email} onChange={(e) => setAlert((a) => ({ ...a, email: e.target.checked }))} style={{ width: "auto" }} />
              Envoyer aussi par e-mail (le client reçoit toujours une notification s'il les a activées)
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
            <button className="res-btn primary small" disabled={!!busy || alert.title.trim().length < 3} onClick={publish}><Send size={13} /> {busy === "alert" ? "Publication…" : "Publier l'alerte"}</button>
          </div>

          <h4 className="qv-h" style={{ marginTop: 18 }}>Alertes publiées</h4>
          {data.alerts.length === 0 ? (
            <p className="ops-muted">Aucune alerte pour l'instant.</p>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {data.alerts.map((a) => (
                <div key={a.id} className="ops-alert" style={{ alignItems: "flex-start" }}>
                  <Badge cls={LEVEL_BADGE[a.level] || "muted"}>{ALERT_LEVEL_LABELS[a.level] || a.level}</Badge>
                  <div style={{ minWidth: 0 }}>
                    <b>{a.title}</b>
                    {a.body && <div style={{ whiteSpace: "pre-wrap" }}>{a.body}</div>}
                    <div className="ops-muted">{dateFr(a.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {a.createdBy || "équipe"} · {a.read ? "lue par le client" : "pas encore lue"}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
