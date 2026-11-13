// Éditeur de post → section TikTok (publication automatique, en direct ou via
// Postiz), conforme aux « Content Sharing Guidelines » de TikTok : compte
// publiant affiché, confidentialité choisie sans valeur par défaut,
// interactions décochées par défaut (grisées si le compte les interdit),
// divulgation du contenu commercial et ses mentions, durée maximale, puis
// déclaration et accord explicite juste avant les boutons.
import { useState } from "react";
import { Copy, Film, RefreshCw } from "lucide-react";
import { Badge } from "../../components/ops/OpsUI";
import {
  TIKTOK_LINKS,
  TIKTOK_MODES,
  TIKTOK_TEXTS,
  asksPostInfo,
  brandedBlockedReason,
  declarationKind,
  disclosureLabel,
  interactionChoices,
  privacyChoices,
  privateOnly,
  sanitizeTiktok,
  tiktokAccount,
} from "../../services/socialTiktok";
import { POST_STATUS } from "../../services/socialFormat";
import { formatSeconds } from "../../services/socialVideo";
import { copyText } from "../../services/social";
import { AccountChip, Field, Help } from "./SocialShared";

/** Case à cocher (styles « ops-check ») qui peut être grisée. */
function Tick({ checked, onChange, disabled, title, children }) {
  return (
    <label className={`ops-check ${disabled ? "is-disabled" : ""}`} title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      {children}
    </label>
  );
}

/**
 * Section « Publication TikTok ».
 * @param {object} p
 * @param {object} p.opts  choix TikTok du formulaire
 * @param {(o: object) => void} p.onChange
 * @param {{ provider, mode, account, issue }} p.route  chemin de publication de TikTok
 * @param {"inbox"|"direct"} p.mode  mode TikTok (réglage)
 * @param {boolean} p.audited
 * @param {{ status, info, error }} p.creator  lecture de creator_info (en direct)
 * @param {() => void} p.onReloadCreator
 * @param {boolean} p.ro
 * @param {string|undefined} p.videoUrl
 * @param {number|null} p.durationSec
 * @param {boolean} p.canCreateVideo
 * @param {() => void} p.onCreateVideo
 * @param {object|null} p.target  cible TikTok enregistrée (statut, erreur)
 * @param {string[]} p.warnings
 * @param {string} p.caption  légende TikTok finale (lien compris), à copier en mode brouillon
 */
export default function SocialTiktokPanel({ opts, onChange, route, mode, audited, creator, onReloadCreator, ro, videoUrl, durationSec, canCreateVideo, onCreateVideo, target, warnings = [], caption = "" }) {
  const [copied, setCopied] = useState(null);
  const copyCaption = async () => {
    const ok = await copyText(caption);
    setCopied(ok ? "ok" : "ko");
    setTimeout(() => setCopied(null), 2000);
  };
  const info = creator?.info || null;
  const ctx = { provider: route.provider, audited };
  const set = (patch) => onChange(sanitizeTiktok({ ...opts, ...patch }, info));
  const account = tiktokAccount(route, creator);
  const choices = privacyChoices({ creator: info, provider: route.provider, audited, brandedContent: opts.disclose && opts.brandedContent });
  const brandedReason = brandedBlockedReason(opts, ctx);
  const label = disclosureLabel(opts);
  const max = route.provider === "direct" ? info?.maxDurationSec : null;
  const tooLong = !!(max && durationSec && durationSec > max);
  const askInfo = asksPostInfo(mode);

  return (
    <section className="soc-section soc-tt" aria-labelledby="soc-tt-title">
      <div className="soc-section-head">
        <h3 id="soc-tt-title">Publication TikTok</h3>
        <Badge cls="info">{route.provider === "postiz" ? "Via Postiz" : "En direct"}</Badge>
        <Badge cls="muted">{TIKTOK_MODES[mode].label}</Badge>
        <Help label="Aide : publication TikTok">
          {TIKTOK_MODES[mode].text} Le mode se règle dans Connexions → TikTok. Les choix ci-dessous suivent les règles de TikTok : rien n'est
          pré-sélectionné, vous décidez de la visibilité et des interactions. {TIKTOK_TEXTS.branding}
        </Help>
      </div>

      <Field label="Compte publiant" help="La vidéo est envoyée sur ce compte TikTok. Vérifiez-le avant d'envoyer : c'est le compte autorisé dans Connexions.">
        <div className="soc-row">
          {account ? <AccountChip name={account.name} username={account.username} avatar={account.avatar} sub={route.provider === "postiz" ? "compte Postiz" : ""} /> : <span className="ops-muted">{creator?.status === "loading" ? "Lecture du compte TikTok…" : "Compte inconnu"}</span>}
          {route.provider === "direct" && (
            <button type="button" className="ops-link" onClick={onReloadCreator} disabled={creator?.status === "loading"}><RefreshCw size={12} aria-hidden="true" /> Actualiser</button>
          )}
        </div>
        {creator?.error && <p className="soc-inline-msg danger">{creator.error}</p>}
        {info && !info.canPost && <p className="soc-inline-msg danger">TikTok n'accepte pas de nouvelle publication de ce compte pour le moment : réessayez plus tard.{info.reason ? ` (${info.reason})` : ""}</p>}
        {route.issue && <p className="soc-inline-msg warn">{route.issue}</p>}
      </Field>

      <Field label="Vidéo" hint={videoUrl && durationSec ? `Durée : ${formatSeconds(durationSec)}${max ? ` · ${formatSeconds(max)} au plus pour ce compte` : ""}.` : undefined}>
        {!videoUrl ? (
          <div className="soc-row">
            <p className="soc-inline-msg warn">TikTok publie une vidéo : créez-en une ici à partir des photos du post ou du catalogue.</p>
            {canCreateVideo && <button type="button" className="res-btn small" onClick={onCreateVideo} disabled={ro}><Film size={14} /> Créer une vidéo</button>}
          </div>
        ) : tooLong ? (
          <p className="soc-inline-msg danger">Vidéo trop longue pour ce compte TikTok ({formatSeconds(durationSec)}, {formatSeconds(max)} au plus).</p>
        ) : null}
      </Field>

      {warnings.map((w) => <p key={w} className="soc-inline-msg warn">{w}</p>)}
      {videoUrl && <p className="soc-hint">{TIKTOK_TEXTS.branding}</p>}

      {!askInfo && (
        <>
          <p className="soc-inline-msg info">{TIKTOK_TEXTS.inbox}</p>
          <div className="soc-row">
            <p className="soc-inline-msg warn soc-tt-copy-note">{TIKTOK_TEXTS.inboxCaption}</p>
            <button type="button" className="res-btn small" onClick={copyCaption} disabled={!caption}>
              <Copy size={14} /> {copied === "ok" ? "Légende copiée" : copied === "ko" ? "Copie impossible" : "Copiez la légende pour l'app TikTok"}
            </button>
          </div>
        </>
      )}

      {askInfo && (
        <>
          <Field
            label="Qui peut voir cette vidéo"
            htmlFor="soc-tt-privacy"
            help="Choix obligatoire, sans valeur par défaut (règle de TikTok). Les options proposées sont celles que TikTok autorise pour ce compte."
          >
            <select id="soc-tt-privacy" className="soc-input" value={opts.privacyLevel} onChange={(e) => set({ privacyLevel: e.target.value })} disabled={ro || !choices.length} required>
              <option value="" disabled>Choisir la visibilité…</option>
              {choices.map((c) => (
                <option key={c.value} value={c.value} disabled={c.disabled} title={c.reason || undefined}>{c.label}{c.disabled ? " — indisponible pour un contenu de marque" : ""}</option>
              ))}
            </select>
            {!choices.length && <p className="soc-hint">{creator?.status === "loading" ? "Lecture des options du compte…" : "Options de visibilité indisponibles : actualisez le compte."}</p>}
            {choices.some((c) => c.disabled) && <p className="soc-hint">{TIKTOK_TEXTS.brandedNotPrivate}</p>}
            {privateOnly(ctx) && <p className="soc-hint">Application TikTok non auditée : seule « Moi uniquement » est possible.</p>}
          </Field>

          <Field label="Interactions" help="Décochées par défaut (règle de TikTok) : cochez celles que vous autorisez. Une option grisée est désactivée dans les réglages du compte TikTok.">
            <div className="soc-tt-checks">
              {interactionChoices(info).map((c) => (
                <Tick key={c.key} checked={!c.disabled && !!opts[c.key]} onChange={(v) => set({ [c.key]: v })} disabled={ro || c.disabled} title={c.disabled ? "Désactivé dans les réglages du compte TikTok" : undefined}>
                  <span>{c.label}{c.disabled ? " (désactivé par le compte)" : ""}</span>
                </Tick>
              ))}
            </div>
          </Field>

          <Field
            label="Divulgation du contenu commercial"
            help="Activez si la vidéo fait la promotion d'une marque, d'un produit ou d'un service, en échange d'une contrepartie ou non. TikTok affiche alors une étiquette sur la vidéo."
          >
            <Tick checked={opts.disclose} onChange={(v) => set({ disclose: v })} disabled={ro}>
              <span>Cette vidéo fait la promotion d'une marque, d'un produit ou d'un service</span>
            </Tick>
            {opts.disclose && (
              <div className="soc-tt-disclose">
                <Tick checked={opts.yourBrand} onChange={(v) => set({ yourBrand: v })} disabled={ro}>
                  <span><b>Votre marque</b> — vous faites la promotion de vous-même ou de votre propre activité (l'agence, ses voyages).</span>
                </Tick>
                <Tick checked={opts.brandedContent} onChange={(v) => set({ brandedContent: v })} disabled={ro || (!!brandedReason && !opts.brandedContent)} title={brandedReason || undefined}>
                  <span><b>Contenu de marque</b> — vous faites la promotion d'une autre marque ou d'un tiers (partenariat, contrepartie).</span>
                </Tick>
                {brandedReason && !opts.brandedContent && <p className="soc-hint">{brandedReason}</p>}
                {label ? <p className="soc-inline-msg info">{label}</p> : <p className="soc-inline-msg warn">{TIKTOK_TEXTS.needDisclosure}</p>}
              </div>
            )}
          </Field>
          <Field label="Contenu généré par IA" help="À cocher si la vidéo contient des images, voix ou scènes réalistes générées par intelligence artificielle : TikTok l'étiquette comme telle. Les diaporamas créés ici à partir des photos du catalogue n'en ont pas besoin.">
            <Tick checked={!!opts.isAigc} onChange={(v) => set({ isAigc: v })} disabled={ro}>
              <span>Cette vidéo contient du contenu généré par IA</span>
            </Tick>
          </Field>
          <p className="soc-hint">{TIKTOK_TEXTS.processing}</p>
        </>
      )}

      {target && target.status !== "draft" && target.status !== "pending" && (
        <p className={`soc-inline-msg ${target.status === "failed" ? "danger" : "info"}`}>
          TikTok : {target.notice || (target.status === "sent_to_inbox" ? "brouillon envoyé dans l'app TikTok — à publier depuis l'app." : POST_STATUS[target.status]?.label || target.status)}
          {target.status === "published" && target.provider !== "manual" && mode === "direct" ? ` ${TIKTOK_TEXTS.processing}` : ""}
          {target.lastError ? ` — ${target.lastError}` : ""}
        </p>
      )}
    </section>
  );
}

/**
 * Déclaration et accord TikTok, juste avant les boutons d'envoi : textes
 * exigés par TikTok (Music Usage Confirmation, Branded Content Policy).
 */
export function TiktokConsent({ opts, onChange, mode, account, ro }) {
  const kind = declarationKind(opts);
  const who = account?.name || account?.username || "de l'agence";
  return (
    <div className="soc-tt-consent" role="group" aria-label="Accord TikTok">
      {asksPostInfo(mode) && (
        <p className="soc-tt-decl">
          {kind === "branded" ? (
            <>
              En publiant, vous acceptez la <a href={TIKTOK_LINKS.branded} target="_blank" rel="noreferrer">Politique relative au contenu de marque</a> et la{" "}
              <a href={TIKTOK_LINKS.music} target="_blank" rel="noreferrer">Confirmation d'utilisation de la musique</a> de TikTok.
            </>
          ) : (
            <>
              En publiant, vous acceptez la <a href={TIKTOK_LINKS.music} target="_blank" rel="noreferrer">Confirmation d'utilisation de la musique</a> de TikTok.
            </>
          )}
        </p>
      )}
      <Tick checked={!!opts.consent} onChange={(v) => onChange({ ...opts, consent: v })} disabled={ro}>
        <span>
          {asksPostInfo(mode)
            ? `J'accepte que cette vidéo et sa légende soient publiées sur le compte TikTok « ${who} » une fois le post validé, avec les choix ci-dessus.`
            : `J'accepte que cette vidéo soit envoyée dans l'app TikTok du compte « ${who} » une fois le post validé.`}
        </span>
      </Tick>
    </div>
  );
}
