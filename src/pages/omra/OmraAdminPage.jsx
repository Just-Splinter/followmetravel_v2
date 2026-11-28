import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, FileUp, Moon, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge, Card, Empty, Loading, Page } from "../../components/ops/OpsUI";
import TranslationTag from "../../components/TranslationTag";
import { SourceButton } from "../../components/SourceDocument";
import { sourceOf } from "../../services/sourceDocument";
import { toast } from "react-toastify";
import { omraTranslation } from "../../services/translationStatus";
import { useTravelData } from "../../context/TravelDataContext";
import { omraDocumentAttrs } from "../../services/omra";
import { OMRA_IMPORT_ACCEPT, importOmraFlyer } from "../../services/omraImport";
import { resolveBrochure } from "../../services/brochure";
import { duplicateOmra, newOmra, omraRows, omraSummary } from "./omraForm";
import OmraEditor from "./OmraEditor";
import "./omra-admin.css";

const nf = new Intl.NumberFormat("fr-FR");

/**
 * Catalogue → Omra : programmes de la page /omra (documents products
 * kind: "omra", modèle v2). Création manuelle ou import d'un flyer (PDF /
 * image) analysé par l'IA, puis édition par onglets.
 */
export default function OmraAdminPage() {
  const { packages, packageActions, loading, error } = useTravelData();
  const [params, setParams] = useSearchParams();
  const rows = useMemo(() => omraRows(packages), [packages]);
  // { initial, source: "new" | "edit" | "duplicate" | "import", $id?, model? }
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [importing, setImporting] = useState(null); // nom du fichier en cours d'analyse
  const [notice, setNotice] = useState(null);
  const fileRef = useRef(null);

  // ?new=1 (barre du haut, palette ⌘K) : nouveau programme.
  useEffect(() => {
    if (params.get("new") !== "1") return;
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- lien entrant, appliqué une fois */
    setEditing({ initial: newOmra(), source: "new" });
    setParams((p) => { p.delete("new"); return p; }, { replace: true });
  }, [params, setParams]);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(file.name);
    setNotice(null);
    try {
      const { omra, model } = await importOmraFlyer(file);
      setEditing({ initial: omra, source: "import", model, file });
    } catch (err) {
      setNotice({ tone: "danger", text: err?.message || "Analyse du flyer impossible." });
    } finally {
      setImporting(null);
    }
  };

  const save = async (form, brochure) => {
    const attrs = omraDocumentAttrs(form);
    // Brochure source (bucket privé) : undefined = inchangée, "" = retirée.
    const value = await resolveBrochure(brochure);
    if (value !== undefined) attrs.brochure = value;
    if (editing.source === "edit" && editing.$id) await packageActions.update(editing.$id, attrs);
    else await packageActions.create(attrs);
    setNotice({ tone: "ok", text: attrs.status === "draft" ? "Programme enregistré en brouillon." : "Programme enregistré et publié sur la page Omra." });
  };

  return (
    <Page
      title="Omra"
      subtitle="Programmes affichés sur la page /omra : départs, vols, hôtels de Makkah et Madinah, prix par chambre. Importez un flyer pour préremplir un programme."
      actions={
        <>
          <input ref={fileRef} type="file" accept={OMRA_IMPORT_ACCEPT} hidden onChange={onFile} />
          <button type="button" className="res-btn ghost" onClick={() => fileRef.current?.click()} disabled={!!importing}>
            <FileUp size={14} /> Importer un flyer (PDF / image)
          </button>
          <button type="button" className="res-btn primary" onClick={() => setEditing({ initial: newOmra(), source: "new" })} disabled={!!importing}>
            <Plus size={14} /> Nouveau programme
          </button>
        </>
      }
    >
      {importing && (
        <div className="ops-alert info oa-importing" role="status">
          <span className="res-spinner" />
          <span><b>Analyse du flyer…</b> « {importing} » — cela peut prendre jusqu'à 2 minutes. Le programme s'ouvrira dans l'éditeur, sans être enregistré.</span>
        </div>
      )}
      {notice && <div className={`ops-alert ${notice.tone}`} role={notice.tone === "danger" ? "alert" : "status"}>{notice.text}</div>}
      {error && <div className="ops-alert danger">{error.message || String(error)}</div>}

      <Card flush label="Programmes Omra">
        <div className="ops-card-bar">
          <b className="oa-bar-title">Programmes</b>
          <span className="ops-spacer" />
          <span className="ops-card-note">{rows.length} programme{rows.length > 1 ? "s" : ""} · prix par personne</span>
        </div>
        {loading && rows.length === 0 ? <Loading /> : rows.length === 0 ? (
          <Empty icon={Moon} title="Aucun programme Omra">
            Importez le flyer d'un programme (PDF ou image WhatsApp) ou créez-le à la main.
          </Empty>
        ) : (
          <div className="ops-scroll">
            <table className="ops-table oa-list">
              <thead>
                <tr>
                  <th>Programme</th>
                  <th>Année</th>
                  <th>Départs</th>
                  <th className="num">À partir de</th>
                  <th className="num">Formules</th>
                  <th>Statut</th>
                  <th>Traduction</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => {
                  const s = omraSummary(o);
                  const edit = () => setEditing({ initial: o, source: "edit", $id: o.$id });
                  return (
                    <tr key={o.$id} className="is-clickable" onClick={edit}>
                      <td>
                        <div className="ops-2l">
                          {s.titleAr && <b dir="rtl" lang="ar" className="oa-title-ar">{s.titleAr}</b>}
                          {s.titleFr && (s.titleAr ? <span className="s">{s.titleFr}</span> : <b>{s.titleFr}</b>)}
                        </div>
                      </td>
                      <td className="nowrap">{s.period || <span className="ops-muted">—</span>}</td>
                      <td>
                        {s.departures.length ? (
                          <span className="oa-deps">
                            {s.departures.slice(0, 3).join(" · ")}
                            {s.departures.length > 3 && <span className="ops-muted"> +{s.departures.length - 3}</span>}
                          </span>
                        ) : <span className="ops-muted">Aucune date</span>}
                      </td>
                      <td className="num nowrap">{s.minPrice ? `${nf.format(s.minPrice)} DH` : <span className="ops-muted">—</span>}</td>
                      <td className="num">{s.formulas}</td>
                      <td><Badge cls={s.draft ? "muted" : "ok"}>{s.draft ? "Brouillon" : "Publié"}</Badge></td>
                      <td><TranslationTag info={omraTranslation(o)} /></td>
                      <td className="oa-row-actions" onClick={(e) => e.stopPropagation()}>
                        <SourceButton brochure={sourceOf(packages.find((p) => p.$id === o.$id))} iconOnly className="ops-icon-btn" onError={(m) => toast.error(m)} />
                        <button type="button" className="ops-icon-btn" onClick={edit} title="Modifier" aria-label="Modifier"><Pencil size={14} /></button>
                        <button type="button" className="ops-icon-btn" onClick={() => setEditing({ initial: duplicateOmra(o), source: "duplicate" })} title="Dupliquer" aria-label="Dupliquer"><Copy size={14} /></button>
                        <button type="button" className="ops-icon-btn oa-danger" onClick={() => setDeleting(o)} title="Supprimer" aria-label="Supprimer"><Trash2 size={14} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <OmraEditor
          initial={editing.initial}
          source={editing.source}
          importModel={editing.model}
          importFile={editing.file ?? null}
          brochure={editing.$id ? packages.find((p) => p.$id === editing.$id)?.brochure ?? null : null}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}

      {deleting && (
        <DeleteConfirm
          program={deleting}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            await packageActions.remove(deleting.$id);
            setDeleting(null);
            setNotice({ tone: "ok", text: "Programme supprimé." });
          }}
        />
      )}
    </Page>
  );
}

function DeleteConfirm({ program, onCancel, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const s = omraSummary(program);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onConfirm();
    } catch (e) {
      setErr(e?.message || "Suppression impossible.");
      setBusy(false);
    }
  };
  return (
    <div className="oa-confirm-backdrop is-page" onMouseDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="oa-confirm" role="alertdialog" aria-modal="true" aria-labelledby="oa-del-title">
        <h3 id="oa-del-title">Supprimer ce programme Omra ?</h3>
        <p>
          <b>{s.titleFr || s.titleAr}</b> sera retiré de la page Omra. Les réservations existantes ne sont pas affectées. Cette action est irréversible.
        </p>
        {err && <div className="ops-alert danger">{err}</div>}
        <div className="oa-confirm-actions">
          <button type="button" className="res-btn ghost" onClick={onCancel} disabled={busy} autoFocus>Annuler</button>
          <button type="button" className="res-btn danger" onClick={go} disabled={busy}>{busy ? "Suppression…" : "Supprimer"}</button>
        </div>
      </div>
    </div>
  );
}
