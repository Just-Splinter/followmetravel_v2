import { useRef, useState } from "react";
import { Music, Plus, Trash2 } from "lucide-react";
import { Card, Check, Empty } from "../../components/ops/OpsUI";
import StorageService from "../../services/storage";
import { saveSocialSettings, socialError } from "../../services/social";
import { normalizeSettings } from "../../services/socialFormat";
import { AUDIO_TYPES, musicEntryErrors } from "../../services/socialVideo";
import { Field, Help } from "./SocialShared";

const RIGHTS =
  "N'ajoutez que des musiques dont l'agence a les droits d'utilisation : licence achetée (bibliothèque musicale payante) ou musique libre de droits autorisant l'usage commercial, avec le crédit demandé par l'auteur. Une musique protégée (titre du commerce, extrait de film) fait couper le son ou bloquer la vidéo par Instagram, Facebook, TikTok et YouTube, et engage la responsabilité de l'agence.";

/**
 * Onglet Plan → « Musiques » : pistes audio proposées dans l'assistant vidéo
 * (réglages du module, liste [{ url, title, credit }]). Ajout et suppression
 * par l'administrateur ; écoute pour toute l'équipe.
 */
export default function SocialMusic({ data, isAdmin }) {
  const settings = data.settings;
  const [list, setList] = useState(() => settings?.music || []);
  const [entry, setEntry] = useState({ file: null, title: "", credit: "", rights: false });
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const fileRef = useRef(null);
  const supported = !!settings?.musicSupported;
  const ro = !isAdmin || !supported || !!busy;

  const save = async (next, okText) => {
    const res = normalizeSettings(await saveSocialSettings({ music: next }));
    if (!res.musicSupported) {
      setMsg({ tone: "warn", text: "Disponible après la mise à jour de l'API : la bibliothèque n'est pas encore enregistrée par le serveur." });
      return false;
    }
    setList(res.music);
    setMsg({ tone: "ok", text: okText });
    data.reload();
    return true;
  };

  const add = async () => {
    const errs = musicEntryErrors(entry, list);
    setErrors(errs);
    if (errs.length) return;
    setBusy("add");
    setMsg(null);
    try {
      const res = await StorageService.upload(entry.file);
      const url = res?.url || StorageService.getView(res.$id);
      const ok = await save([...list, { url, title: entry.title.trim(), credit: entry.credit.trim() }], `« ${entry.title.trim()} » ajoutée à la bibliothèque.`);
      if (ok) {
        setEntry({ file: null, title: "", credit: "", rights: false });
        if (fileRef.current) fileRef.current.value = "";
      }
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Ajout impossible : vérifiez le format (MP3, M4A, AAC, WAV) et la taille (15 Mo au plus).") });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (m) => {
    if (!window.confirm(`Retirer « ${m.title} » de la bibliothèque ?\n\nLes vidéos déjà générées gardent leur musique.`)) return;
    setBusy(m.url);
    setMsg(null);
    try {
      await save(list.filter((x) => x.url !== m.url), `« ${m.title} » retirée de la bibliothèque.`);
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Suppression impossible.") });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card label="Musiques">
      <div id="musiques" className="soc-anchor">
        <div className="soc-section-head">
          <h2 className="soc-h2">Musiques</h2>
          <Help label="Aide : musiques">
            Pistes proposées dans l'assistant « Créer une vidéo » (réglage Musique). La musique est mixée avec un fondu d'entrée et de sortie et coupée à la
            durée de la vidéo. Par défaut, une vidéo n'a pas de musique. Formats : MP3, M4A, AAC ou WAV, 15 Mo au plus. {RIGHTS}
          </Help>
        </div>
        <p className="soc-inline-msg info soc-music-rights"><b>Droits d'utilisation.</b> {RIGHTS}</p>

        {!settings ? (
          <p className="soc-hint">Les réglages du module ne sont pas lisibles : la bibliothèque s'affichera une fois l'accès rétabli.</p>
        ) : !supported ? (
          <p className="soc-inline-msg warn">Disponible après la mise à jour de l'API : la bibliothèque de musiques sera gérée ici.</p>
        ) : (
          <>
            {msg && <p className={`soc-inline-msg ${msg.tone}`} role="status">{msg.text}</p>}
            {list.length ? (
              <ul className="soc-music">
                {list.map((m) => (
                  <li key={m.url}>
                    <span className="soc-music-text">
                      <b>{m.title}</b>
                      <span>{m.credit || "Sans crédit"}</span>
                    </span>
                    <audio src={m.url} controls preload="none" aria-label={`Écouter ${m.title}`} />
                    {isAdmin && (
                      <button type="button" className="ops-icon-btn" onClick={() => remove(m)} disabled={ro} aria-label={`Retirer ${m.title}`}><Trash2 size={14} /></button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <Empty icon={Music} title="Aucune musique">Les vidéos sont générées sans musique tant que la bibliothèque est vide.</Empty>
            )}

            {isAdmin ? (
              <div className="soc-music-add">
                <span className="soc-h3">Ajouter une piste</span>
                {errors.length > 0 && (
                  <div className="soc-inline-msg danger" role="alert">{errors.map((e) => <div key={e}>{e}</div>)}</div>
                )}
                <div className="soc-music-form">
                  <Field label="Fichier audio" htmlFor="soc-music-file" hint="MP3, M4A, AAC ou WAV, 15 Mo au plus.">
                    <input
                      id="soc-music-file"
                      ref={fileRef}
                      type="file"
                      className="soc-input"
                      accept={[...AUDIO_TYPES, ".mp3", ".m4a", ".aac", ".wav"].join(",")}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        setEntry((x) => ({ ...x, file, title: x.title || (file ? file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 80) : "") }));
                      }}
                      disabled={ro}
                    />
                  </Field>
                  <Field label="Titre" htmlFor="soc-music-title">
                    <input id="soc-music-title" className="soc-input" value={entry.title} onChange={(e) => setEntry((x) => ({ ...x, title: e.target.value }))} maxLength={80} disabled={ro} placeholder="Ex. : Été à Marrakech" />
                  </Field>
                  <Field label="Crédit (facultatif)" htmlFor="soc-music-credit" help="Auteur et licence, tels que demandés par la source (ex. « Musique : Nom de l'artiste, licence achetée sur … »). Gardez la preuve de la licence.">
                    <input id="soc-music-credit" className="soc-input" value={entry.credit} onChange={(e) => setEntry((x) => ({ ...x, credit: e.target.value }))} maxLength={160} disabled={ro} />
                  </Field>
                </div>
                <Check checked={entry.rights} onChange={(v) => setEntry((x) => ({ ...x, rights: v }))}>
                  <span>L'agence a les droits d'utilisation de cette musique dans des vidéos publicitaires.</span>
                </Check>
                <div className="soc-row">
                  <button type="button" className="res-btn primary" onClick={add} disabled={ro}><Plus size={14} /> {busy === "add" ? "Envoi…" : "Ajouter la piste"}</button>
                </div>
              </div>
            ) : (
              <p className="soc-hint">La bibliothèque est gérée par l'administrateur.</p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
