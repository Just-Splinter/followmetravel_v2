import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bell, Send, X } from "lucide-react";
import { Badge, Card, ErrorNote, Kpis, Loading, Page } from "../../components/ops/OpsUI";
import { useAuth } from "../../context/AuthContext";
import { useTravelData } from "../../context/TravelDataContext";
import { isAdmin as isAdminUser } from "../../services/roles";
import { useSeoPages } from "../../services/seoPages";
import {
  BODY_MAX,
  CAMPAIGN_STATUS,
  LANG_LABELS,
  TITLE_MAX,
  approveCampaign,
  campaignActions,
  cancelCampaign,
  catalogueImages,
  countAudience,
  createCampaign,
  deleteCampaign,
  destinationLabel,
  destinationNames,
  emptyCampaign,
  getAudience,
  linkOptions,
  listCampaigns,
  moroccoDate,
  moroccoLocal,
  rate,
  segmentLabel,
  submitCampaign,
  testCampaign,
  updateCampaign,
  validateCampaign,
} from "../../services/pushCampaigns";
import { pushErrorText } from "../../services/pushFormat";
import "./push-campaigns.css";

const nf = new Intl.NumberFormat("fr-FR");

/**
 * Notifications push → campagnes vers les visiteurs et clients abonnés :
 * composition, segment, aperçu, programmation (heure du Maroc), validation
 * par l'administrateur, historique et statistiques (envoyées, échecs,
 * ouvertes, visites, devis et réservations attribués au lien de la campagne).
 */
export default function PushCampaignsPage() {
  const { user } = useAuth() || {};
  const admin = isAdminUser(user);
  const { packages, destinations } = useTravelData();
  const seo = useSeoPages();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState({ status: "loading", campaigns: [], audience: null, error: null });
  const [editing, setEditing] = useState(null); // campagne ouverte (ou { status: "new" })
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.all([listCampaigns(), getAudience()])
      .then(([campaigns, audience]) => alive && setState({ status: "ready", campaigns, audience, error: null }))
      .catch((e) => alive && setState({ status: e?.code === 404 ? "unavailable" : "error", campaigns: [], audience: null, error: e }));
    return () => { alive = false; };
  }, [reload]);

  // ?new=1 (barre du haut, palette) : nouvelle campagne.
  useEffect(() => {
    if (params.get("new") !== "1") return;
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- lien entrant, appliqué une fois */
    setEditing({ status: "new", ...emptyCampaign() });
    setParams((p) => { p.delete("new"); return p; }, { replace: true });
  }, [params, setParams]);

  const names = useMemo(() => destinationNames(destinations, seo), [destinations, seo]);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const a = state.audience;

  return (
    <Page
      title="Notifications push"
      subtitle="Campagnes vers les visiteurs et clients abonnés : nouveaux départs, Omra, offres. Un conseiller prépare, l'administrateur valide et envoie."
    >
      {state.status === "loading" && <Card><Loading variant="list" /></Card>}
      {state.status === "unavailable" && (
        <Card>
          <div className="pc-head">
            <div>
              <h2 className="pc-title">Disponible après la mise à jour de l'API</h2>
              <p className="pc-text">L'API en service ne gère pas encore les campagnes de notifications push.</p>
            </div>
            <Badge cls="warn">Mise à jour requise</Badge>
          </div>
        </Card>
      )}
      {state.status === "error" && (
        <Card>
          <ErrorNote error={state.error} />
          <button type="button" className="res-btn" onClick={refresh}>Réessayer</button>
        </Card>
      )}

      {state.status === "ready" && (
        <>
          <Kpis
            items={[
              { label: "Abonnés aux offres", value: nf.format(a?.marketing ?? 0), hint: "Visiteurs ayant accepté les notifications" },
              { label: "Intéressés par l'Omra", value: nf.format(a?.omra ?? 0), hint: "Ouverture des inscriptions" },
              { label: "Clients connectés", value: nf.format(a?.service ?? 0), hint: "Suivi de dossier (service)" },
              { label: "Langues", value: `${a?.langs?.fr ?? 0} · ${a?.langs?.en ?? 0} · ${a?.langs?.ar ?? 0}`, hint: "FR · EN · AR" },
            ]}
          />

          <Card flush label="Campagnes">
            <div className="ops-card-bar">
              <b className="pc-bar-title">Campagnes</b>
              <span className="ops-spacer" />
              <span className="ops-card-note">Heures : Maroc · visites, devis et réservations attribués au lien de la campagne</span>
            </div>
            {state.campaigns.length === 0 ? (
              <div className="ops-empty">
                <div className="ops-empty-icon"><Bell size={18} strokeWidth={1.8} /></div>
                <p className="ops-empty-title">Aucune campagne pour l'instant</p>
                <div className="ops-muted">Préparez un message pour les abonnés : un départ qui ouvre, l'Omra, une offre.</div>
              </div>
            ) : (
              <div className="ops-scroll">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th className="pc-camp-col">Campagne</th>
                      <th>Statut</th>
                      <th>Envoi</th>
                      <th className="num">Reçues</th>
                      <th className="num">Ouvertes</th>
                      <th className="num">Visites</th>
                      <th className="num">Devis</th>
                      <th className="num">Réservations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.campaigns.map((c) => {
                      const st = CAMPAIGN_STATUS[c.status] || CAMPAIGN_STATUS.draft;
                      return (
                        <tr key={c.id} className="is-clickable" onClick={() => setEditing(c)}>
                          <td className="pc-camp-col">
                            <div className="ops-2l">
                              <button type="button" className="pc-link" onClick={(e) => { e.stopPropagation(); setEditing(c); }}>{c.title}</button>
                              <span className="s">{segmentLabel(c.segment, names)}{c.createdBy ? ` · par ${c.createdBy}` : ""}</span>
                            </div>
                          </td>
                          <td><Badge cls={st.cls} title={c.lastError || undefined}>{st.label}</Badge></td>
                          <td className="nowrap">{moroccoDate(c.sentAt || c.scheduledAt) || <span className="ops-muted">—</span>}</td>
                          <td className="num">{c.stats.sent}{c.stats.failed ? <span className="ops-muted"> / {c.stats.failed} échec{c.stats.failed > 1 ? "s" : ""}</span> : null}</td>
                          <td className="num">{c.stats.clicked}{c.stats.sent ? <span className="ops-muted"> · {rate(c.stats.clicked, c.stats.sent)} %</span> : null}</td>
                          <td className="num">{c.stats.visits}</td>
                          <td className="num">{c.stats.leads}</td>
                          <td className="num">{c.stats.reservations}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="pc-grid">
            <Card label="Abonnés par destination">
              <h2 className="pc-title">Abonnés par destination</h2>
              {a?.destinations?.length ? (
                <ul className="pc-list">
                  {a.destinations.map((d) => <li key={d.id}><span>{destinationLabel(d.id, names)}</span><b>{d.subscribers}</b></li>)}
                </ul>
              ) : <p className="pc-text">Pas encore d'abonné : les encarts « Être prévenu » des fiches voyage et des pages destination les recueillent.</p>}
            </Card>
            <Card label="Départs à venir">
              <h2 className="pc-title">Clients des prochains départs</h2>
              {a?.departures?.length ? (
                <ul className="pc-list">
                  {a.departures.slice(0, 12).map((d) => (
                    <li key={`${d.packageId}|${d.travelStart}`}>
                      <span>{d.title || d.packageId} · {d.travelStart.split("-").reverse().join("/")}</span>
                      <b title={`${d.clients} client(s)`}>{d.subscribers}</b>
                    </li>
                  ))}
                </ul>
              ) : <p className="pc-text">Aucun départ à venir avec des clients abonnés.</p>}
            </Card>
          </div>
        </>
      )}

      {editing && (
        <CampaignEditor
          initial={editing}
          admin={admin}
          userId={user?.$id}
          audience={a}
          names={names}
          links={linkOptions(seo)}
          images={catalogueImages(packages, destinations)}
          onClose={() => setEditing(null)}
          onChanged={refresh}
        />
      )}
    </Page>
  );
}

function CampaignEditor({ initial, admin, userId, audience, names, links, images, onClose, onChanged }) {
  const [c, setC] = useState(() => ({ ...emptyCampaign(), ...initial, segment: { kind: "all", langs: [], ...(initial.segment || {}) } }));
  const [count, setCount] = useState(null);
  const [when, setWhen] = useState(() => initial.scheduledLocal || moroccoLocal(60));
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const actions = campaignActions(c, { isAdmin: admin, userId });
  const readOnly = !actions.edit;
  const errors = validateCampaign(c);
  const valid = !Object.keys(errors).length;
  const set = (patch) => setC((x) => ({ ...x, ...patch }));
  const setSeg = (patch) => setC((x) => ({ ...x, segment: { ...x.segment, ...patch } }));

  // Nombre d'abonnés visés, recalculé quand le segment change.
  const segKey = JSON.stringify(c.segment);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      countAudience(JSON.parse(segKey)).then((n) => alive && setCount(n)).catch(() => alive && setCount(null));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [segKey]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const payload = () => ({ title: c.title.trim(), body: c.body.trim(), image: c.image || null, linkPath: c.linkPath, segment: c.segment });

  /** Enregistre (création ou modification) et renvoie la campagne à jour. */
  const persist = async () => {
    const saved = c.status === "new" ? await createCampaign(payload()) : actions.save ? await updateCampaign(c.id, payload()) : c;
    setC((x) => ({ ...x, ...saved }));
    return saved;
  };

  const run = (key, fn, ok) => async () => {
    setBusy(key);
    setNote(null);
    try {
      const out = await fn();
      if (out?.id) setC((x) => ({ ...x, ...out }));
      setNote({ tone: "ok", text: typeof ok === "function" ? ok(out) : ok });
      onChanged();
    } catch (e) {
      setNote({ tone: "danger", text: pushErrorText(e, "Action impossible.") });
    } finally {
      setBusy(null);
    }
  };

  const save = run("save", persist, "Brouillon enregistré.");
  const submit = run("submit", async () => submitCampaign((await persist()).id), "Soumise à l'administrateur pour validation.");
  const sendNow = run("now", async () => approveCampaign((await persist()).id), "Validée : envoi en cours.");
  const schedule = run("schedule", async () => approveCampaign((await persist()).id, when), (o) => `Programmée le ${moroccoDate(o?.scheduledAt)} (heure du Maroc).`);
  const cancel = run("cancel", () => cancelCampaign(c.id), "Envoi annulé.");
  const test = run("test", async () => testCampaign((await persist()).id), (o) => `Aperçu envoyé à ${o?.sent ?? 0} de vos appareils.`);
  const remove = run("remove", async () => {
    await deleteCampaign(c.id);
    onClose();
  }, "Supprimée.");

  const st = CAMPAIGN_STATUS[c.status];
  const destOptions = [...new Set([...(audience?.destinations || []).map((d) => d.id), ...names.keys()])];
  const subsOf = (id) => audience?.destinations?.find((d) => d.id === id)?.subscribers ?? 0;

  return (
    <div className="pc-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pc-sheet" role="dialog" aria-modal="true" aria-labelledby="pc-sheet-title">
        <header className="pc-sheet-head">
          <div>
            <h2 id="pc-sheet-title" className="pc-title">{c.status === "new" ? "Nouvelle campagne" : c.title || "Campagne"}</h2>
            {st && <Badge cls={st.cls}>{st.label}</Badge>}
          </div>
          <button type="button" className="ops-icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>

        <div className="pc-sheet-body">
          <div className="pc-form">
            <label className="pc-field">
              <span>Titre <em>{c.title.length}/{TITLE_MAX}</em></span>
              <input value={c.title} maxLength={TITLE_MAX} disabled={readOnly} onChange={(e) => set({ title: e.target.value })} placeholder="Ex. Omra de Ramadan : inscriptions ouvertes" />
              {errors.title && c.title && <small className="pc-err">{errors.title}</small>}
            </label>
            <label className="pc-field">
              <span>Texte <em>{c.body.length}/{BODY_MAX}</em></span>
              <textarea rows={3} value={c.body} maxLength={BODY_MAX} disabled={readOnly} onChange={(e) => set({ body: e.target.value })} placeholder="Une phrase : ce qui est nouveau, pour qui." />
            </label>
            <label className="pc-field">
              <span>Lien (page du site)</span>
              <select value={links.some((l) => l.path === c.linkPath) ? c.linkPath : "__custom"} disabled={readOnly} onChange={(e) => e.target.value !== "__custom" && set({ linkPath: e.target.value })}>
                {links.map((l) => <option key={l.path} value={l.path}>{l.label}</option>)}
                <option value="__custom">Autre page…</option>
              </select>
              {!links.some((l) => l.path === c.linkPath) && (
                <input value={c.linkPath} disabled={readOnly} onChange={(e) => set({ linkPath: e.target.value })} placeholder="/voyages/…" />
              )}
              <small className="pc-hint">Mesuré : utm_source=push et le code de la campagne sont ajoutés au lien.</small>
              {errors.linkPath && <small className="pc-err">{errors.linkPath}</small>}
            </label>
            <div className="pc-field">
              <span>Image (facultative, Android et ordinateur)</span>
              <div className="pc-images" role="radiogroup" aria-label="Image du catalogue">
                <button type="button" role="radio" aria-checked={!c.image} className="pc-img is-none" disabled={readOnly} onClick={() => set({ image: "" })}>Sans</button>
                {images.slice(0, 18).map((img) => (
                  <button key={img.url} type="button" role="radio" aria-checked={c.image === img.url} className="pc-img" disabled={readOnly} onClick={() => set({ image: img.url })} title={img.label}>
                    <img src={img.url} alt={img.label} onError={(e) => { e.currentTarget.parentElement.hidden = true; }} />
                  </button>
                ))}
              </div>
            </div>

            <fieldset className="pc-field pc-seg" disabled={readOnly}>
              <legend>Destinataires</legend>
              {[
                ["all", "Tous les abonnés aux offres", audience?.marketing],
                ["destination", "Intéressés par une destination", null],
                ["omra", "Intéressés par l'Omra", audience?.omra],
                ["departure", "Clients d'un départ (suivi de dossier)", null],
              ].map(([kind, label, n]) => (
                <label key={kind} className="pc-radio">
                  <input type="radio" name="pc-kind" checked={c.segment.kind === kind} onChange={() => setSeg({ kind })} />
                  {label}{n != null && <em>{n}</em>}
                </label>
              ))}
              {c.segment.kind === "destination" && (
                <div className="pc-chips">
                  {destOptions.length ? destOptions.map((id) => {
                    const on = (c.segment.destinations || []).includes(id);
                    return (
                      <button key={id} type="button" className="ops-chip" aria-pressed={on} onClick={() => setSeg({ destinations: on ? c.segment.destinations.filter((x) => x !== id) : [...(c.segment.destinations || []), id] })}>
                        {destinationLabel(id, names)}<span className="n">{subsOf(id)}</span>
                      </button>
                    );
                  }) : <small className="pc-hint">Aucune destination au catalogue.</small>}
                </div>
              )}
              {c.segment.kind === "departure" && (
                <select
                  value={c.segment.packageId ? `${c.segment.packageId}|${c.segment.travelStart}` : ""}
                  onChange={(e) => { const [packageId, travelStart] = e.target.value.split("|"); setSeg({ packageId, travelStart }); }}
                >
                  <option value="">Choisir un départ…</option>
                  {(audience?.departures || []).map((d) => (
                    <option key={`${d.packageId}|${d.travelStart}`} value={`${d.packageId}|${d.travelStart}`}>
                      {d.title || d.packageId} — {d.travelStart.split("-").reverse().join("/")} ({d.subscribers} abonné{d.subscribers > 1 ? "s" : ""})
                    </option>
                  ))}
                </select>
              )}
              <div className="pc-langs">
                {Object.entries(LANG_LABELS).map(([code, label]) => {
                  const on = (c.segment.langs || []).includes(code);
                  return (
                    <label key={code} className="ops-check bare">
                      <input type="checkbox" checked={on} onChange={() => setSeg({ langs: on ? c.segment.langs.filter((l) => l !== code) : [...(c.segment.langs || []), code] })} />
                      {label}
                    </label>
                  );
                })}
                <small className="pc-hint">Aucune case : toutes les langues.</small>
              </div>
              {errors.segment && <small className="pc-err">{errors.segment}</small>}
            </fieldset>
          </div>

          <aside className="pc-preview" aria-label="Aperçu">
            <span className="pc-preview-label">Aperçu sur un téléphone</span>
            <div className="pc-phone">
              <div className="pc-notif">
                <img src="/pwa/icon-192.png" alt="" className="pc-notif-icon" />
                <div className="pc-notif-text">
                  <span className="pc-notif-app">Follow Me Travel · maintenant</span>
                  <b>{c.title || "Titre de la notification"}</b>
                  <span>{c.body || "Texte de la notification"}</span>
                </div>
              </div>
              {c.image && <img key={c.image} src={c.image} alt="" className="pc-notif-image" onError={(e) => { e.currentTarget.hidden = true; }} />}
              {c.segment.kind !== "departure" && <span className="pc-notif-action">Se désabonner</span>}
            </div>
            <p className="pc-count">
              {count == null ? "…" : <><b>{nf.format(count)}</b> abonné{count > 1 ? "s" : ""} visé{count > 1 ? "s" : ""}</>}
            </p>
            {c.stats && c.status !== "new" && (
              <dl className="pc-stats">
                <div><dt>Reçues</dt><dd>{c.stats.sent}</dd></div>
                <div><dt>Échecs</dt><dd>{c.stats.failed}</dd></div>
                <div><dt>Ouvertes</dt><dd>{c.stats.clicked}</dd></div>
                <div><dt>Visites</dt><dd>{c.stats.visits}</dd></div>
                <div><dt>Devis</dt><dd>{c.stats.leads}</dd></div>
                <div><dt>Réservations</dt><dd>{c.stats.reservations}</dd></div>
              </dl>
            )}
          </aside>
        </div>

        {note && <div className={`ops-alert ${note.tone} pc-note`} role="status">{note.text}</div>}

        <footer className="pc-sheet-foot">
          {actions.remove && <button type="button" className="res-btn danger" disabled={!!busy} onClick={remove}>Supprimer</button>}
          {actions.cancel && <button type="button" className="res-btn" disabled={!!busy} onClick={cancel}>Annuler l'envoi</button>}
          <span className="ops-spacer" />
          {actions.test && <button type="button" className="res-btn" disabled={!!busy || !valid} onClick={test}><Send size={14} /> Tester sur mes appareils</button>}
          {actions.save && <button type="button" className="res-btn" disabled={!!busy || !valid} onClick={save}>{busy === "save" ? "Enregistrement…" : "Enregistrer le brouillon"}</button>}
          {actions.submit && <button type="button" className="res-btn primary" disabled={!!busy || !valid} onClick={submit}>Soumettre à l'administrateur</button>}
          {actions.approve && (
            <>
              <label className="pc-when">
                <span>Heure du Maroc</span>
                <input type="datetime-local" value={when} min={moroccoLocal(0)} onChange={(e) => setWhen(e.target.value)} />
              </label>
              <button type="button" className="res-btn" disabled={!!busy || !valid || !count} onClick={schedule}>Programmer</button>
              <button type="button" className="res-btn primary" disabled={!!busy || !valid || !count} onClick={sendNow}>Envoyer maintenant</button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
