import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Globe2, ImageUp, Plus, Save, ShieldCheck, Trash2, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { hasRole } from "../../services/roles";
import storage from "../../services/storage";
import { dateFr } from "../../services/opsFormat";
import {
  ENTRY_STATUS_BADGE, ENTRY_STATUS_LABELS, LANG_LABELS, deleteCountry, emptyCountry, listCountries, publishCountry, saveCountry, verifyCountry,
} from "../../services/traveller";
import { Badge, Card, Chips, Empty, ErrorNote, Kpis, Loading, Page } from "../../components/ops/OpsUI";

const LANGS = ["fr", "en", "ar"];

/** Fiche de l'API → formulaire (listes en lignes, une langue par onglet). */
function toForm(c) {
  const e = emptyCountry();
  const req = Array.isArray(c.requirements) ? c.requirements : [];
  return {
    ...e,
    ...c,
    name: { ...e.name, ...c.name },
    summary: { ...e.summary, ...c.summary },
    notes: { ...e.notes, ...c.notes },
    maxStayDays: c.maxStayDays ?? "",
    fromPriceMad: c.fromPriceMad ?? "",
    citiesText: (c.cities || []).join(", "),
    requirementsText: Object.fromEntries(LANGS.map((l) => [l, req.map((r) => r[l] || "").join("\n")])),
  };
}

/** Formulaire → corps du PUT. Les pièces demandées sont alignées ligne à ligne sur le français. */
function toBody(f) {
  const lines = (l) => (f.requirementsText?.[l] || "").split("\n").map((s) => s.trim());
  const en = lines("en");
  const ar = lines("ar");
  const requirements = lines("fr")
    .map((text, i) => ({ fr: text, en: en[i] || "", ar: ar[i] || "" }))
    .filter((r) => r.fr);
  return {
    slug: f.slug,
    name: f.name,
    region: f.region,
    entryStatus: f.entryStatus,
    maxStayDays: f.maxStayDays === "" ? null : Number(f.maxStayDays),
    requirements,
    notes: f.notes,
    summary: f.summary,
    cities: (f.citiesText || "").split(",").map((s) => s.trim()).filter(Boolean),
    sourceUrl: f.sourceUrl,
    heroImage: f.heroImage,
    heroCredit: f.heroCredit,
    fromPriceMad: f.fromPriceMad === "" ? null : Number(f.fromPriceMad),
  };
}

function VerifiedCell({ c }) {
  if (!c.verifiedAt) return <Badge cls="muted">Jamais vérifiée</Badge>;
  return (
    <div className="ops-2l">
      <span>{dateFr(c.verifiedAt)}</span>
      <span className="s">{c.stale ? <Badge cls="danger">À revérifier (+30 j)</Badge> : c.verifiedBy || ""}</span>
    </div>
  );
}

function CountryEditor({ initial, isNew, canDelete, onClose, onSaved, notify }) {
  const [f, setF] = useState(() => toForm(initial));
  const [lang, setLang] = useState("fr");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const setLangField = (k) => (e) => setF((x) => ({ ...x, [k]: { ...x[k], [lang]: e.target.value } }));
  const dir = lang === "ar" ? "rtl" : "ltr";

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
    const code = (f.code || "").trim().toUpperCase();
    const r = await saveCountry(code, toBody(f));
    setF((x) => ({ ...x, ...toForm(r.country), code: r.country.code }));
    notify("Pays enregistré ✓");
    onSaved();
  });
  const verify = () => run("verify", async () => {
    await saveCountry(f.code.toUpperCase(), toBody(f));
    const r = await verifyCountry(f.code);
    setF((x) => ({ ...x, verifiedAt: r.country.verifiedAt, stale: r.country.stale }));
    notify("Règle d'entrée marquée vérifiée aujourd'hui ✓");
    onSaved();
  });
  const publish = (published) => run("publish", async () => {
    await publishCountry(f.code, published);
    setF((x) => ({ ...x, published }));
    notify(published ? "Publié sur Follow Me Traveller ✓" : "Retiré du site ✓");
    onSaved();
  });
  const remove = () => run("delete", async () => {
    if (!window.confirm(`Supprimer ${f.name.fr || f.code} et ses signalements ?`)) return;
    await deleteCountry(f.code);
    notify("Pays supprimé ✓");
    onSaved();
    onClose();
  });
  const upload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    run("upload", async () => {
      const r = await storage.upload(file);
      setF((x) => ({ ...x, heroImage: r.$id }));
      notify("Photo envoyée : pensez à enregistrer");
    });
  };

  const heroSrc = f.heroImage ? (/^https:\/\//.test(f.heroImage) ? f.heroImage : storage.getView(f.heroImage)) : "";
  const canPublish = !!f.verifiedAt && f.entryStatus !== "unknown";

  return (
    <Card label={isNew ? "Nouveau pays" : `Modifier ${f.name.fr || f.code}`}>
      <div className="res-tab-header">
        <div className="res-tab-header-title"><Globe2 size={16} />{isNew ? "Nouveau pays" : f.name.fr || f.code}</div>
        <div className="res-tab-header-actions">
          <button className="res-btn small" onClick={onClose}><X size={13} /> Fermer</button>
        </div>
      </div>
      <ErrorNote error={error} />

      <div className="ops-form">
        <label>Code ISO (2 lettres)
          <input value={f.code} onChange={set("code")} maxLength={2} disabled={!isNew} placeholder="TN" style={{ textTransform: "uppercase" }} />
        </label>
        <label>Adresse de la fiche
          <input value={f.slug} onChange={set("slug")} placeholder="tunisie (déduite du nom si vide)" />
        </label>
        <label>Région
          <input value={f.region} onChange={set("region")} placeholder="Afrique du Nord" />
        </label>
        <label>Statut d'entrée (passeport marocain)
          <select value={f.entryStatus} onChange={set("entryStatus")}>
            {Object.entries(ENTRY_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Séjour maximal (jours)
          <input type="number" min={1} max={365} value={f.maxStayDays} onChange={set("maxStayDays")} />
        </label>
        <label>Prix « dès » par personne (DH)
          <input type="number" min={0} value={f.fromPriceMad} onChange={set("fromPriceMad")} />
        </label>
        <label style={{ gridColumn: "1 / -1" }}>Source officielle (https://)
          <input value={f.sourceUrl} onChange={set("sourceUrl")} placeholder="Site du ministère ou de l'ambassade" />
        </label>
        <label style={{ gridColumn: "1 / -1" }}>Villes (séparées par des virgules)
          <input value={f.citiesText} onChange={set("citiesText")} placeholder="Tunis, Hammamet, Djerba" />
        </label>
      </div>

      <h4 className="qv-h" style={{ marginTop: 16 }}>Textes</h4>
      <Chips value={lang} onChange={setLang} options={LANGS.map((l) => ({ key: l, label: LANG_LABELS[l] }))} />
      <div className="ops-form" style={{ marginTop: 10 }}>
        <label style={{ gridColumn: "1 / -1" }}>Nom du pays {lang === "fr" && "(obligatoire)"}
          <input dir={dir} value={f.name[lang] || ""} onChange={setLangField("name")} />
        </label>
        <label style={{ gridColumn: "1 / -1" }}>Accroche (une phrase sur la carte)
          <input dir={dir} value={f.summary[lang] || ""} onChange={setLangField("summary")} maxLength={300} />
        </label>
        <label style={{ gridColumn: "1 / -1" }}>Pièces demandées (une par ligne{lang !== "fr" ? ", même ordre qu'en français" : ""})
          <textarea dir={dir} rows={4} value={f.requirementsText[lang] || ""} onChange={(e) => setF((x) => ({ ...x, requirementsText: { ...x.requirementsText, [lang]: e.target.value } }))} />
        </label>
        <label style={{ gridColumn: "1 / -1" }}>Précisions (conditions, exceptions)
          <textarea dir={dir} rows={3} value={f.notes[lang] || ""} onChange={setLangField("notes")} />
        </label>
      </div>
      {lang !== "fr" && <p className="ops-muted">Champ vide : le site affiche le texte français.</p>}

      <h4 className="qv-h" style={{ marginTop: 16 }}>Photo d'accueil</h4>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
        {heroSrc ? <img src={heroSrc} alt="" style={{ width: 180, height: 110, objectFit: "cover", borderRadius: 8 }} /> : <div className="ops-muted">Aucune photo</div>}
        <div className="ops-form" style={{ flex: 1, minWidth: 240 }}>
          <label style={{ gridColumn: "1 / -1" }}>Fichier ou adresse https://
            <input value={f.heroImage} onChange={set("heroImage")} />
          </label>
          <label style={{ gridColumn: "1 / -1" }}>Crédit (obligatoire pour une photo sous licence libre)
            <input value={f.heroCredit} onChange={set("heroCredit")} placeholder="Titre · auteur · licence · source" />
          </label>
        </div>
        <label className="res-btn small" style={{ cursor: "pointer" }}>
          <ImageUp size={13} /> {busy === "upload" ? "Envoi…" : "Envoyer une photo"}
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={upload} hidden />
        </label>
      </div>

      <div className={`ops-alert ${f.verifiedAt ? (f.stale ? "warn" : "ok") : "warn"}`} style={{ marginTop: 16 }}>
        <ShieldCheck size={16} />
        <div>
          {f.verifiedAt
            ? <>Règle vérifiée le <b>{dateFr(f.verifiedAt)}</b>{f.stale ? " : plus de 30 jours, à revérifier avant de la laisser en ligne." : "."}</>
            : <>Jamais vérifiée. Une règle n'est publiable qu'une fois vérifiée sur la source officielle.</>}
          <div className="ops-muted">La date de vérification est affichée au voyageur sur la fiche.</div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        <button className="res-btn primary small" disabled={!!busy} onClick={save}><Save size={13} /> {busy === "save" ? "Enregistrement…" : "Enregistrer"}</button>
        {!isNew && (
          <button className="res-btn small" disabled={!!busy || f.entryStatus === "unknown"} onClick={verify} title={f.entryStatus === "unknown" ? "Choisissez d'abord le statut d'entrée" : ""}>
            <ShieldCheck size={13} /> {busy === "verify" ? "…" : "Enregistrer et marquer vérifiée"}
          </button>
        )}
        {!isNew && (f.published ? (
          <button className="res-btn small" disabled={!!busy} onClick={() => publish(false)}>Retirer du site</button>
        ) : (
          <button className="res-btn small" disabled={!!busy || !canPublish} onClick={() => publish(true)} title={canPublish ? "" : "Statut connu et règle vérifiée requis"}>Publier</button>
        ))}
        {!isNew && canDelete && (
          <button className="res-btn small danger" style={{ marginLeft: "auto" }} disabled={!!busy} onClick={remove}><Trash2 size={13} /> Supprimer</button>
        )}
      </div>
    </Card>
  );
}

/**
 * Follow Me Traveller › Pays & visas : conditions d'entrée pour le passeport
 * marocain, publiées sur followmetravel.ma une fois vérifiées par l'équipe.
 */
export default function TravellerCountriesPage() {
  const { user } = useAuth();
  const [countries, setCountries] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [filter, setFilter] = useState("all");
  const [toast, setToast] = useState("");
  const [params, setParams] = useSearchParams();
  // Bouton « Créer » de la barre du haut : /dashboard/traveller/pays?new=1 ouvre une fiche vide.
  const wantsNew = params.get("new") === "1";
  const [blank] = useState(emptyCountry);
  const editor = editing ?? (wantsNew ? { isNew: true, country: blank } : null);
  const closeEditor = () => {
    setEditing(null);
    if (wantsNew) {
      setParams((p) => {
        p.delete("new");
        return p;
      }, { replace: true });
    }
  };

  const load = useCallback(() => {
    listCountries().then((r) => setCountries(r.countries)).catch(setError);
  }, []);
  useEffect(load, [load]);

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  };

  const rows = useMemo(() => {
    const all = countries || [];
    if (filter === "published") return all.filter((c) => c.published);
    if (filter === "stale") return all.filter((c) => c.stale !== false);
    if (filter === "draft") return all.filter((c) => !c.published);
    return all;
  }, [countries, filter]);

  const n = (pred) => (countries ? countries.filter(pred).length : "—");

  return (
    <Page
      title="Pays & visas"
      subtitle="Follow Me Traveller : conditions d'entrée pour le passeport marocain. Une règle n'est en ligne qu'une fois vérifiée par l'équipe."
      actions={
        <>
          <Link to="/dashboard/traveller/signalements" className="res-btn">Signalements</Link>
          <button className="res-btn primary" onClick={() => setEditing({ isNew: true, country: emptyCountry() })}><Plus size={14} /> Ajouter un pays</button>
        </>
      }
    >
      <ErrorNote error={error} />
      {toast && <div className="ops-alert ok">{toast}</div>}
      <Kpis
        items={[
          { label: "En ligne", value: n((c) => c.published), hint: "visibles sur followmetravel.ma" },
          { label: "À revérifier", value: n((c) => c.published && c.stale), hint: "vérifiées il y a plus de 30 jours" },
          { label: "Brouillons", value: n((c) => !c.published), hint: "pas encore publiés" },
          { label: "Signalements à modérer", value: countries ? countries.reduce((s, c) => s + (c.pendingReports || 0), 0) : "—", hint: "envoyés par les voyageurs" },
        ]}
      />

      {editor && (
        <CountryEditor
          key={editor.country.code || "new"}
          initial={editor.country}
          isNew={editor.isNew}
          canDelete={hasRole(user, "admin")}
          onClose={closeEditor}
          onSaved={load}
          notify={notify}
        />
      )}

      <Card flush label="Pays">
        <div className="ops-card-bar">
          <Chips
            value={filter}
            onChange={setFilter}
            options={[
              { key: "all", label: "Tous", count: countries?.length },
              { key: "published", label: "En ligne", count: countries ? n((c) => c.published) : undefined },
              { key: "stale", label: "À vérifier", count: countries ? n((c) => c.stale !== false) : undefined },
              { key: "draft", label: "Brouillons", count: countries ? n((c) => !c.published) : undefined },
            ]}
          />
        </div>
        {!countries ? (
          <Loading rows={5} cols={6} />
        ) : rows.length === 0 ? (
          <Empty icon={Globe2} title={countries.length ? "Aucun pays avec ce filtre" : "Aucun pays pour l'instant"}>
            {!countries.length && "Lancez le script seed-traveller ou ajoutez un pays."}
          </Empty>
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 760 }}>
              <thead><tr><th>Pays</th><th>Entrée</th><th>Vérification</th><th>Site</th><th className="num">Signalements</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.code}>
                    <td>
                      <div className="ops-2l">
                        <span>{c.name?.fr || c.code}</span>
                        <span className="s">{c.code} · {c.region || "région à préciser"}</span>
                      </div>
                    </td>
                    <td><Badge cls={ENTRY_STATUS_BADGE[c.entryStatus] || "muted"}>{ENTRY_STATUS_LABELS[c.entryStatus] || c.entryStatus}</Badge>{c.maxStayDays ? <span className="ops-muted"> · {c.maxStayDays} j</span> : null}</td>
                    <td><VerifiedCell c={c} /></td>
                    <td>{c.published ? <Badge cls="ok">En ligne</Badge> : <Badge cls="muted">Brouillon</Badge>}</td>
                    <td className="num">{c.pendingReports ? <Badge cls="warn">{c.pendingReports} à modérer</Badge> : "—"}</td>
                    <td className="nowrap"><button className="res-btn small" onClick={() => setEditing({ isNew: false, country: c })}>Modifier</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
