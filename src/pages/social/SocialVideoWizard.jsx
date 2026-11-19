import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Check as CheckIcon, Download, Film, GripVertical, RotateCcw, Sparkles, Trash2, Upload, X } from "lucide-react";
import StorageService from "../../services/storage";
import { createSocialVideo, downloadImage, getSocialVideo, isUnavailable, isUnknownPage, prefillSocialVideo, socialError } from "../../services/social";
import { networkOf } from "../../services/socialFormat";
import {
  NETWORK_VIDEO,
  PER_IMAGE_MAX,
  POLL_GIVE_UP_MS,
  POLL_MS,
  VIDEO_FORMATS,
  VIDEO_FORMAT_KEYS,
  VIDEO_LANGUAGES,
  VIDEO_LIMITS,
  VIDEO_STATUS,
  VIDEO_TEMPLATES,
  VIDEO_TEXT_FIELDS,
  WIZARD_STEPS,
  applyPrefill,
  durationAdvice,
  durationInfo,
  firstInvalidStep,
  formatBytes,
  formatFit,
  formatSeconds,
  initialVideoState,
  isActiveVideo,
  isVideoUrl,
  moveItem,
  normalizePrefill,
  normalizeVideo,
  perImageAllowed,
  setVideoLanguage,
  textCounter,
  toggleImage,
  validateVideoStep,
  videoFileName,
  videoPayload,
} from "../../services/socialVideo";
import { Badge } from "../../components/ops/OpsUI";
import { AdminThumbsSkeleton } from "../../components/skeleton/AdminSkeletons";
import { Field, Help } from "./SocialShared";

const labels = (nets) => nets.map((n) => networkOf(n).label).join(", ");

/** Échec du pré-remplissage : API pas à jour, page non reconnue par le catalogue, autre erreur. */
const prefillFailure = (e) =>
  isUnknownPage(e)
    ? { status: "unknown", error: socialError(e, "Page non reconnue par le catalogue : écrivez les textes à l'étape 3.") }
    : isUnavailable(e)
      ? { status: "unavailable" }
      : { status: "error", error: socialError(e, "Pré-remplissage impossible.") };

/* ─── Étape 2 : images (choix et ordre) ─────────────────────────────────── */

function ImageOrder({ images, perImage, onChange }) {
  const [drag, setDrag] = useState(null);
  const move = (from, to) => onChange(moveItem(images, from, to));
  if (!images.length) return <p className="soc-hint">Aucune image choisie : sélectionnez-en au moins {VIDEO_LIMITS.minImages} ci-dessous.</p>;
  return (
    <ol className="soc-vw-order" aria-label="Ordre des images dans la vidéo">
      {images.map((u, i) => (
        <li
          key={u}
          draggable
          onDragStart={(e) => {
            setDrag(i);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (drag !== null && drag !== i) move(drag, i);
            setDrag(null);
          }}
          onDragEnd={() => setDrag(null)}
          className={drag === i ? "is-drag" : ""}
        >
          <span className="soc-vw-num" aria-hidden="true">{i + 1}</span>
          {i === 0 && <span className="soc-vw-cap">Ouverture · titre</span>}
          <img src={u} alt={`Image ${i + 1}`} />
          {perImageAllowed(i) && perImage[u] && <span className="soc-vw-cap" dir="auto">{perImage[u]}</span>}
          <span className="soc-vw-grip" aria-hidden="true"><GripVertical size={14} /></span>
          <span className="soc-vw-btns">
            <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Avancer l'image ${i + 1}`}><ArrowLeft size={13} /></button>
            <button type="button" onClick={() => move(i, i + 1)} disabled={i === images.length - 1} aria-label={`Reculer l'image ${i + 1}`}><ArrowRight size={13} /></button>
            <button type="button" onClick={() => onChange(images.filter((x) => x !== u))} aria-label={`Retirer l'image ${i + 1}`}><Trash2 size={13} /></button>
          </span>
        </li>
      ))}
    </ol>
  );
}

function ImageGroup({ title, items, selected, onToggle, full }) {
  if (!items.length) return null;
  return (
    <div className="soc-vw-group">
      <span className="soc-field-label">{title}</span>
      <ul className="soc-vw-pick">
        {items.map((img) => {
          const on = selected.includes(img.url);
          return (
            <li key={img.url}>
              <button type="button" aria-pressed={on} onClick={() => onToggle(img.url)} title={img.label || ""} disabled={!on && full}>
                <img src={img.url} alt={img.label || ""} loading="lazy" />
                {on && <span className="soc-picker-on"><b>{selected.indexOf(img.url) + 1}</b></span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─── Étape 4 : aperçu du cadrage et des zones de sécurité ──────────────── */

function SafeFrame({ format, image, title, subtitle, language }) {
  const f = VIDEO_FORMATS[format] || VIDEO_FORMATS.vertical;
  const vertical = format === "vertical";
  return (
    <figure className={`soc-vw-frame f-${format}`} style={{ aspectRatio: String(f.ratio) }} aria-label={`Cadrage ${f.label}`}>
      {image && <img src={image} alt="" />}
      {vertical && <span className="soc-vw-zone top">Zone de l'interface (~15 %)</span>}
      <span className="soc-vw-safe" dir={language === "ar" ? "rtl" : "auto"}>
        <b>{title || "Titre"}</b>
        {subtitle && <small>{subtitle}</small>}
      </span>
      {vertical && <span className="soc-vw-zone bottom">Légende et boutons du réseau (~20 %)</span>}
    </figure>
  );
}

/* ─── Assistant ─────────────────────────────────────────────────────────── */

/**
 * Assistant « Créer une vidéo » de l'éditeur de post : source et modèle,
 * images (2 à 10, ordre), textes, réglages, puis rendu par l'API avec
 * suivi de la progression. « Utiliser dans le post » remplace les images
 * du post par la vidéo. `prefill` (facultatif) : textes et photos déjà
 * proposés (« Créer la vidéo » de « Créer avec l'IA », même format que
 * POST /videos/prefill) — appliqués à l'ouverture, sans relire le catalogue.
 */
export default function SocialVideoWizard({ form, postId, links, music, isMediaUrl, prefill: given = null, onUse, onClose }) {
  const titleId = useId();
  const [state, setState] = useState(() => {
    const s = initialVideoState(form);
    return given ? applyPrefill(s, normalizePrefill(given), { isMediaUrl }) : s;
  });
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState([]);
  const [prefill, setPrefill] = useState(() => (given ? { status: "done", data: normalizePrefill(given) } : { status: form.linkUrl ? "loading" : "idle" }));
  const [uploaded, setUploaded] = useState([]);
  const [busy, setBusy] = useState(null);
  const [job, setJob] = useState(null);
  const [jobError, setJobError] = useState(null);
  const [notice, setNotice] = useState(null);
  const fileRef = useRef(null);
  const opts = useMemo(() => ({ isMediaUrl, music }), [isMediaUrl, music]);
  const networks = form.networks || [];
  const key = WIZARD_STEPS[step].key;
  const ar = state.language === "ar";
  const set = (patch) => setState((s) => ({ ...s, ...patch }));
  const setText = (k, v) => setState((s) => ({ ...s, texts: { ...s.texts, [k]: v } }));

  // Pré-remplissage depuis la page liée du post, une fois à l'ouverture.
  const linkAtOpen = useRef(given ? "" : form.linkUrl);
  useEffect(() => {
    const url = linkAtOpen.current;
    if (!url) return;
    let alive = true;
    prefillSocialVideo(url, "fr")
      .then((res) => {
        if (!alive) return;
        const p = normalizePrefill(res);
        setState((s) => applyPrefill(s, p, { isMediaUrl }));
        setPrefill({ status: "done", data: p });
      })
      .catch((e) => alive && setPrefill(prefillFailure(e)));
    return () => {
      alive = false;
    };
  }, [isMediaUrl]);

  const runPrefill = async (language = state.language) => {
    if (!state.linkUrl) return;
    setPrefill({ status: "loading" });
    try {
      const p = normalizePrefill(await prefillSocialVideo(state.linkUrl, language));
      setState((s) => applyPrefill(s, p, { overwrite: true, isMediaUrl }));
      setPrefill({ status: "done", data: p });
    } catch (e) {
      setPrefill(prefillFailure(e));
    }
  };
  // Langue changée après un pré-remplissage : textes repris du catalogue dans la nouvelle langue.
  const changeLanguage = (language) => {
    setState((s) => setVideoLanguage(s, language));
    if (state.source === "link" && prefill.status === "done" && language !== state.language) runPrefill(language);
  };

  // Suivi du rendu : sondage toutes les 2,5 s tant qu'il est en file ou en cours.
  const jobId = job?.id;
  const jobActive = isActiveVideo(job);
  useEffect(() => {
    if (!jobId || !jobActive) return;
    let alive = true;
    let timer;
    let fails = 0;
    const started = Date.now();
    const tick = async () => {
      try {
        const v = normalizeVideo(await getSocialVideo(jobId));
        if (!alive) return;
        fails = 0;
        setJob((j) => ({ ...j, ...v, id: v.id || jobId, params: Object.keys(v.params).length ? v.params : j?.params }));
        if (!isActiveVideo(v)) return;
      } catch (e) {
        if (!alive) return;
        if (++fails >= 4) {
          setJobError(socialError(e, "Suivi du rendu impossible."));
          return;
        }
      }
      if (Date.now() - started > POLL_GIVE_UP_MS) {
        setJobError("Le rendu prend plus de temps que prévu : il continue sur le serveur et apparaîtra dans la liste « Vidéos » de l'onglet Posts.");
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [jobId, jobActive]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (busy !== "upload") onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onClose]);

  const goto = (i) => {
    // On n'avance qu'à travers des étapes valides ; revenir en arrière est toujours possible.
    for (let k = step; k < i; k++) {
      const errs = WIZARD_STEPS[k].key === "render" ? [] : validateVideoStep(state, WIZARD_STEPS[k].key, opts);
      if (errs.length) {
        setStep(k);
        setErrors(errs);
        return;
      }
    }
    setErrors([]);
    setStep(i);
  };

  const upload = async (files) => {
    const list = [...(files || [])].slice(0, VIDEO_LIMITS.maxImages - state.images.length);
    if (!list.length) return;
    setBusy("upload");
    setErrors([]);
    try {
      for (const file of list) {
        const res = await StorageService.upload(file);
        const url = res?.url || StorageService.getView(res.$id);
        setUploaded((u) => [...u, { url, label: file.name }]);
        setState((s) => ({ ...s, images: toggleImage(s.images, url) }));
      }
    } catch (e) {
      setErrors([socialError(e, "Envoi de l'image impossible.")]);
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const generate = async () => {
    const bad = firstInvalidStep(state, opts);
    if (bad) {
      setStep(WIZARD_STEPS.findIndex((s) => s.key === bad));
      setErrors(validateVideoStep(state, bad, opts));
      return;
    }
    setBusy("generate");
    setJobError(null);
    try {
      const body = videoPayload(state, { postId });
      const res = await createSocialVideo(body);
      const id = res?.id || res?.$id;
      if (!id) throw new Error("Réponse inattendue de l'API (identifiant du rendu absent).");
      setJob(normalizeVideo({ status: "queued", ...res, id, params: body }));
    } catch (e) {
      setJobError(socialError(e, "Génération impossible."));
    } finally {
      setBusy(null);
    }
  };

  const download = async () => {
    setBusy("download");
    const r = await downloadImage(job.videoUrl, videoFileName(job));
    setNotice(r === "opened" ? "Vidéo ouverte dans un nouvel onglet : clic droit → Enregistrer la vidéo sous." : "Vidéo téléchargée.");
    setBusy(null);
  };

  const restart = () => {
    setJob(null);
    setJobError(null);
    setNotice(null);
    setErrors([]);
    setStep(0);
  };

  const postImages = (form.media || []).filter((u) => !isVideoUrl(u)).map((url, i) => ({ url, label: `Image ${i + 1} du post` }));
  const linked = (links.byLink?.[state.linkUrl] || []).map((url) => ({ url, label: "Page liée" }));
  const suggested = (prefill.data?.images || []).filter((u) => !postImages.some((x) => x.url === u) && !linked.some((x) => x.url === u)).map((url) => ({ url, label: "Proposée par le catalogue" }));
  const seen = new Set([...postImages, ...linked, ...suggested, ...uploaded].map((x) => x.url));
  const catalog = links.images.filter((x) => !seen.has(x.url)).slice(0, 60);
  const full = state.images.length >= VIDEO_LIMITS.maxImages;
  const toggle = (url) => setState((s) => ({ ...s, images: toggleImage(s.images, url) }));
  const dur = durationInfo({ imageCount: state.images.length, durationPerImage: state.durationPerImage, texts: state.texts });
  const total = dur.total;
  const advice = durationAdvice(dur, networks);
  const linkLabel = links.groups.flatMap((g) => g.items).find((i) => i.url === state.linkUrl)?.label || state.linkUrl.replace(/^https?:\/\/[^/]+/, "") || "";
  const track = music.find((m) => m.url === state.musicUrl);
  const rendering = !!job && isActiveVideo(job);
  const done = job?.status === "done" && !!job.videoUrl;
  const failed = job?.status === "failed";

  // Rendu dans <body> : le panneau de l'éditeur (conteneur CSS) ne doit pas borner la fenêtre.
  return createPortal(
    <div className="soc-dialog-backdrop soc-vw-backdrop" onMouseDown={(e) => e.target === e.currentTarget && busy !== "upload" && onClose()}>
      <div className="soc-vw" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="soc-vw-head">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId}><Film size={16} aria-hidden="true" /> Créer une vidéo</h2>
            <p className="soc-sheet-sub">Diaporama de 10 à 45 s généré par le serveur à partir des photos : titre, images, prix, dates, logo et lien.</p>
          </div>
          <button type="button" className="ops-icon-btn" onClick={onClose} aria-label="Fermer" disabled={busy === "upload"}><X size={16} /></button>
        </header>

        <ol className="soc-vw-steps" aria-label="Étapes">
          {WIZARD_STEPS.map((s, i) => (
            <li key={s.key}>
              <button type="button" onClick={() => goto(i)} aria-current={i === step ? "step" : undefined} className={i < step ? "is-past" : ""} disabled={rendering}>
                <span aria-hidden="true">{i < step ? <CheckIcon size={12} strokeWidth={2.5} /> : i + 1}</span>
                {s.label}
              </button>
            </li>
          ))}
        </ol>

        <div className="soc-vw-body">
          {errors.length > 0 && (
            <div className="soc-inline-msg danger" role="alert">
              {errors.map((e) => <div key={e}>{e}</div>)}
            </div>
          )}

          {key === "source" && (
            <>
              <Field label="Source des textes" help="« Page liée » : le serveur propose le titre, le prix « À partir de » et les prochaines dates à partir du catalogue réel de la page choisie dans le post (fiche voyage, destination ou Omra). Rien n'est inventé : un champ sans donnée reste vide. Tout reste modifiable à l'étape Textes.">
                <div className="soc-vw-choices" role="radiogroup" aria-label="Source des textes">
                  <button type="button" role="radio" aria-checked={state.source === "link"} className="soc-vw-choice" onClick={() => set({ source: "link" })} disabled={!state.linkUrl}>
                    <b>Page liée du post</b>
                    <span>{state.linkUrl ? linkLabel : "Aucun lien : choisissez une page dans le post (« Lien vers le site »)."}</span>
                  </button>
                  <button type="button" role="radio" aria-checked={state.source === "free"} className="soc-vw-choice" onClick={() => set({ source: "free" })}>
                    <b>Textes libres</b>
                    <span>Vous écrivez le titre, le prix et les dates.</span>
                  </button>
                </div>
                {state.source === "link" && state.linkUrl && (
                  <div className="soc-row">
                    {prefill.status === "loading" && <span className="soc-hint">Lecture du catalogue…</span>}
                    {prefill.status === "done" && (
                      <span className="soc-inline-msg ok soc-grow">
                        Textes proposés depuis le catalogue{Object.keys(prefill.data.texts).length ? ` : ${Object.keys(prefill.data.texts).map((k) => VIDEO_TEXT_FIELDS.find((f) => f.key === k)?.label.toLowerCase()).filter(Boolean).join(", ")}` : " : aucune donnée trouvée pour cette page"}.
                      </span>
                    )}
                    {prefill.status === "unavailable" && <span className="soc-inline-msg warn soc-grow">Pré-remplissage disponible après la mise à jour de l'API : écrivez les textes à l'étape 3.</span>}
                    {prefill.status === "unknown" && <span className="soc-inline-msg warn soc-grow">{prefill.error}</span>}
                    {prefill.status === "error" && <span className="soc-inline-msg danger soc-grow">{prefill.error}</span>}
                    {!["loading", "unavailable", "unknown"].includes(prefill.status) && (
                      <button type="button" className="res-btn small" onClick={() => runPrefill()}><Sparkles size={14} /> {prefill.status === "done" ? "Reprendre les textes proposés" : "Proposer les textes"}</button>
                    )}
                  </div>
                )}
              </Field>

              <Field label="Modèle" help="Le modèle fixe l'ordre et la mise en forme des scènes : ouverture (titre), une scène par photo, prix, dates, puis la fin avec le logo Follow Me Travel et le lien du site.">
                <div className="soc-vw-choices four" role="radiogroup" aria-label="Modèle">
                  {VIDEO_TEMPLATES.map((t) => (
                    <button key={t.key} type="button" role="radio" aria-checked={state.template === t.key} className="soc-vw-choice" onClick={() => set({ template: t.key })}>
                      <b>{t.label}</b>
                      <span>{t.text}</span>
                    </button>
                  ))}
                </div>
              </Field>

              <Field label="Langue des textes" help="Les textes sont écrits dans la vidéo avec une police latine ou arabe (de droite à gauche). Avec la page liée, les textes sont proposés dans la langue choisie (titre et sous-titre arabes s'ils ont été traduits dans la fiche voyage) : vérifiez-les à l'étape Textes.">
                <div className="ops-seg" role="group" aria-label="Langue">
                  {VIDEO_LANGUAGES.map((l) => (
                    <button key={l.key} type="button" aria-pressed={state.language === l.key} onClick={() => changeLanguage(l.key)} disabled={prefill.status === "loading"}>{l.label}</button>
                  ))}
                </div>
              </Field>
            </>
          )}

          {key === "images" && (
            <>
              <Field
                label={`Images de la vidéo (${state.images.length}/${VIDEO_LIMITS.maxImages})`}
                help="De 2 à 10 photos, une scène chacune avec un léger zoom et un fondu. Changez l'ordre en glissant une vignette ou avec les flèches. Photos nettes, sans texte incrusté, au moins 1080 px de large : elles sont recadrées au format choisi (centre de l'image conservé)."
                hint={`Ordre de passage : de la 1re à la dernière. ${VIDEO_LIMITS.minImages} images au moins.`}
              >
                <ImageOrder images={state.images} perImage={state.perImage} onChange={(images) => set({ images })} />
              </Field>
              <div className="soc-row">
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => upload(e.target.files)} />
                <button type="button" className="res-btn small" onClick={() => fileRef.current?.click()} disabled={!!busy || full}>
                  <Upload size={14} /> {busy === "upload" ? "Envoi…" : "Envoyer des images"}
                </button>
                {full && <span className="soc-hint">10 images au plus : retirez-en une pour en ajouter.</span>}
              </div>
              <div className="soc-vw-groups">
                <ImageGroup title="Images du post" items={postImages} selected={state.images} onToggle={toggle} full={full} />
                <ImageGroup title="Page liée" items={linked.filter((x) => !postImages.some((p) => p.url === x.url))} selected={state.images} onToggle={toggle} full={full} />
                <ImageGroup title="Proposées pour la page liée" items={suggested} selected={state.images} onToggle={toggle} full={full} />
                <ImageGroup title="Envoyées" items={uploaded} selected={state.images} onToggle={toggle} full={full} />
                {links.loading ? <AdminThumbsSkeleton label="Chargement du catalogue…" count={12} /> : (
                  <ImageGroup title="Catalogue (voyages et destinations)" items={catalog} selected={state.images} onToggle={toggle} full={full} />
                )}
                {!links.loading && !catalog.length && !postImages.length && !linked.length && !uploaded.length && <p className="ops-muted">Aucune image dans le catalogue : envoyez vos photos.</p>}
              </div>
            </>
          )}

          {key === "texts" && (
            <>
              {state.source === "link" && prefill.status === "done" && <p className="soc-hint">Textes proposés depuis le catalogue réel ; vérifiez-les et adaptez-les.</p>}
              <div className="soc-vw-texts">
                {VIDEO_TEXT_FIELDS.map((f) => {
                  const c = textCounter(state.texts[f.key], f.max);
                  return (
                    <Field
                      key={f.key}
                      label={`${f.label}${f.required ? "" : " (facultatif)"}`}
                      htmlFor={`soc-vw-${f.key}`}
                      aside={<span className={`soc-counter ${c.tone}`}>{c.count} / {c.max}</span>}
                      help={
                        f.key === "price"
                          ? "Affiché sur une scène à part. Laissez vide pour ne pas afficher de prix. Avec la page liée, il vient du prix réel du catalogue."
                          : f.key === "dates"
                            ? "Prochains départs (scène à part). Laissez vide pour ne pas afficher de dates."
                            : f.key === "cta"
                              ? "Phrase de la scène finale, sous le logo et le lien du site."
                              : undefined
                      }
                    >
                      <input
                        id={`soc-vw-${f.key}`}
                        className="soc-input"
                        value={state.texts[f.key] || ""}
                        onChange={(e) => setText(f.key, e.target.value)}
                        dir={ar ? "rtl" : "auto"}
                        placeholder={f.placeholder[state.language] || f.placeholder.fr}
                        aria-invalid={c.tone === "error" || undefined}
                      />
                    </Field>
                  );
                })}
              </div>
              <Field label="Texte par image (facultatif)" help={`Une courte phrase sur la photo (${PER_IMAGE_MAX} caractères au plus), par exemple le nom du lieu. Laissez vide pour une photo sans texte. La 1re photo sert d'ouverture et affiche le titre.`}>
                <ul className="soc-vw-per">
                  {state.images.map((u, i) => {
                    const c = textCounter(state.perImage[u], PER_IMAGE_MAX);
                    const allowed = perImageAllowed(i);
                    return (
                      <li key={u}>
                        <img src={u} alt="" />
                        <input
                          className="soc-input"
                          disabled={!allowed}
                          value={allowed ? state.perImage[u] || "" : ""}
                          onChange={(e) => setState((s) => ({ ...s, perImage: { ...s.perImage, [u]: e.target.value } }))}
                          dir={ar ? "rtl" : "auto"}
                          aria-label={`Texte de l'image ${i + 1}`}
                          placeholder={allowed ? `Image ${i + 1}` : "Ouverture : cette photo porte le titre"}
                        />
                        {allowed && <span className={`soc-counter ${c.tone}`}>{c.count}/{PER_IMAGE_MAX}</span>}
                      </li>
                    );
                  })}
                </ul>
              </Field>
            </>
          )}

          {key === "settings" && (
            <div className="soc-vw-settings">
              <div className="soc-vw-settings-main">
                <Field
                  label="Format"
                  help={
                    <>
                      Formats conseillés : {Object.entries(NETWORK_VIDEO).map(([n, v], i) => (
                        <span key={n}>{i ? " · " : ""}<b>{networkOf(n).label}</b> : {v.note}</span>
                      ))}
                      <br />Un post n'a qu'une vidéo : pour Facebook et Instagram ensemble, le vertical convient aux deux (Reel). Pour un autre format, générez une seconde vidéo (« Recommencer »).
                    </>
                  }
                >
                  <div className="soc-vw-choices three" role="radiogroup" aria-label="Format">
                    {VIDEO_FORMAT_KEYS.map((k) => {
                      const f = VIDEO_FORMATS[k];
                      const fit = formatFit(k, networks);
                      return (
                        <button key={k} type="button" role="radio" aria-checked={state.format === k} className="soc-vw-choice soc-vw-format" onClick={() => set({ format: k })}>
                          <i className={`soc-vw-ratio r-${k}`} aria-hidden="true" />
                          <b>{f.label}</b>
                          <span>{f.size} · {f.use}</span>
                          {fit.best.length > 0 && <em className="ok">Conseillé : {labels(fit.best)}</em>}
                          {fit.bad.length > 0 && <em className="warn">À éviter : {labels(fit.bad)}</em>}
                        </button>
                      );
                    })}
                  </div>
                </Field>

                <Field
                  label={`Durée par image : ${String(state.durationPerImage).replace(".", ",")} s`}
                  htmlFor="soc-vw-dpi"
                  help="Durée d'affichage de chaque photo (2 à 5 s). Les scènes de prix (3 s), de dates (3,5 s) et de fin (3,5 s) s'ajoutent, fondus de 0,5 s déduits. Reels et TikTok : 15 à 30 s conseillées. La vidéo fait de 10 à 45 s : au-delà, le serveur raccourcit l'affichage des photos."
                  aside={<span className={`soc-counter ${advice.length ? "warn" : "ok"}`}>≈ {formatSeconds(total)}</span>}
                >
                  <input
                    id="soc-vw-dpi"
                    type="range"
                    className="soc-vw-range"
                    min={VIDEO_LIMITS.minPerImage}
                    max={VIDEO_LIMITS.maxPerImage}
                    step={0.5}
                    value={state.durationPerImage}
                    onChange={(e) => set({ durationPerImage: Number(e.target.value) })}
                  />
                  <p className="soc-hint">
                    {state.images.length} photo{state.images.length > 1 ? "s" : ""} × {String(state.durationPerImage).replace(".", ",")} s{state.texts.dates ? " + dates" : ""}{state.texts.price ? " + prix" : ""} + fin : environ {formatSeconds(total)}{dur.adjust ? ` (${formatSeconds(dur.raw)} avant ajustement)` : ""}. Durée exacte après le rendu.
                  </p>
                  {advice.map((a) => <p key={a} className="soc-inline-msg warn">{a}</p>)}
                </Field>

                <Field
                  label="Musique"
                  htmlFor="soc-vw-music"
                  help="Pistes déposées par l'équipe dans l'onglet Plan → Musiques. N'utilisez que des musiques dont l'agence a les droits (achat de licence, musique libre de droits avec crédit) : les réseaux coupent le son ou bloquent les vidéos qui utilisent une musique protégée."
                >
                  <select id="soc-vw-music" className="soc-input" value={state.musicUrl} onChange={(e) => set({ musicUrl: e.target.value })}>
                    <option value="">Aucune musique</option>
                    {music.map((m) => <option key={m.url} value={m.url}>{m.title}{m.credit ? ` — ${m.credit}` : ""}</option>)}
                  </select>
                  {track && <audio className="soc-vw-audio" src={track.url} controls preload="none" aria-label={`Écouter ${track.title}`} />}
                  {!music.length && <p className="soc-hint">Bibliothèque vide : un administrateur peut ajouter des pistes dans l'onglet Plan → Musiques.</p>}
                </Field>
              </div>
              <div className="soc-vw-settings-side">
                <span className="soc-field-label">Cadrage <Help label="Aide : zones de sécurité">En vertical, les réseaux affichent leurs boutons et la légende par-dessus la vidéo : aucun texte n'est placé dans les ~15 % du haut ni dans les ~20 % du bas. Les photos sont recadrées au centre.</Help></span>
                <SafeFrame format={state.format} image={state.images[0]} title={state.texts.title} subtitle={state.texts.subtitle} language={state.language} />
              </div>
            </div>
          )}

          {key === "render" && (
            <div className="soc-vw-render">
              {!job && (
                <>
                  <dl className="soc-vw-summary">
                    <div><dt>Modèle</dt><dd>{VIDEO_TEMPLATES.find((t) => t.key === state.template)?.label} · {VIDEO_LANGUAGES.find((l) => l.key === state.language)?.label}</dd></div>
                    <div><dt>Format</dt><dd>{VIDEO_FORMATS[state.format].label} ({VIDEO_FORMATS[state.format].size})</dd></div>
                    <div><dt>Images</dt><dd>{state.images.length} · {String(state.durationPerImage).replace(".", ",")} s chacune</dd></div>
                    <div><dt>Durée</dt><dd>≈ {formatSeconds(total)}</dd></div>
                    <div><dt>Titre</dt><dd dir="auto">{state.texts.title || "—"}</dd></div>
                    <div><dt>Musique</dt><dd>{track ? track.title : "Aucune"}</dd></div>
                  </dl>
                  <p className="soc-hint">Le rendu prend en général moins d'une minute ; une seule vidéo est rendue à la fois, la vôtre peut attendre son tour. Vous pouvez fermer cette fenêtre : la vidéo apparaîtra dans la liste « Vidéos » de l'onglet Posts.</p>
                </>
              )}
              {jobError && <p className="soc-inline-msg danger" role="alert">{jobError}</p>}
              {notice && <p className="soc-inline-msg ok" role="status">{notice}</p>}
              {rendering && (
                <div className="soc-vw-progress" role="status" aria-live="polite">
                  <div className="soc-row">
                    <Badge cls={VIDEO_STATUS[job.status].cls}>{VIDEO_STATUS[job.status].label}</Badge>
                    <span className="soc-hint">{job.status === "queued" ? "En file d'attente : un autre rendu est en cours." : `${job.progress} %`}</span>
                  </div>
                  <span className="soc-vw-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress} aria-label="Progression du rendu">
                    <b style={{ width: `${Math.max(job.progress, job.status === "queued" ? 2 : 6)}%` }} />
                  </span>
                </div>
              )}
              {failed && <p className="soc-inline-msg danger" role="alert"><b>Le rendu a échoué.</b> {job.error || "Réessayez ; si l'erreur persiste, changez d'images."}</p>}
              {done && (
                <div className="soc-vw-result">
                  <video className={`soc-vw-player f-${job.format || state.format}`} src={job.videoUrl} poster={job.thumbnailUrl || undefined} controls playsInline preload="metadata" />
                  <p className="soc-hint">
                    {VIDEO_FORMATS[job.format]?.label || ""}{job.duration ? ` · ${formatSeconds(job.duration)}` : ""}{job.size ? ` · ${formatBytes(job.size)}` : ""}. « Utiliser dans le post » remplace les images du post par cette vidéo
                    (Instagram : publiée en Reel ; Facebook : vidéo de la Page ; autres réseaux : à télécharger pour la publication manuelle).
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="soc-vw-foot">
          {key === "render" && done ? (
            <>
              <button type="button" className="res-btn" onClick={restart}><RotateCcw size={14} /> Recommencer</button>
              <span className="soc-spacer" />
              <button type="button" className="res-btn" onClick={download} disabled={!!busy}><Download size={14} /> {busy === "download" ? "…" : "Télécharger"}</button>
              <button type="button" className="res-btn primary" onClick={() => onUse(job)}><CheckIcon size={14} /> Utiliser dans le post</button>
            </>
          ) : (
            <>
              <button type="button" className="res-btn" onClick={() => (step ? goto(step - 1) : onClose())} disabled={rendering || busy === "upload"}>
                {step ? "Précédent" : "Annuler"}
              </button>
              <span className="soc-vw-count">Étape {step + 1} sur {WIZARD_STEPS.length}</span>
              <span className="soc-spacer" />
              {key !== "render" ? (
                <button type="button" className="res-btn primary" onClick={() => goto(step + 1)} disabled={busy === "upload"}>Suivant</button>
              ) : failed || (jobError && !job) ? (
                <button type="button" className="res-btn primary" onClick={() => { setJob(null); generate(); }} disabled={!!busy}><RotateCcw size={14} /> Réessayer</button>
              ) : (
                <button type="button" className="res-btn primary" onClick={generate} disabled={!!busy || rendering}>
                  <Film size={14} /> {busy === "generate" ? "Envoi…" : rendering ? "Rendu en cours…" : "Générer la vidéo"}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body
  );
}
