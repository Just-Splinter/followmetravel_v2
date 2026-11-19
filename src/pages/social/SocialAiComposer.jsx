import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Check as CheckIcon, Film, RotateCcw, Sparkles, X } from "lucide-react";
import { Check, Loading } from "../../components/ops/OpsUI";
import { AdminListSkeleton } from "../../components/skeleton/AdminSkeletons";
import { useTravelDataOptional } from "../../context/TravelDataContext";
import { SITE_URL, packagePath, packageSeo } from "../../marketing/seo";
import { destinationPath, isOmraDestination, isPublicPackage } from "../../marketing/destinations";
import { omraFromPackages, omraTitle } from "../../services/omra";
import { getAvailability } from "../../services/operations";
import { composeSocialPost } from "../../services/social";
import { NETWORK_KEYS, SAMPLE_SHORT_URL, captionCounters, dayLabel, formatCasa, networkOf, withLink } from "../../services/socialFormat";
import {
  AI_GOALS,
  AI_LANGUAGES,
  AI_SETTINGS_PATH,
  AI_SOURCES,
  AI_TONES,
  aiErrorText,
  composeErrors,
  composePayload,
  defaultGoal,
  filterSources,
  initialCompose,
  isAiNotConfigured,
  isAiRouteMissing,
  joinCaption,
  languagesKey,
  normalizeCompose,
} from "../../services/socialAi";
import { Field, NetworkDot } from "./SocialShared";

/** Voyages, destinations et offres Omra publiés, proposés comme source (avec la page du site liée). */
function useSourceOptions() {
  const ctx = useTravelDataOptional();
  return useMemo(() => {
    const raw = ctx?.packages || [];
    const packages = raw.filter((p) => isPublicPackage(p));
    const dests = (ctx?.destinations || []).filter((d) => d?.name && d.status !== "draft" && !isOmraDestination(d));
    const byLabel = (a, b) => a.label.localeCompare(b.label, "fr");
    const countOf = (d) => packages.filter((p) => String(p.country || "").toLowerCase() === String(d.name).toLowerCase()).length;
    return {
      package: packages
        .map((p) => {
          const seo = packageSeo(p);
          const price = seo.price > 0 ? `dès ${seo.price.toLocaleString("fr-FR").replace(/\s/g, " ")} DH` : "";
          return { id: p.$id, label: p.title || p.$id, sub: [p.country, seo.duration, price].filter(Boolean).join(" · "), linkUrl: `${SITE_URL}${packagePath(p.$id, p.title)}` };
        })
        .sort(byLabel),
      destination: dests
        .map((d) => {
          const n = countOf(d);
          return { id: d.$id || d.name, label: d.name, sub: n ? `${n} voyage${n > 1 ? "s" : ""} publié${n > 1 ? "s" : ""}` : "", linkUrl: `${SITE_URL}${destinationPath(d.name)}` };
        })
        .sort(byLabel),
      omra: [
        { id: "", label: "Toutes les offres Omra", sub: "Page Omra du site", linkUrl: `${SITE_URL}/omra` },
        ...omraFromPackages(raw).map((o) => ({ id: o.$id, label: omraTitle(o, "fr"), sub: "Offre Omra", linkUrl: `${SITE_URL}/omra` })),
      ],
      loading: !!ctx && !ctx.ready,
    };
  }, [ctx]);
}

/** Départs à venir d'un voyage (places restantes, départ garanti), pour viser une date précise. */
function useDepartures(packageId) {
  const [state, setState] = useState({ id: null, list: [] });
  useEffect(() => {
    if (!packageId) return undefined;
    let alive = true;
    const today = new Date().toISOString().slice(0, 10);
    getAvailability(packageId)
      .then((a) => alive && setState({ id: packageId, list: (a?.departures || []).filter((d) => d.start && d.start >= today && !d.closed) }))
      .catch(() => alive && setState({ id: packageId, list: [] }));
    return () => {
      alive = false;
    };
  }, [packageId]);
  return state.id === packageId ? state.list : [];
}

const departureLabel = (d) =>
  [
    dayLabel(d.start, { day: "numeric", month: "long", year: "numeric" }),
    d.remaining !== null && d.remaining !== undefined ? `${d.remaining} place${d.remaining > 1 ? "s" : ""}` : "",
    d.guaranteed ? "départ garanti" : "",
  ].filter(Boolean).join(" · ");

/* ─── Résultat ─────────────────────────────────────────────────────────── */

function Result({ result, edits, setEdits, media, setMedia, useSlot, setUseSlot, linkUrl, isMediaUrl }) {
  const [active, setActive] = useState(result.networks[0]);
  const shown = result.networks.includes(active) ? active : result.networks[0];
  const e = edits[shown] || { text: "", tags: [] };
  const setText = (text) => setEdits((all) => ({ ...all, [shown]: { ...e, text } }));
  const removeTag = (tag) => setEdits((all) => ({ ...all, [shown]: { ...e, tags: e.tags.filter((t) => t !== tag) } }));
  const counters = shown ? captionCounters(withLink(joinCaption(e.text, e.tags), shown, linkUrl ? SAMPLE_SHORT_URL : ""), shown) : [];
  const toggle = (u) => setMedia((m) => (m.includes(u) ? m.filter((x) => x !== u) : [...m, u].slice(0, 10)));

  return (
    <>
      {result.warnings.length > 0 && (
        <div className="soc-inline-msg warn soc-ai-warnings" role="alert">
          <b><AlertTriangle size={13} aria-hidden="true" /> À vérifier</b>
          <ul>{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}

      {(result.title || result.ai?.model) && (
        <p className="soc-hint">
          {result.title && <>Titre interne proposé : <b className="soc-ai-strong">{result.title}</b></>}
          {result.ai?.model && <>{result.title ? " · " : ""}Rédigé par {result.ai.model}{result.ai.attempts > 1 ? ` (${result.ai.attempts} essais)` : ""}</>}
        </p>
      )}

      {shown ? (
        <section className="soc-section" aria-label="Légendes proposées">
          <div className="res-tabs soc-net-tabs" role="tablist" aria-label="Réseau affiché">
            {result.networks.map((n) => (
              <button key={n} type="button" role="tab" aria-selected={n === shown} className={`res-tab ${n === shown ? "active" : ""}`} onClick={() => setActive(n)}>
                {networkOf(n).label}
              </button>
            ))}
          </div>
          <Field
            label={`Légende ${networkOf(shown).label}`}
            htmlFor="soc-ai-caption"
            help="Texte proposé pour ce réseau, modifiable. Le lien court est ajouté à l'enregistrement du post (à la place de {lien}, sinon en fin de légende) ; les compteurs l'incluent déjà."
            aside={
              <span className="soc-counters">
                {counters.map((c) => (
                  <span key={c.label} className={`soc-counter ${c.tone}`}>{c.label ? `${c.label} ` : ""}{c.count.toLocaleString("fr-FR")} / {c.limit.toLocaleString("fr-FR")}</span>
                ))}
              </span>
            }
          >
            <textarea id="soc-ai-caption" className="soc-input" rows={8} dir="auto" value={e.text} onChange={(ev) => setText(ev.target.value)} />
          </Field>
          <Field label={`Hashtags (${e.tags.length})`} hint={e.tags.length ? "Ajoutés en fin de légende. Retirez ceux qui ne conviennent pas." : "Aucun hashtag pour ce réseau."}>
            {e.tags.length > 0 && (
              <ul className="soc-ai-tags" aria-label={`Hashtags ${networkOf(shown).label}`}>
                {e.tags.map((t) => (
                  <li key={t}>
                    <span dir="auto">{t}</span>
                    <button type="button" onClick={() => removeTag(t)} aria-label={`Retirer ${t}`}><X size={12} /></button>
                  </li>
                ))}
              </ul>
            )}
          </Field>
        </section>
      ) : (
        <p className="soc-inline-msg warn">Aucune légende reçue : régénérez ou changez la demande.</p>
      )}

      <Field
        label={`Images proposées (${media.length}/${result.media.length})`}
        help="Photos du catalogue (stockage public du site) liées à la source choisie. Cochées = ajoutées au post, à la place de ses images actuelles."
      >
        {result.media.length ? (
          <div className="soc-picker soc-ai-media">
            <ul>
              {result.media.map((u, i) => (
                <li key={u}>
                  <button type="button" aria-pressed={media.includes(u)} onClick={() => toggle(u)} aria-label={`Image ${i + 1}${media.includes(u) ? " (choisie)" : ""}`}>
                    <img src={u} alt="" loading="lazy" />
                    {media.includes(u) && <span className="soc-picker-on"><CheckIcon size={14} /></span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : <p className="soc-hint">Aucune image proposée : le post garde ses images.</p>}
        {media.some((u) => !isMediaUrl(u)) && <p className="soc-inline-msg warn">Une image ne vient pas du stockage du site : l'API la refusera à l'enregistrement.</p>}
      </Field>

      <Field label="Faits utilisés" help="Données réelles du catalogue transmises à l'IA. Tout chiffre des légendes doit en venir : vérifiez-les avant de publier.">
        {result.facts.length ? (
          <ul className="soc-ai-facts">
            {result.facts.map((f, i) => (
              <li key={`${f.label}-${i}`}>
                <span className="soc-ai-fact-label">{f.label}</span>
                <b dir="auto">{f.value}</b>
                {f.source && <span className="soc-ai-fact-src">{f.source}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="soc-hint">Aucun fait du catalogue : la légende ne contient ni prix ni date.</p>}
      </Field>

      {result.suggestedScheduledAt && (
        <Check checked={useSlot} onChange={setUseSlot}>
          <span>Programmer au prochain créneau libre du plan : <b>{formatCasa(result.suggestedScheduledAt, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</b> (heure du Maroc)</span>
        </Check>
      )}
    </>
  );
}

/* ─── Panneau ──────────────────────────────────────────────────────────── */

/**
 * « Créer avec l'IA » (éditeur de post) : source (voyage et date de départ,
 * destination, Omra, texte libre), objectif, ton, langues, réseaux, puis
 * légendes par réseau proposées par l'API à partir du catalogue réel.
 * « Utiliser » remplit l'éditeur ; rien n'est enregistré ni publié ici.
 */
export default function SocialAiComposer({ editorForm, offered, plans, links, available = true, isMediaUrl = () => true, onUse, onClose, onGenerated }) {
  const titleId = useId();
  const options = useSourceOptions();
  const [form, setForm] = useState(() => initialCompose({ networks: editorForm.networks, enabled: offered, plans }));
  const [q, setQ] = useState("");
  const [phase, setPhase] = useState("form"); // form | loading | result
  const [error, setError] = useState(null);
  const [unavailable, setUnavailable] = useState(!available);
  const [result, setResult] = useState(null);
  const [edits, setEdits] = useState({});
  const [media, setMedia] = useState([]);
  const [useSlot, setUseSlot] = useState(true);
  const departures = useDepartures(form.source.type === "package" ? form.source.id : null);
  const s = form.source;
  const list = s.type === "free" ? [] : options[s.type] || [];
  const found = filterSources(list, q, 40);
  const selected = list.find((o) => String(o.id) === String(s.id)) || null;
  const errors = composeErrors(form);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (phase !== "loading") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase, onClose]);

  const setSource = (patch) => setForm((f) => ({ ...f, source: { ...f.source, ...patch } }));
  const setType = (type) => {
    setQ("");
    setForm((f) => ({ ...f, goal: defaultGoal(type), departureDate: "", source: { type, id: "", linkUrl: type === "omra" ? `${SITE_URL}/omra` : "", brief: f.source.brief } }));
  };
  const pick = (o) => setForm((f) => ({ ...f, departureDate: "", source: { ...f.source, id: o.id, linkUrl: o.linkUrl } }));
  const toggleNet = (n) => setForm((f) => ({ ...f, networks: f.networks.includes(n) ? f.networks.filter((x) => x !== n) : [...f.networks, n].sort((a, b) => NETWORK_KEYS.indexOf(a) - NETWORK_KEYS.indexOf(b)) }));

  const generate = async () => {
    if (errors.length) {
      setError({ text: errors.join(" ") });
      return;
    }
    setPhase("loading");
    setError(null);
    try {
      const r = normalizeCompose(await composeSocialPost(composePayload(form)), { networks: form.networks });
      setResult(r);
      setEdits(Object.fromEntries(r.networks.map((n) => [n, { text: r.captions[n].text, tags: r.captions[n].tags }])));
      setMedia(r.media.filter((u) => isMediaUrl(u)));
      setUseSlot(!!r.suggestedScheduledAt);
      setPhase("result");
      onGenerated?.();
    } catch (e) {
      if (isAiRouteMissing(e)) setUnavailable(true);
      setError({ text: aiErrorText(e), settings: isAiNotConfigured(e) });
      setPhase(result ? "result" : "form");
    }
  };

  const use = (openVideo = false) => onUse(result, { edits, media, useSlot, openVideo });

  const body =
    phase === "loading" ? (
      <div className="soc-ai-loading" role="status" aria-live="polite">
        <Loading variant="spinner" label="Rédaction en cours : lecture du catalogue (prix, dates, places), puis une légende par réseau. Comptez 10 à 40 secondes." />
      </div>
    ) : phase === "result" && result ? (
      <Result result={result} edits={edits} setEdits={setEdits} media={media} setMedia={setMedia} useSlot={useSlot} setUseSlot={setUseSlot} linkUrl={result.linkUrl || editorForm.linkUrl} isMediaUrl={isMediaUrl} />
    ) : (
      <>
        <Field label="Source" help="L'IA écrit à partir des données réelles du catalogue de la source : prix « à partir de », dates de départ, places restantes, durée, inclusions. Texte libre : décrivez le sujet, aucun chiffre ne sera inventé.">
          <div className="ops-seg soc-ai-seg" role="group" aria-label="Type de source">
            {AI_SOURCES.map((x) => <button key={x.key} type="button" aria-pressed={s.type === x.key} onClick={() => setType(x.key)}>{x.label}</button>)}
          </div>
        </Field>

        {s.type !== "free" ? (
          <div className="soc-field">
            <input
              type="search"
              className="soc-input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={s.type === "package" ? "Chercher un voyage (titre, pays)…" : s.type === "destination" ? "Chercher une destination…" : "Chercher une offre Omra…"}
              aria-label="Chercher dans le catalogue"
            />
            {options.loading ? <AdminListSkeleton label="Chargement du catalogue…" rows={4} /> : (
              <div className="soc-ai-options" role="radiogroup" aria-label="Choix dans le catalogue">
                {found.length ? found.map((o) => {
                  const on = selected === o;
                  return (
                    <button key={`${o.id}-${o.label}`} type="button" role="radio" aria-checked={on} className="soc-ai-option" onClick={() => pick(o)}>
                      <span className="soc-ai-radio" aria-hidden="true" />
                      <span className="soc-ai-option-text"><b>{o.label}</b>{o.sub && <span>{o.sub}</span>}</span>
                    </button>
                  );
                }) : <p className="ops-muted soc-ai-none">{list.length ? "Aucun résultat : modifiez la recherche." : "Rien de publié dans le catalogue pour l'instant."}</p>}
              </div>
            )}
            {list.length > found.length && <p className="soc-hint">{found.length} sur {list.length} affichés : précisez la recherche.</p>}
          </div>
        ) : (
          <Field label="Sujet du post" htmlFor="soc-ai-brief" hint="Ex. : conseils pour préparer un premier voyage en Asie ; ouverture de l'agence le samedi.">
            <textarea id="soc-ai-brief" className="soc-input" rows={3} dir="auto" maxLength={1000} value={s.brief} onChange={(e) => setSource({ brief: e.target.value })} />
          </Field>
        )}

        {s.type === "free" && (
          <Field label="Lien vers le site (facultatif)" htmlFor="soc-ai-link">
            <select id="soc-ai-link" className="soc-input" value={s.linkUrl} onChange={(e) => setSource({ linkUrl: e.target.value })}>
              <option value="">Aucun lien</option>
              {links.groups.map((g) => (
                <optgroup key={g.label} label={g.label}>{g.items.map((i) => <option key={i.url} value={i.url}>{i.label}</option>)}</optgroup>
              ))}
            </select>
          </Field>
        )}

        {s.type === "package" && s.id && (
          <Field label="Date de départ" htmlFor="soc-ai-dep" help="Une date précise : la légende cite ce départ (prix, places restantes). Sinon, les prochains départs du voyage.">
            <select id="soc-ai-dep" className="soc-input" value={form.departureDate} onChange={(e) => setForm((f) => ({ ...f, departureDate: e.target.value }))}>
              <option value="">Prochains départs</option>
              {departures.map((d) => <option key={d.start} value={d.start}>{departureLabel(d)}</option>)}
            </select>
          </Field>
        )}

        {s.type !== "free" && (
          <Field label="Consignes (facultatif)" htmlFor="soc-ai-hint">
            <input id="soc-ai-hint" className="soc-input" dir="auto" maxLength={300} value={s.brief} onChange={(e) => setSource({ brief: e.target.value })} placeholder="Ex. : insister sur le départ garanti, public familles…" />
          </Field>
        )}

        <Field label="Objectif" help="« Dernières places » n'est retenu que si les places restantes du départ le justifient ; sinon l'IA écrit un post « nouveau départ » et le signale.">
          <div className="soc-row" role="group" aria-label="Objectif">
            {AI_GOALS.map((g) => <button key={g.key} type="button" className="ops-chip" aria-pressed={form.goal === g.key} onClick={() => setForm((f) => ({ ...f, goal: g.key }))}>{g.label}</button>)}
          </div>
        </Field>

        <div className="soc-ai-two">
          <Field label="Ton">
            <div className="ops-seg soc-ai-seg" role="group" aria-label="Ton">
              {AI_TONES.map((t) => <button key={t.key} type="button" aria-pressed={form.tone === t.key} onClick={() => setForm((f) => ({ ...f, tone: t.key }))}>{t.label}</button>)}
            </div>
          </Field>
          <Field label="Langues" help="Bilingue : le texte français puis le texte arabe dans la même légende.">
            <div className="ops-seg soc-ai-seg" role="group" aria-label="Langues">
              {AI_LANGUAGES.map((l) => <button key={l.key} type="button" aria-pressed={languagesKey(form.languages) === l.key} onClick={() => setForm((f) => ({ ...f, languages: l.value }))}>{l.label}</button>)}
            </div>
          </Field>
        </div>

        <Field label="Réseaux" help="Une légende adaptée par réseau : longueur, style (emojis modérés et hashtags sur Instagram et TikTok, plus descriptif sur Facebook, professionnel sur LinkedIn, court sur X).">
          {offered.length ? (
            <div className="soc-net-pick" role="group" aria-label="Réseaux">
              {offered.map((n) => (
                <button key={n} type="button" className="soc-net-toggle" aria-pressed={form.networks.includes(n)} onClick={() => toggleNet(n)}>
                  <NetworkDot network={n} withLabel />
                </button>
              ))}
            </div>
          ) : <p className="soc-inline-msg warn">Aucun réseau n'est activé dans l'onglet Plan.</p>}
        </Field>
      </>
    );

  return createPortal(
    <div className="soc-dialog-backdrop soc-vw-backdrop" onMouseDown={(e) => e.target === e.currentTarget && phase !== "loading" && onClose()}>
      <div className="soc-vw soc-ai" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="soc-vw-head">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId}><Sparkles size={16} aria-hidden="true" /> Créer avec l'IA</h2>
            <p className="soc-sheet-sub">
              {phase === "result"
                ? `Proposition pour ${selected?.label || (s.type === "free" ? "un sujet libre" : "la source choisie")} : relisez, modifiez, puis « Utiliser ».`
                : "Légendes rédigées à partir du catalogue réel. Rien n'est enregistré ni publié ici."}
            </p>
          </div>
          <button type="button" className="ops-icon-btn" onClick={onClose} aria-label="Fermer" disabled={phase === "loading"}><X size={16} /></button>
        </header>

        <div className="soc-vw-body">
          {unavailable && <p className="soc-inline-msg warn" role="status">Disponible après la mise à jour de l'API : la création avec l'IA sera proposée ici.</p>}
          {error && (
            <p className="soc-inline-msg danger" role="alert">
              {error.text}
              {error.settings && <> <Link className="ops-link" to={AI_SETTINGS_PATH}>Ouvrir les Intégrations</Link></>}
            </p>
          )}
          {body}
        </div>

        <footer className="soc-vw-foot">
          {phase === "result" && result ? (
            <>
              <button type="button" className="res-btn" onClick={() => { setPhase("form"); setError(null); }}><ArrowLeft size={14} /> Modifier la demande</button>
              <button type="button" className="res-btn" onClick={generate}><RotateCcw size={14} /> Régénérer</button>
              <span className="soc-spacer" />
              {result.video.suggested && (
                <button type="button" className="res-btn" onClick={() => use(true)} title="Remplit le post puis ouvre l'assistant vidéo avec les textes et photos proposés"><Film size={14} /> Créer la vidéo</button>
              )}
              <button type="button" className="res-btn primary" onClick={() => use(false)} disabled={!result.networks.length}><CheckIcon size={14} /> Utiliser</button>
            </>
          ) : (
            <>
              <button type="button" className="res-btn" onClick={onClose} disabled={phase === "loading"}>Annuler</button>
              {result && phase === "form" && <button type="button" className="res-btn" onClick={() => setPhase("result")}>Revoir la proposition</button>}
              <span className="soc-spacer" />
              <button type="button" className="res-btn primary" onClick={generate} disabled={phase === "loading" || unavailable || !offered.length}>
                <Sparkles size={14} /> {phase === "loading" ? "Génération…" : "Générer"}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body
  );
}
