import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from "lucide-react";
import { Card } from "../../components/ops/OpsUI";
import { Field } from "../social/SocialShared";
import { IMAGE_ACCEPT, imageProblem, uploadImage } from "../../services/imageUpload";
import { CONCIERGE_DEFAULTS, MAX_BUDGET_BANDS, MAX_INSPIRATIONS, safeAvatarUrl } from "../../marketing/concierge/concierge";
import { LIMITS, MOOD_ANY, ROUND_THE_CLOCK, editableInspirations, slugValue, suggestBandLabel } from "./conciergeForm";
import { Msg } from "./WaShared";

const D = CONCIERGE_DEFAULTS.fr;
const nf = new Intl.NumberFormat("fr-MA");

/** Aperçu du Concierge tel qu'il s'affiche sur l'accueil (état 1). */
function Preview({ c, inspirations, bands }) {
  const avatar = safeAvatarUrl(c.avatarUrl);
  return (
    <div className="wa-cg-preview" aria-label="Aperçu sur le site">
      <div className="wa-cg-head">
        <span className="wa-cg-avatar" aria-hidden="true">
          <img src={avatar || "/logo-symbole-w96.webp"} alt="" className={avatar ? "is-photo" : "is-logo"} />
        </span>
        <div>
          <b>{c.name?.trim() || D.name}</b>
          <small>Assistant virtuel · un conseiller peut prendre le relais</small>
        </div>
      </div>
      <p className="wa-cg-hello">Bonjour ! Où souhaitez-vous partir ?</p>
      <p className="wa-cg-promise">{c.promise?.trim() || D.promise}</p>
      <div className="wa-cg-bar">Ex. Je veux partir à Bali en juillet…<span aria-hidden="true" /></div>
      <p className="wa-cg-label">Quelques inspirations :</p>
      <div className="wa-cg-chips">
        {inspirations.filter((o) => o.label?.trim()).map((o, i) => <span key={i}>{o.label}</span>)}
      </div>
      {bands.some((b) => b.label?.trim()) && (
        <>
          <p className="wa-cg-label">Question du budget (par personne) :</p>
          <div className="wa-cg-chips">
            {bands.filter((b) => b.label?.trim()).map((b, i) => <span key={i}>{b.label}</span>)}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Console › Chat du site : présentation du Concierge sur le site (nom,
 * promesse, avatar, puces d'inspiration, tranches de budget par personne),
 * enregistrée dans le réglage `webchat` (clé `concierge`) avec le reste du
 * chat du site. `st` : brouillon de useSettingDraft("webchat").
 */
export default function WaConcierge({ st, supported }) {
  const c = st.draft.concierge || {};
  const inspirations = editableInspirations(c);
  const custom = Array.isArray(c.inspirations) && c.inspirations.length > 0;
  const bands = Array.isArray(c.budgetBands) ? c.budgetBands : [];
  const [upload, setUpload] = useState({ busy: false, msg: null });

  const set = (patch) => st.patch((d) => ({ concierge: { ...(d.concierge || {}), ...patch } }));
  const setInsp = (list) => set({ inspirations: list });
  const setBands = (list) => set({ budgetBands: list });

  const moveInsp = (i, d) => {
    const list = [...inspirations];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setInsp(list);
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const problem = imageProblem(file);
    if (problem) return setUpload({ busy: false, msg: { tone: "danger", text: problem } });
    setUpload({ busy: true, msg: null });
    try {
      // Affiché en 40 px : 320 px de large suffisent (écrans haute densité compris).
      const { url } = await uploadImage(file, { maxW: 320, quality: 0.85 });
      set({ avatarUrl: url });
      setUpload({ busy: false, msg: { tone: "ok", text: "Image téléversée. Enregistrez pour l'appliquer au site." } });
    } catch (err) {
      setUpload({ busy: false, msg: { tone: "danger", text: err?.message || "Téléversement impossible." } });
    }
  };

  return (
    <Card label="Concierge">
      <div className="wa-card-head soc-anchor" id="wa-concierge">
        <div>
          <h2 className="wa-section-title">Concierge sur le site</h2>
          <p>Barre de l'accueil et panneau du chat : nom, promesse, avatar, puces d'inspiration et tranches de budget. Les offres affichées viennent toujours du catalogue (prix du serveur). Champ vide : texte par défaut du site.</p>
        </div>
      </div>
      {!supported && (
        <p className="soc-inline-msg warn" role="status">
          Ces réglages seront pris en compte par le site quand l'API du Concierge sera déployée. En attendant, le site affiche les textes par défaut.
        </p>
      )}
      <div className="wa-cg-layout">
        <div className="wa-form">
          <div className="wa-grid">
            <Field label="Nom affiché" htmlFor="wa-cg-name" hint="Pas de « 24h/24 » : les conseillers répondent aux heures d'ouverture.">
              <input id="wa-cg-name" className="soc-input" maxLength={LIMITS.name} placeholder={D.name} value={c.name || ""} onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Promesse" htmlFor="wa-cg-promise">
              <input id="wa-cg-promise" className="soc-input" maxLength={LIMITS.promise} placeholder={D.promise} value={c.promise || ""} onChange={(e) => set({ promise: e.target.value })} />
              {ROUND_THE_CLOCK.test(c.promise || "") && <p className="soc-inline-msg danger">Pas de « 24h/24 » : les conseillers répondent aux heures d'ouverture. Cette promesse serait remplacée par celle par défaut.</p>}
            </Field>
          </div>

          <Field label="Avatar" htmlFor="wa-cg-avatar" hint="Photo carrée de préférence (JPG, PNG ou WebP). Sans photo : logo de l'agence.">
            <div className="wa-row">
              <span className="wa-cg-avatar" aria-hidden="true">
                <img src={safeAvatarUrl(c.avatarUrl) || "/logo-symbole-w96.webp"} alt="" className={safeAvatarUrl(c.avatarUrl) ? "is-photo" : "is-logo"} />
              </span>
              <label className="res-btn ghost small wa-file-btn" style={{ cursor: upload.busy ? "progress" : "pointer" }}>
                <Upload size={14} aria-hidden="true" /> {upload.busy ? "Téléversement…" : c.avatarUrl ? "Changer la photo" : "Téléverser une photo"}
                <input id="wa-cg-avatar" type="file" className="wa-file-input" accept={IMAGE_ACCEPT} disabled={upload.busy} onChange={onFile} />
              </label>
              {c.avatarUrl && <button type="button" className="res-btn ghost small" onClick={() => set({ avatarUrl: "" })}>Retirer</button>}
            </div>
            {c.avatarUrl && !safeAvatarUrl(c.avatarUrl) && <p className="soc-inline-msg danger">Lien refusé : il doit commencer par https://.</p>}
            <Msg msg={upload.msg} />
          </Field>

          <Field label={`Puces d'inspiration (${inspirations.length}/${MAX_INSPIRATIONS})`} hint={`${custom ? "Le code indique à l'assistant l'envie choisie (soleil, famille, omra, luxe, culture…)." : "Puces par défaut du site : modifiez-les pour les personnaliser."} La puce « Je ne sais pas encore » est ajoutée par l'assistant quand il pose la question.`}>
            <div className="wa-bars">
              {inspirations.map((o, i) => (
                <div key={i} className="wa-row">
                  <input className="soc-input" style={{ flex: "2 1 200px" }} aria-label={`Libellé de la puce ${i + 1}`} maxLength={LIMITS.label} value={o.label} onChange={(e) => setInsp(inspirations.map((x, k) => (k === i ? { ...x, label: e.target.value, value: x.value || slugValue(e.target.value) } : x)))} />
                  <input className="soc-input wa-mono" style={{ flex: "1 1 120px" }} aria-label={`Code de la puce ${i + 1}`} maxLength={LIMITS.value} value={o.value} onChange={(e) => setInsp(inspirations.map((x, k) => (k === i ? { ...x, value: slugValue(e.target.value) } : x)))} />
                  <button type="button" className="res-btn ghost small" aria-label="Monter" disabled={i === 0} onClick={() => moveInsp(i, -1)}><ArrowUp size={14} /></button>
                  <button type="button" className="res-btn ghost small" aria-label="Descendre" disabled={i === inspirations.length - 1} onClick={() => moveInsp(i, 1)}><ArrowDown size={14} /></button>
                  <button type="button" className="res-btn ghost small" aria-label="Supprimer la puce" onClick={() => setInsp(inspirations.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
                  {o.value === MOOD_ANY && <span className="soc-inline-msg danger">Code réservé</span>}
                </div>
              ))}
              <div className="wa-row">
                <button type="button" className="res-btn ghost small" disabled={inspirations.length >= MAX_INSPIRATIONS} onClick={() => setInsp([...inspirations, { value: "", label: "" }])}><Plus size={14} /> Ajouter une puce</button>
                {custom && <button type="button" className="res-btn ghost small" onClick={() => setInsp([])}>Revenir aux puces par défaut</button>}
              </div>
            </div>
          </Field>

          <Field label={`Tranches de budget par personne (${bands.length}/${MAX_BUDGET_BANDS})`} hint="Proposées quand l'assistant demande le budget. Plafond en DH par personne (100 DH au moins) ; la dernière tranche peut rester sans plafond. Au moins deux tranches, sinon les tranches par défaut s'appliquent. Fixez les bornes d'après les prix du catalogue.">
            <div className="wa-bars">
              {bands.length === 0 && <p className="wa-muted" style={{ margin: 0 }}>Aucune tranche : l'assistant demande le budget en texte libre.</p>}
              {bands.map((b, i) => (
                <div key={i} className="wa-row">
                  <input className="soc-input" style={{ flex: "2 1 200px" }} aria-label={`Libellé de la tranche ${i + 1}`} maxLength={LIMITS.label} placeholder={suggestBandLabel(b.max, bands[i - 1]?.max) || "Libellé"} value={b.label} onChange={(e) => setBands(bands.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />
                  <input type="number" min={0} step={500} className="soc-input" style={{ flex: "1 1 130px" }} aria-label={`Plafond par personne de la tranche ${i + 1} (DH)`} placeholder="Sans plafond" value={b.max ?? ""} onChange={(e) => setBands(bands.map((x, k) => (k === i ? { ...x, max: e.target.value === "" ? null : Number(e.target.value) } : x)))} />
                  <span className="wa-muted" style={{ flex: "0 0 auto" }}>{b.max ? `≤ ${nf.format(b.max)} DH / pers.` : "sans plafond"}</span>
                  {!b.label?.trim() && suggestBandLabel(b.max, bands[i - 1]?.max) && (
                    <button type="button" className="res-btn ghost small" onClick={() => setBands(bands.map((x, k) => (k === i ? { ...x, label: suggestBandLabel(b.max, bands[i - 1]?.max) } : x)))}>Libellé proposé</button>
                  )}
                  <button type="button" className="res-btn ghost small" aria-label="Supprimer la tranche" onClick={() => setBands(bands.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
                </div>
              ))}
              <div className="wa-row">
                <button type="button" className="res-btn ghost small" disabled={bands.length >= MAX_BUDGET_BANDS} onClick={() => setBands([...bands, { value: "", label: "", max: null }])}><Plus size={14} /> Ajouter une tranche</button>
              </div>
            </div>
          </Field>
        </div>
        <Preview c={c} inspirations={inspirations} bands={bands} />
      </div>
    </Card>
  );
}
