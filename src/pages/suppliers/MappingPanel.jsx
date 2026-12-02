// File « à mapper » des fournisseurs : chaque code inconnu (destination, hôtel,
// type de chambre, pension, statut) est relié à notre modèle. Tant qu'il ne
// l'est pas, les offres concernées ne sont jamais montrées au client.
import { useEffect, useMemo, useState } from "react";
import { Check, Link2, Search, Sparkles, X } from "lucide-react";
import { dateFr } from "../../services/opsFormat";
import { ENTITY_LABELS, internalLabel, listMappings, searchCatalogHotels, updateMapping } from "../../services/suppliers";
import { Badge, Card, Chips, Empty, ErrorNote, Loading } from "../../components/ops/OpsUI";

function HotelPicker({ value, onChange, label }) {
  const [q, setQ] = useState(label || "");
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const isCatalog = value?.startsWith("catalog:");
  const find = async () => {
    setBusy(true);
    try {
      const r = await searchCatalogHotels(q);
      setResults(r.hotels);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: "grid", gap: 6, minWidth: 240 }}>
      <select value={value === "supplier" ? "supplier" : "catalog"} onChange={(e) => onChange(e.target.value === "supplier" ? "supplier" : "")}>
        <option value="supplier">Description du fournisseur</option>
        <option value="catalog">Relier à une fiche du catalogue</option>
      </select>
      {value !== "supplier" ? (
        <div style={{ display: "flex", gap: 6 }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom de l'hôtel" />
          <button type="button" className="res-btn small" disabled={busy} onClick={find} aria-label="Chercher dans le catalogue"><Search size={13} /></button>
        </div>
      ) : null}
      {results && value !== "supplier" && (
        <select value={isCatalog ? value : ""} onChange={(e) => onChange(e.target.value)}>
          <option value="">{results.length ? "Choisir la fiche…" : "Aucune fiche trouvée"}</option>
          {results.map((h) => <option key={h.id} value={`catalog:${h.id}`}>{h.name}{h.city ? ` · ${h.city}` : ""}</option>)}
        </select>
      )}
    </div>
  );
}

function ValueEditor({ m, value, onChange, vocabulary }) {
  if (m.entity === "hotel") return <HotelPicker value={value} onChange={onChange} label={m.externalLabel} />;
  if (m.entity === "destination") {
    return <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="TN ou TN:Hammamet" style={{ minWidth: 180 }} />;
  }
  const list = vocabulary?.[m.entity] || {};
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ minWidth: 180 }}>
      <option value="">Choisir…</option>
      {Object.entries(list).map(([k, v]) => <option key={k} value={k}>{v.fr}</option>)}
    </select>
  );
}

function Row({ m, vocabulary, onDone, notify }) {
  const [value, setValue] = useState(m.internalValue || m.suggestion || "");
  const [busy, setBusy] = useState(false);
  const save = async (status) => {
    setBusy(true);
    try {
      await updateMapping(m.id, { status, internalValue: value });
      notify(status === "ignored" ? `« ${m.externalCode} » ignoré` : `« ${m.externalCode} » relié ✓`);
      onDone(m.id);
    } catch (e) {
      notify(e?.message || "Enregistrement impossible", "error");
    } finally {
      setBusy(false);
    }
  };
  const extra = [m.sample?.hotel, m.sample?.destination, m.sample?.address].filter(Boolean).join(" · ");
  return (
    <tr>
      <td>
        <div className="ops-2l"><span>{m.supplierName}</span><span className="s">{ENTITY_LABELS[m.entity]}</span></div>
      </td>
      <td>
        <div className="ops-2l">
          <span style={{ fontFamily: "var(--adm-mono, monospace)" }}>{m.externalCode}</span>
          <span className="s">{m.externalLabel}{extra ? ` — ${extra}` : ""}</span>
        </div>
      </td>
      <td className="num">{m.seenCount}</td>
      <td>
        {m.status === "pending" ? (
          <>
            <ValueEditor m={m} value={value} onChange={setValue} vocabulary={vocabulary} />
            {m.suggestion && <div className="ops-muted" style={{ fontSize: 12, marginTop: 4 }}><Sparkles size={11} /> Suggestion : {internalLabel(m.entity, m.suggestion, vocabulary)}</div>}
          </>
        ) : (
          <span>{m.status === "ignored" ? <Badge cls="muted">Ignoré</Badge> : internalLabel(m.entity, m.internalValue, vocabulary)}</span>
        )}
      </td>
      <td className="nowrap">
        {m.status === "pending" ? (
          <div style={{ display: "flex", gap: 6 }}>
            <button className="res-btn primary small" disabled={busy || !value} onClick={() => save("mapped")}><Check size={13} /> Relier</button>
            <button className="res-btn small" disabled={busy} onClick={() => save("ignored")} title="Ne jamais montrer ces offres"><X size={13} /> Ignorer</button>
          </div>
        ) : (
          <div className="ops-2l">
            <button className="res-btn small" disabled={busy} onClick={() => save("pending")}>Revoir</button>
            <span className="s">{m.mappedBy || ""}{m.mappedAt ? ` · ${dateFr(m.mappedAt)}` : ""}</span>
          </div>
        )}
      </td>
    </tr>
  );
}

export default function MappingPanel({ notify, supplierId }) {
  const [status, setStatus] = useState("pending");
  const [entity, setEntity] = useState("");
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState({ key: "", data: null });
  const [error, setError] = useState(null);
  const [bulk, setBulk] = useState(false);
  const key = `${status}|${entity}|${supplierId || ""}|${version}`;

  useEffect(() => {
    let live = true;
    listMappings({ status, ...(entity ? { entity } : {}), ...(supplierId ? { supplier: supplierId } : {}) })
      .then((data) => live && setLoaded({ key, data }))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [status, entity, supplierId, key]);

  const data = loaded.key === key ? loaded.data : null;
  const rows = useMemo(() => data?.mappings ?? [], [data]);
  const withSuggestion = rows.filter((m) => m.status === "pending" && m.suggestion && m.entity !== "hotel");
  const remove = (id) => setLoaded((l) => ({ ...l, data: { ...l.data, mappings: l.data.mappings.filter((m) => m.id !== id) } }));

  const acceptAll = async () => {
    setBulk(true);
    let ok = 0;
    for (const m of withSuggestion) {
      try {
        await updateMapping(m.id, { status: "mapped", internalValue: m.suggestion });
        ok += 1;
      } catch {
        /* une suggestion refusée reste dans la file */
      }
    }
    setBulk(false);
    notify(`${ok} suggestion(s) acceptée(s) ✓`);
    setVersion((v) => v + 1);
  };

  return (
    <Card flush label="Mapping">
      <ErrorNote error={error} />
      <div className="ops-card-bar" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <Chips value={status} onChange={setStatus} options={[{ key: "pending", label: "À mapper" }, { key: "mapped", label: "Reliés" }, { key: "ignored", label: "Ignorés" }]} />
        <select value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Type de correspondance">
          <option value="">Tous les types</option>
          {Object.entries(ENTITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {status === "pending" && withSuggestion.length > 0 && (
          <button className="res-btn small" style={{ marginLeft: "auto" }} disabled={bulk} onClick={acceptAll} title="Chambres, pensions, statuts et destinations : les hôtels se valident un par un">
            <Sparkles size={13} /> {bulk ? "…" : `Accepter ${withSuggestion.length} suggestion(s)`}
          </button>
        )}
      </div>
      {!data ? (
        <Loading rows={5} cols={5} />
      ) : rows.length === 0 ? (
        <Empty icon={Link2} title={status === "pending" ? "Rien à mapper" : "Aucune correspondance"}>
          {status === "pending" && "Les codes inconnus apparaissent ici après une recherche chez un fournisseur."}
        </Empty>
      ) : (
        <div className="ops-scroll">
          <table className="ops-table" style={{ minWidth: 880 }}>
            <thead><tr><th>Fournisseur</th><th>Code du fournisseur</th><th className="num">Vu</th><th>Chez nous</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {rows.map((m) => <Row key={m.id} m={m} vocabulary={data.vocabulary} onDone={status === "pending" ? remove : () => setVersion((v) => v + 1)} notify={notify} />)}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
