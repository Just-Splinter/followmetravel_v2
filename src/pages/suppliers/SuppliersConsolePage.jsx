import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plug, Plus, Save, Search, Trash2, X } from "lucide-react";
import { dateFr, money } from "../../services/opsFormat";
import {
  DROP_LABELS, KIND_LABELS, UNIT_LABELS, addMarkup, deleteMarkup, deleteSupplier, getPricing, listSupplierLogs, listSuppliers, saveFx,
  saveSupplier, searchHotels, setSupplierCredentials, testSupplier,
} from "../../services/suppliers";
import { Badge, Card, Chips, Empty, ErrorNote, Loading, Page } from "../../components/ops/OpsUI";
import MappingPanel from "./MappingPanel";

const TABS = [
  { key: "suppliers", label: "Fournisseurs" },
  { key: "pricing", label: "Revente" },
  { key: "mapping", label: "Mapping" },
  { key: "search", label: "Tester une recherche" },
  { key: "logs", label: "Journal" },
];

const useToast = () => {
  const [toast, setToast] = useState(null);
  const notify = useCallback((msg, kind = "ok") => {
    setToast({ msg, kind });
    setTimeout(() => setToast(null), 3500);
  }, []);
  return [toast, notify];
};

/* ── Onglet Fournisseurs ───────────────────────────────────────────── */

function SupplierEditor({ initial, isNew, connectors, onClose, onSaved, notify }) {
  const [f, setF] = useState({ priority: 100, currency: "EUR", environment: "test", enabled: false, kind: "hotel", connector: connectors[0]?.id || "", settings: {}, ...initial });
  const [creds, setCreds] = useState({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const connector = connectors.find((c) => c.id === f.connector);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const run = async (label, fn) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy("");
    }
  };
  const save = () => run("save", async () => {
    await saveSupplier(f.id, { ...f, priority: Number(f.priority) });
    notify("Fournisseur enregistré ✓");
    onSaved();
    if (isNew) onClose();
  });
  const saveCreds = () => run("creds", async () => {
    await setSupplierCredentials(f.id, creds);
    setCreds({});
    notify("Accès enregistrés (chiffrés) ✓");
    onSaved();
  });
  const test = () => run("test", async () => {
    const r = await testSupplier(f.id);
    notify(r.message, r.ok ? "ok" : "error");
    onSaved();
  });
  const remove = () => run("delete", async () => {
    if (!window.confirm(`Supprimer ${f.name} avec son mapping et ses règles de revente ?`)) return;
    await deleteSupplier(f.id);
    notify("Fournisseur supprimé");
    onSaved();
    onClose();
  });

  return (
    <Card label={isNew ? "Nouveau fournisseur" : f.name}>
      <div className="res-tab-header">
        <div className="res-tab-header-title"><Plug size={16} />{isNew ? "Nouveau fournisseur" : f.name}</div>
        <div className="res-tab-header-actions"><button className="res-btn small" onClick={onClose}><X size={13} /> Fermer</button></div>
      </div>
      <ErrorNote error={error} />
      <div className="ops-form">
        <label>Identifiant
          <input value={f.id || ""} onChange={set("id")} disabled={!isNew} placeholder="ex. hotelbeds" />
        </label>
        <label>Nom
          <input value={f.name || ""} onChange={set("name")} placeholder="Nom affiché dans la Console" />
        </label>
        <label>Connecteur
          <select value={f.connector} onChange={set("connector")}>{connectors.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
        </label>
        <label>Produits
          <select value={f.kind} onChange={set("kind")}>{(connector?.kinds || []).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select>
        </label>
        <label>Environnement
          <select value={f.environment} onChange={set("environment")}><option value="test">Test (sandbox)</option><option value="live">Production (live)</option></select>
        </label>
        <label>Devise des prix nets
          <input value={f.currency} onChange={set("currency")} maxLength={3} style={{ textTransform: "uppercase" }} />
        </label>
        <label>Priorité (0 = d'abord)
          <input type="number" min={0} max={1000} value={f.priority} onChange={set("priority")} />
        </label>
        <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <input type="checkbox" checked={!!f.enabled} onChange={set("enabled")} style={{ width: "auto" }} /> Actif (ses offres sont proposées)
        </label>
        {(connector?.settingFields || []).map((s) => (
          <label key={s.key} style={{ gridColumn: "1 / -1" }}>{s.label}
            <input value={f.settings?.[s.key] || ""} onChange={(e) => setF((x) => ({ ...x, settings: { ...x.settings, [s.key]: e.target.value } }))} />
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        <button className="res-btn primary small" disabled={!!busy} onClick={save}><Save size={13} /> {busy === "save" ? "Enregistrement…" : "Enregistrer"}</button>
        {!isNew && <button className="res-btn small" disabled={!!busy} onClick={test}><Plug size={13} /> {busy === "test" ? "Test…" : "Tester la connexion"}</button>}
        {!isNew && <button className="res-btn small danger" style={{ marginLeft: "auto" }} disabled={!!busy} onClick={remove}><Trash2 size={13} /> Supprimer</button>}
      </div>

      {!isNew && (
        <>
          <h4 className="qv-h" style={{ marginTop: 18 }}><KeyRound size={14} style={{ verticalAlign: -2 }} /> Accès à l'API</h4>
          {connector?.credentialFields?.length ? (
            <>
              <p className="ops-muted">
                {initial.credentials?.set ? <>Accès enregistrés (se terminent par <b>{initial.credentials.last4}</b>). Ressaisir tous les champs pour les remplacer.</> : "Aucun accès enregistré."}
                {" "}Chiffrés en base ; jamais réaffichés.
              </p>
              <div className="ops-form">
                {connector.credentialFields.map((c) => (
                  <label key={c.key}>{c.label}
                    <input type={c.secret ? "password" : "text"} autoComplete="off" value={creds[c.key] || ""} onChange={(e) => setCreds((x) => ({ ...x, [c.key]: e.target.value }))} />
                  </label>
                ))}
              </div>
              <button className="res-btn small" style={{ marginTop: 8 }} disabled={!!busy} onClick={saveCreds}><KeyRound size={13} /> Enregistrer les accès</button>
            </>
          ) : (
            <p className="ops-muted">Ce connecteur ne demande aucun accès.</p>
          )}
        </>
      )}
    </Card>
  );
}

function SuppliersTab({ notify }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = useCallback(() => {
    listSuppliers().then(setData).catch(setError);
  }, []);
  useEffect(load, [load]);

  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading rows={4} cols={6} />;
  return (
    <>
      {editing && (
        <SupplierEditor key={editing.supplier.id || "new"} initial={editing.supplier} isNew={editing.isNew} connectors={data.connectors} onClose={() => setEditing(null)} onSaved={load} notify={notify} />
      )}
      <Card flush label="Fournisseurs">
        <div className="ops-card-bar">
          <span className="ops-muted">Un fournisseur = un connecteur (en code) + ses accès, son mapping et ses marges (ici).</span>
          <button className="res-btn primary small" style={{ marginLeft: "auto" }} onClick={() => setEditing({ isNew: true, supplier: {} })}><Plus size={13} /> Ajouter un fournisseur</button>
        </div>
        {data.suppliers.length === 0 ? (
          <Empty icon={Plug} title="Aucun fournisseur">Commencez par le fournisseur de démonstration pour essayer le mapping et les prix.</Empty>
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 860 }}>
              <thead><tr><th>Fournisseur</th><th>Produits</th><th>Environnement</th><th>Accès</th><th>Dernier test</th><th className="num">À mapper</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {data.suppliers.map((s) => (
                  <tr key={s.id}>
                    <td><div className="ops-2l"><span>{s.name} {s.enabled ? <Badge cls="ok">Actif</Badge> : <Badge cls="muted">Inactif</Badge>}</span><span className="s">{s.connectorLabel}</span></div></td>
                    <td>{KIND_LABELS[s.kind]}</td>
                    <td>{s.environment === "live" ? <Badge cls="warn">Production</Badge> : <Badge cls="info">Test</Badge>}</td>
                    <td>{s.credentials.set ? `…${s.credentials.last4}` : "—"}</td>
                    <td>{s.lastTest ? <div className="ops-2l"><span>{s.lastTest.ok ? <Badge cls="ok">OK</Badge> : <Badge cls="danger">Échec</Badge>}</span><span className="s">{dateFr(s.lastTest.at)}</span></div> : "—"}</td>
                    <td className="num">{s.pendingMappings ? <Badge cls="warn">{s.pendingMappings}</Badge> : "—"}</td>
                    <td className="nowrap"><button className="res-btn small" onClick={() => setEditing({ isNew: false, supplier: s })}>Configurer</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

/* ── Onglet Revente ────────────────────────────────────────────────── */

function PricingTab({ notify }) {
  const [data, setData] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [error, setError] = useState(null);
  const [fx, setFx] = useState({ currency: "", rateToMad: "", marginPercent: "0" });
  const [rule, setRule] = useState({ supplierId: "", kind: "hotel", countryCode: "", percent: "", fixedMad: "", unit: "booking" });
  useEffect(() => {
    getPricing().then(setData).catch(setError);
    listSuppliers().then((r) => setSuppliers(r.suppliers)).catch(() => {});
  }, []);
  const run = async (fn, ok) => {
    setError(null);
    try {
      setData(await fn());
      notify(ok);
    } catch (e) {
      setError(e);
    }
  };
  if (!data) return error ? <ErrorNote error={error} /> : <Loading rows={4} cols={4} />;
  const supplierName = (id) => (id ? suppliers.find((s) => s.id === id)?.name || id : "Tous les fournisseurs");
  return (
    <>
      <ErrorNote error={error} />
      <Card label="Taux de change">
        <p className="ops-muted" style={{ marginBottom: 10 }}>Prix net du fournisseur × taux = coût en DH. La marge de change couvre l'écart du jour du paiement. Sans taux pour sa devise, une offre n'est jamais montrée.</p>
        <table className="ops-table">
          <thead><tr><th>Devise</th><th className="num">1 unité =</th><th className="num">Marge de change</th><th>Mis à jour</th></tr></thead>
          <tbody>
            {data.fx.map((r) => (
              <tr key={r.currency}>
                <td>{r.currency}</td><td className="num">{r.rateToMad} DH</td><td className="num">{r.marginPercent} %</td>
                <td className="ops-muted">{r.updatedBy} · {dateFr(r.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="ops-form" style={{ marginTop: 10, alignItems: "end" }}>
          <label>Devise<input value={fx.currency} maxLength={3} placeholder="EUR" onChange={(e) => setFx((x) => ({ ...x, currency: e.target.value.toUpperCase() }))} /></label>
          <label>1 unité = … DH<input type="number" step="0.0001" value={fx.rateToMad} onChange={(e) => setFx((x) => ({ ...x, rateToMad: e.target.value }))} /></label>
          <label>Marge de change (%)<input type="number" step="0.1" value={fx.marginPercent} onChange={(e) => setFx((x) => ({ ...x, marginPercent: e.target.value }))} /></label>
          <button className="res-btn primary small" onClick={() => run(() => saveFx(fx.currency, { rateToMad: Number(fx.rateToMad), marginPercent: Number(fx.marginPercent) }), `Taux ${fx.currency} enregistré ✓`)}><Save size={13} /> Enregistrer le taux</button>
        </div>
      </Card>

      <Card label="Règles de revente">
        <p className="ops-muted" style={{ marginBottom: 10 }}>La règle la plus précise s'applique : fournisseur et pays, puis fournisseur, puis pays, puis la règle générale du type de produit.</p>
        {data.markups.length === 0 ? <p className="ops-muted">Aucune règle : les offres sont vendues au prix net converti (sans marge).</p> : (
          <table className="ops-table">
            <thead><tr><th>Fournisseur</th><th>Produits</th><th>Pays</th><th className="num">Marge</th><th className="num">Fixe</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {data.markups.map((m) => (
                <tr key={m.id}>
                  <td>{supplierName(m.supplierId)}</td><td>{KIND_LABELS[m.kind]}</td><td>{m.countryCode || "Tous"}</td>
                  <td className="num">{m.percent} %</td><td className="num">{m.fixedMad ? `${money(m.fixedMad)} ${UNIT_LABELS[m.unit]}` : "—"}</td>
                  <td className="nowrap"><button className="res-btn small" aria-label="Supprimer la règle" onClick={() => run(() => deleteMarkup(m.id), "Règle supprimée")}><Trash2 size={13} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="ops-form" style={{ marginTop: 10, alignItems: "end" }}>
          <label>Fournisseur
            <select value={rule.supplierId} onChange={(e) => setRule((x) => ({ ...x, supplierId: e.target.value }))}>
              <option value="">Tous les fournisseurs</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label>Produits
            <select value={rule.kind} onChange={(e) => setRule((x) => ({ ...x, kind: e.target.value }))}>{Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label>Pays (ISO, vide = tous)<input value={rule.countryCode} maxLength={2} onChange={(e) => setRule((x) => ({ ...x, countryCode: e.target.value.toUpperCase() }))} /></label>
          <label>Marge (%)<input type="number" step="0.1" value={rule.percent} onChange={(e) => setRule((x) => ({ ...x, percent: e.target.value }))} /></label>
          <label>Montant fixe (DH)<input type="number" value={rule.fixedMad} onChange={(e) => setRule((x) => ({ ...x, fixedMad: e.target.value }))} /></label>
          <label>Unité du fixe
            <select value={rule.unit} onChange={(e) => setRule((x) => ({ ...x, unit: e.target.value }))}>{Object.entries(UNIT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <button className="res-btn primary small" onClick={() => run(() => addMarkup({ ...rule, supplierId: rule.supplierId || null, countryCode: rule.countryCode || null, percent: Number(rule.percent) || 0, fixedMad: Number(rule.fixedMad) || 0 }), "Règle ajoutée ✓")}><Plus size={13} /> Ajouter la règle</button>
        </div>
      </Card>
    </>
  );
}

/* ── Onglet Tester une recherche ───────────────────────────────────── */

function SearchTab() {
  const [suppliers, setSuppliers] = useState([]);
  const [q, setQ] = useState({ supplierId: "", country: "TN", city: "", checkIn: "", checkOut: "", adults: 2, children: "" });
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    listSuppliers().then((r) => setSuppliers(r.suppliers.filter((s) => s.kind === "hotel"))).catch(() => {});
  }, []);
  const set = (k) => (e) => setQ((x) => ({ ...x, [k]: e.target.value }));
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const children = q.children.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0);
      setResult(await searchHotels({ supplierId: q.supplierId || undefined, country: q.country, city: q.city, checkIn: q.checkIn, checkOut: q.checkOut, rooms: [{ adults: Number(q.adults), children }] }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const label = (entity, code) => result?.vocabulary?.[entity]?.[code]?.fr || code;
  return (
    <>
      <Card label="Recherche de test">
        <p className="ops-muted" style={{ marginBottom: 10 }}>La même recherche que le futur planificateur : les codes inconnus partent dans le Mapping, et vous voyez le prix de vente calculé.</p>
        <div className="ops-form" style={{ alignItems: "end" }}>
          <label>Fournisseur
            <select value={q.supplierId} onChange={set("supplierId")}>
              <option value="">Tous les fournisseurs actifs</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.enabled ? "" : " (inactif)"}</option>)}
            </select>
          </label>
          <label>Pays (ISO)<input value={q.country} maxLength={2} onChange={(e) => setQ((x) => ({ ...x, country: e.target.value.toUpperCase() }))} /></label>
          <label>Ville (facultatif)<input value={q.city} onChange={set("city")} /></label>
          <label>Arrivée<input type="date" value={q.checkIn} onChange={set("checkIn")} /></label>
          <label>Départ<input type="date" value={q.checkOut} onChange={set("checkOut")} /></label>
          <label>Adultes<input type="number" min={1} max={6} value={q.adults} onChange={set("adults")} /></label>
          <label>Âges des enfants<input value={q.children} placeholder="ex. 8, 12" onChange={set("children")} /></label>
          <button className="res-btn primary small" disabled={busy} onClick={go}><Search size={13} /> {busy ? "Recherche…" : "Rechercher"}</button>
        </div>
      </Card>
      <ErrorNote error={error} />
      {result && (
        <>
          <Card label="Fournisseurs interrogés">
            <table className="ops-table">
              <thead><tr><th>Fournisseur</th><th className="num">Tarifs reçus</th><th className="num">Montrés</th><th className="num">Codes à mapper</th><th>Écartés</th><th className="num">Temps</th></tr></thead>
              <tbody>
                {result.suppliers.map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}{s.error && <div className="ops-alert danger" style={{ marginTop: 4 }}>{s.error}</div>}</td>
                    <td className="num">{s.raw}</td><td className="num">{s.shown}</td>
                    <td className="num">{s.unmapped ? <Badge cls="warn">{s.unmapped}</Badge> : "0"}</td>
                    <td>{s.dropped.map((d) => `${d.count} : ${DROP_LABELS[d.reason] || d.reason.replace("fx_missing_", "taux manquant ")}`).join(" · ") || "—"}</td>
                    <td className="num">{(s.ms / 1000).toFixed(1)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card flush label="Offres montrées au client">
            {result.offers.length === 0 ? (
              <Empty icon={Search} title="Aucune offre montrée">Reliez les codes dans l'onglet Mapping, vérifiez le taux de change, puis relancez la recherche.</Empty>
            ) : (
              <div className="ops-scroll">
                <table className="ops-table" style={{ minWidth: 900 }}>
                  <thead><tr><th>Hôtel</th><th>Chambre et pension</th><th>Annulation</th><th className="num">Net</th><th className="num">Coût DH</th><th className="num">Change</th><th className="num">Marge</th><th className="num">Prix de vente</th></tr></thead>
                  <tbody>
                    {result.offers.flatMap((o) => o.rooms.map((r, i) => (
                      <tr key={r.rateKey}>
                        <td>{i === 0 ? <div className="ops-2l"><span>{o.hotel.name}</span><span className="s">{o.country} · {o.city}{o.hotel.source === "catalog" ? " · fiche du catalogue" : ""}</span></div> : null}</td>
                        <td>{label("room", r.room)} · {label("board", r.board)}{r.status !== "confirmed" && <> <Badge cls="warn">{label("status", r.status)}</Badge></>}</td>
                        <td>{r.refundable && r.freeCancellationUntil ? `Gratuite jusqu'au ${dateFr(r.freeCancellationUntil)}` : <Badge cls="muted">Non remboursable</Badge>}</td>
                        <td className="num">{r.net.amount} {r.net.currency}</td>
                        <td className="num">{money(r.price.netMad)}</td>
                        <td className="num">{money(r.price.fxMarginMad)}</td>
                        <td className="num">{money(r.price.markupMad)}</td>
                        <td className="num"><b>{money(r.price.totalMad)}</b></td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

/* ── Onglet Journal ────────────────────────────────────────────────── */

function LogsTab() {
  const [logs, setLogs] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    listSupplierLogs().then((r) => setLogs(r.logs)).catch(setError);
  }, []);
  if (error) return <ErrorNote error={error} />;
  if (!logs) return <Loading rows={6} cols={4} />;
  return (
    <Card flush label="Journal">
      {logs.length === 0 ? <Empty icon={Plug} title="Aucun appel pour l'instant" /> : (
        <div className="ops-scroll">
          <table className="ops-table" style={{ minWidth: 760 }}>
            <thead><tr><th>Quand</th><th>Fournisseur</th><th>Opération</th><th>Résultat</th><th className="num">Durée</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{dateFr(l.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  <td>{l.supplierId}</td>
                  <td>{l.operation === "test" ? "Test de connexion" : "Recherche d'hôtels"}<div className="ops-muted">{l.by}</div></td>
                  <td>{l.ok ? <Badge cls="ok">OK</Badge> : <Badge cls="danger">Échec</Badge>} <span className="ops-muted">{l.summary}</span></td>
                  <td className="num">{l.ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * Console › Fournisseurs : intégration des fournisseurs de Follow Me Traveller
 * (revente). Le connecteur est en code ; accès, mapping et marges se règlent ici.
 */
export default function SuppliersConsolePage() {
  const [tab, setTab] = useState("suppliers");
  const [toast, notify] = useToast();
  return (
    <Page title="Fournisseurs" subtitle="Follow Me Traveller : hôtels, vols et activités revendus. Accès, mapping vers notre modèle et prix de vente en dirhams.">
      {toast && <div className={`ops-alert ${toast.kind === "error" ? "danger" : "ok"}`}>{toast.msg}</div>}
      <Chips value={tab} onChange={setTab} options={TABS} />
      <div style={{ display: "grid", gap: 16, marginTop: 16 }}>
        {tab === "suppliers" && <SuppliersTab notify={notify} />}
        {tab === "pricing" && <PricingTab notify={notify} />}
        {tab === "mapping" && <MappingPanel notify={notify} />}
        {tab === "search" && <SearchTab />}
        {tab === "logs" && <LogsTab />}
      </div>
    </Page>
  );
}
