// Connexions → TikTok : identifiants de l'application TikTok de l'agence,
// URI de redirection, connexion du compte (OAuth), mode de publication et
// guide pas à pas du portail développeur TikTok.
import { useState } from "react";
import { ExternalLink, Link2, RefreshCw, Unplug } from "lucide-react";
import { Badge, Card, Check } from "../../components/ops/OpsUI";
import { copyText, disconnectSocialAccount, getTiktokConnectUrl, saveSocialSettings, socialError } from "../../services/social";
import { ACCOUNT_STATUS, formatCasa } from "../../services/socialFormat";
import { TIKTOK_MODES, TIKTOK_MODE_KEYS, TIKTOK_OPTIONAL_SCOPES, TIKTOK_SCOPES, clientKeyError, clientSecretError, tiktokRedirectFallback } from "../../services/socialTiktok";
import { API_URL } from "../../services/api";
import { CopyValue, Field, Help, NetworkDot } from "./SocialShared";

const SITE_HOST = "followmetravel.ma";
const SITE = `https://www.${SITE_HOST}`;
const tiktokFallbackRedirect = () => tiktokRedirectFallback(API_URL);

const EXPIRY_HELP =
  "TikTok donne un accès de 24 heures, renouvelé automatiquement par le serveur grâce à une autorisation valable environ un an. « Expire bientôt » : il reste moins de 10 jours d'autorisation. Cliquez sur « Reconnecter » et validez à nouveau dans TikTok : rien n'est perdu, les posts programmés restent en place.";

const fmtDate = (iso) => formatCasa(iso, { day: "numeric", month: "long", year: "numeric" });

export function TiktokCard({ data, isAdmin, unavailable, setMsg }) {
  const settings = data.settings;
  const supported = !!settings?.tiktokSupported;
  const canEdit = isAdmin && !unavailable && !!settings && supported;
  const accounts = (data.accounts || []).filter((a) => a.network === "tiktok");
  const connected = accounts.find((a) => a.status === "connected");
  const redirectUri = settings?.tiktokRedirectUri || tiktokFallbackRedirect();

  const [key, setKey] = useState(settings?.tiktokClientKey || "");
  const [secret, setSecret] = useState("");
  const [mode, setMode] = useState(settings?.tiktokMode || "inbox");
  const [audited, setAudited] = useState(!!settings?.tiktokAudited);
  const [videoList, setVideoList] = useState(!!settings?.tiktokVideoList);
  const [busy, setBusy] = useState(null);

  const keyErr = clientKeyError(key);
  const secretErr = clientSecretError(secret);
  const credsDirty = !!settings && (key.trim() !== settings.tiktokClientKey || !!secret.trim());
  const modeDirty = !!settings && (mode !== settings.tiktokMode || audited !== settings.tiktokAudited || videoList !== settings.tiktokVideoList);

  const run = async (name, fn, ok) => {
    setBusy(name);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg({ tone: "ok", text: ok });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Action impossible.") });
    } finally {
      setBusy(null);
    }
  };
  const saveCreds = () =>
    run("save", async () => {
      const body = { tiktokClientKey: key.trim() };
      if (secret.trim()) body.tiktokClientSecret = secret.trim();
      await saveSocialSettings(body);
      setSecret("");
    }, "Identifiants TikTok enregistrés. Vous pouvez maintenant connecter le compte TikTok.");
  const removeSecret = () => {
    if (!window.confirm("Supprimer le Client secret TikTok enregistré ?\n\nLa publication automatique sur TikTok s'arrête jusqu'à la saisie d'un nouveau secret ; le mode manuel continue de marcher.")) return;
    run("secret", () => saveSocialSettings({ tiktokClientSecret: "" }), "Client secret TikTok supprimé.");
  };
  const saveMode = () =>
    run(
      "mode",
      () => saveSocialSettings({ tiktokMode: mode, tiktokAudited: audited, tiktokVideoList: videoList }),
      `Réglages TikTok enregistrés : ${TIKTOK_MODES[mode].label}.${videoList !== !!settings?.tiktokVideoList ? " Reconnectez TikTok pour appliquer l'autorisation « video.list »." : ""}`
    );
  const connect = async () => {
    setBusy("connect");
    setMsg(null);
    try {
      const res = await getTiktokConnectUrl();
      const url = typeof res === "string" ? res : res?.url || res?.authorizeUrl;
      if (!url) throw new Error("Adresse d'autorisation absente de la réponse de l'API.");
      window.location.assign(url);
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Connexion TikTok impossible.") });
      setBusy(null);
    }
  };
  const disconnect = (a) => {
    if (!window.confirm(`Déconnecter « ${a.name || "TikTok"} » ?\n\nLes vidéos programmées sur TikTok passeront en échec ; le mode manuel reste disponible.`)) return;
    run(`dc:${a.id}`, () => disconnectSocialAccount(a.id), "Compte TikTok déconnecté.");
  };
  const copyUri = async () => {
    const ok = await copyText(redirectUri);
    setMsg({ tone: ok ? "ok" : "danger", text: ok ? "URI de redirection copiée : collez-la dans Login Kit → Redirect URI (Web)." : "Copie impossible : sélectionnez l'adresse à la main." });
  };

  return (
    <Card label="TikTok">
      <div className="soc-section-head">
        <h2 className="soc-h2">TikTok</h2>
        <Badge cls={connected ? "ok" : "muted"}>{connected ? "Connecté" : "Non connecté"}</Badge>
      </div>
      <p className="soc-p">
        Envoi automatique des vidéos créées ici sur le compte TikTok de l'agence, via l'application TikTok de l'agence (Login Kit + Content Posting
        API) : en brouillon dans l'app TikTok, ou en publication directe. TikTok n'accepte ici que des vidéos (pas de carrousel photo).
      </p>
      {!supported && !unavailable && (
        <p className="soc-inline-msg warn">Disponible après la mise à jour de l'API : le guide ci-dessous est déjà utilisable pour créer l'application TikTok.</p>
      )}
      {settings?.tiktokClientSecretUnreadable && (
        <p className="soc-inline-msg warn">Le Client secret enregistré est illisible (clé de chiffrement du serveur changée) : ressaisissez-le, puis reconnectez TikTok.</p>
      )}

      <div id="tiktok-app" className="soc-meta-form soc-anchor">
        <Field label="Client key" htmlFor="soc-tt-key" help="Identifiant de l'application TikTok : portail développeur TikTok → Manage apps → votre app → App details → Credentials → « Client key ».">
          <input id="soc-tt-key" className="soc-input" value={key} onChange={(e) => setKey(e.target.value)} disabled={!canEdit || !!busy} placeholder="Ex. : awx1y2z3a4b5c6d7" autoComplete="off" spellCheck={false} />
          {keyErr && <p className="soc-inline-msg danger">{keyErr}</p>}
        </Field>
        <Field
          label="Client secret"
          htmlFor="soc-tt-secret"
          help="Clé secrète de l'application : même section Credentials → « Client secret ». Elle est chiffrée sur le serveur et n'est plus jamais réaffichée. Ne la communiquez à personne."
          aside={settings?.tiktokClientSecretSet ? <Badge cls="ok">Enregistré ··· {settings.tiktokClientSecretLast4}</Badge> : <Badge cls="muted">Non enregistré</Badge>}
        >
          <input
            id="soc-tt-secret"
            className="soc-input"
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            disabled={!canEdit || !!busy}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            placeholder={settings?.tiktokClientSecretSet ? "Laisser vide pour garder la clé actuelle" : "Coller le Client secret ici"}
          />
          {secretErr && <p className="soc-inline-msg danger">{secretErr}</p>}
        </Field>
        <div className="soc-row">
          <button type="button" className="res-btn primary" onClick={saveCreds} disabled={!canEdit || !!busy || !credsDirty || !!keyErr || !!secretErr || !key.trim()}>
            {busy === "save" ? "Enregistrement…" : "Enregistrer"}
          </button>
          {canEdit && settings?.tiktokClientSecretSet && (
            <button type="button" className="ops-link soc-danger-link" onClick={removeSecret} disabled={!!busy}>{busy === "secret" ? "Suppression…" : "Supprimer le Client secret"}</button>
          )}
        </div>
      </div>

      <div id="tiktok-redirect" className="soc-anchor soc-block">
        <Field label="URI de redirection" help="Adresse où TikTok renvoie après votre autorisation. À coller telle quelle dans le portail TikTok : Products → Login Kit → Redirect URI (Web). En https, sans paramètre.">
          <div className="soc-urlbox">
            <code>{redirectUri}</code>
            <button type="button" className="res-btn small" onClick={copyUri}>Copier</button>
          </div>
        </Field>
        <Field label="Domaine à vérifier" help="TikTok exige que le site, les conditions d'utilisation et la politique de confidentialité soient sur un domaine vérifié : URL properties → Verify properties → Domain.">
          <CopyValue value={SITE_HOST} label="le domaine du site" />
        </Field>
      </div>

      <div id="tiktok-connect" className="soc-anchor soc-block">
        <div className="soc-row">
          <button type="button" className="res-btn primary" onClick={connect} disabled={!canEdit || !settings?.tiktokClientKey || !settings?.tiktokClientSecretSet || settings?.tiktokClientSecretUnreadable || !!busy}>
            <Link2 size={15} /> {busy === "connect" ? "Ouverture de TikTok…" : accounts.length ? "Reconnecter TikTok" : "Connecter TikTok"}
          </button>
          <Help label="Aide : connexion TikTok">
            Ouvre TikTok pour autoriser l'application. Connectez-vous avec le compte TikTok de l'agence et laissez toutes les autorisations activées
            ({TIKTOK_SCOPES.join(", ")}). Disponible une fois la Client key et le Client secret enregistrés. Tant que l'application n'est pas
            approuvée, seuls les comptes ajoutés au sandbox (Target users) peuvent se connecter.
          </Help>
        </div>
        {supported && !settings?.tiktokClientSecretSet && <p className="soc-hint">Enregistrez d'abord la Client key et le Client secret.</p>}
      </div>

      {accounts.length > 0 && (
        <ul className="soc-accounts">
          {accounts.map((a) => {
            const st = ACCOUNT_STATUS[a.displayStatus] || ACCOUNT_STATUS.disconnected;
            const needs = ["expiring", "expired", "error"].includes(a.displayStatus);
            const until = a.refreshExpiresAt || a.expiresAt;
            const missing = a.scopes.length ? TIKTOK_SCOPES.filter((s) => !a.scopes.includes(s)) : [];
            return (
              <li key={a.id}>
                {a.avatar ? <img src={a.avatar} alt="" className="soc-acc-avatar" /> : <span className="soc-pv-avatar">{(a.name || "T")[0]}</span>}
                <span className="soc-acc-text">
                  <span className="soc-acc-top">
                    <b>{a.name || a.username || a.externalId}</b>
                    {a.username && a.username !== a.name && <span className="ops-muted">@{a.username}</span>}
                    <NetworkDot network="tiktok" size="sm" withLabel />
                    <Badge cls={st.cls}>{st.label}</Badge>
                    {a.displayStatus === "expiring" && <Help label="Aide : expire bientôt">{EXPIRY_HELP}</Help>}
                  </span>
                  <span className="soc-acc-sub">
                    {until ? `Autorisation valable jusqu'au ${fmtDate(until)} (accès renouvelé automatiquement)` : "Autorisation sans date d'expiration connue"}
                    {a.connectedBy ? ` · connecté par ${a.connectedBy}` : ""}
                  </span>
                  {missing.length > 0 && <span className="soc-post-error">Autorisations manquantes : {missing.join(", ")}. Reconnectez en les laissant activées.</span>}
                  {!a.scopes.includes("video.list") && a.scopes.length > 0 && <span className="soc-acc-sub">Sans « video.list » : les vues et J'aime TikTok ne sont pas mesurés.</span>}
                  {a.lastError && <span className="soc-post-error">{a.lastError}</span>}
                </span>
                <span className="soc-acc-btns">
                  {needs && isAdmin && <button type="button" className="res-btn small primary" onClick={connect} disabled={!!busy}><RefreshCw size={14} /> Reconnecter</button>}
                  {isAdmin && a.status !== "disconnected" && (
                    <button type="button" className="res-btn small" onClick={() => disconnect(a)} disabled={!!busy}><Unplug size={14} /> {busy === `dc:${a.id}` ? "…" : "Déconnecter"}</button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div id="tiktok-mode" className="soc-anchor soc-block">
        <Field
          label="Mode de publication"
          help="Brouillon : aucune validation de TikTok n'est nécessaire, la personne qui gère le compte termine dans l'app. Publication directe : la vidéo part telle quelle ; sans audit de TikTok elle reste privée (visible par le compte seul), 5 comptes au plus par 24 h, et le compte doit être privé au moment de la publication."
        >
          <div className="soc-choice" role="radiogroup" aria-label="Mode de publication TikTok">
            {TIKTOK_MODE_KEYS.map((k) => (
              <label key={k} className={`soc-choice-item ${mode === k ? "is-on" : ""}`}>
                <input type="radio" name="soc-tt-mode" value={k} checked={mode === k} onChange={() => setMode(k)} disabled={!canEdit || !!busy} />
                <span>
                  <b>{TIKTOK_MODES[k].label}</b>
                  <span>{TIKTOK_MODES[k].text}</span>
                </span>
              </label>
            ))}
          </div>
        </Field>
        <div className="soc-row">
          <Check checked={audited} onChange={(v) => canEdit && !busy && setAudited(v)}>
            <span>Audit TikTok accordé</span>
          </Check>
          <Help label="Aide : audit TikTok">
            À cocher quand TikTok a validé l'audit de la Content Posting API (e-mail de TikTok). Sans audit, TikTok force la visibilité « Moi uniquement » :
            l'éditeur ne propose que celle-là. Une fois coché, l'éditeur propose les visibilités permises par le compte (Tout le monde, Amis, Abonnés…).
          </Help>
        </div>
        <div className="soc-row">
          <Check checked={videoList} onChange={(v) => canEdit && !busy && setVideoList(v)}>
            <span>Demander aussi « video.list » pour les statistiques</span>
          </Check>
          <Help label="Aide : video.list">
            Facultatif. À ne cocher que si l'application TikTok a le scope video.list (portail TikTok → Scopes) : il est alors demandé à la
            connexion, et l'onglet Mesure affiche les vues, J'aime, commentaires et partages des vidéos publiées. Après l'avoir coché, reconnectez TikTok.
          </Help>
        </div>
        {mode === "direct" && !audited && (
          <p className="soc-inline-msg warn">Publication directe sans audit : les vidéos seront publiées en privé (« Moi uniquement »). Demandez l'audit (étape 10 du guide).</p>
        )}
        <div className="soc-row">
          <button type="button" className="res-btn" onClick={saveMode} disabled={!canEdit || !!busy || !modeDirty}>{busy === "mode" ? "Enregistrement…" : "Enregistrer le mode"}</button>
        </div>
      </div>
    </Card>
  );
}

export function TiktokGuide({ redirectUri }) {
  return (
    <Card label="Guide : créer l'application TikTok">
      <div id="tiktok-guide" className="soc-anchor">
        <div className="soc-section-head">
          <h2 className="soc-h2">Guide pas à pas : créer l'application TikTok</h2>
          <Badge cls="muted">Une seule fois · 30 min environ, plus l'examen par TikTok</Badge>
        </div>
        <p className="soc-p">
          L'application TikTok autorise le dashboard à envoyer les vidéos sur le compte TikTok de l'agence. Les menus du portail sont en anglais : leurs
          noms exacts sont indiqués en gras.
        </p>
        <ol className="soc-guide">
          <li>
            Ouvrez <a href="https://developers.tiktok.com/" target="_blank" rel="noreferrer">developers.tiktok.com</a> → <b>Sign up</b> (inscription par
            e-mail), puis <b>Log in</b>. Conseillé par TikTok : créez une <b>organisation</b> au nom de l'agence (depuis le menu du profil),
            qui sera propriétaire de l'app.
          </li>
          <li>
            Icône du profil → <b>Manage apps</b> → <b>Connect an app</b>. À <b>Select the app owner</b>, choisissez l'organisation de l'agence →{" "}
            <b>Confirm</b>.
          </li>
          <li>
            <b>App details</b> → <b>Basic information</b> : <b>App icon</b> (logo carré 1024 × 1024 px), <b>App name</b> « Follow Me Travel »,{" "}
            <b>Category</b> (voyage), <b>Description</b> (affichée sur la page d'autorisation). <b>Terms of Service URL</b> :{" "}
            <CopyValue value={`${SITE}/legal/cgv`} label="l'adresse des conditions" /> ; <b>Privacy Policy URL</b> :{" "}
            <CopyValue value={`${SITE}/legal/confidentialite`} label="l'adresse de la politique de confidentialité" />. <b>Platforms</b> : cochez{" "}
            <b>Web</b>, <b>Website URL</b> : <CopyValue value={SITE} label="l'adresse du site" />.
          </li>
          <li>
            En haut de la page de l'app : <b>URL properties</b> → vérifiez que <b>Production</b> est sélectionné → <b>Verify properties</b> →{" "}
            <b>Domain</b> : saisissez <CopyValue value={SITE_HOST} label="le domaine" /> → <b>Verify</b>, puis ajoutez l'enregistrement TXT indiqué
            chez l'hébergeur du nom de domaine (zone DNS). Les adresses de l'étape 3 doivent être sur ce domaine vérifié.
          </li>
          <li>
            Section <b>Products</b> → <b>Add products</b> : ajoutez <b>Login Kit</b> et <b>Content Posting API</b>. Dans <b>Login Kit</b> →{" "}
            <b>Redirect URI</b> (Web) : collez <CopyValue value={redirectUri} label="l'URI de redirection" />. Dans <b>Content Posting API</b> :
            activez <b>Direct Post</b> si vous voulez la publication directe (le mode brouillon n'en a pas besoin). Aucune vérification de domaine
            supplémentaire : le serveur envoie le fichier vidéo lui-même.
          </li>
          <li>
            Menu de gauche <b>Scopes</b> : ajoutez <code>{TIKTOK_SCOPES[0]}</code>, <code>{TIKTOK_SCOPES[1]}</code> (brouillon) et{" "}
            <code>{TIKTOK_SCOPES[2]}</code> (publication directe) ; facultatif : <code>{TIKTOK_OPTIONAL_SCOPES[0]}</code> pour mesurer les vues et J'aime
            dans l'onglet Mesure.
          </li>
          <li>
            <b>App details</b> → <b>Credentials</b> : copiez la <b>Client key</b> et le <b>Client secret</b> dans la carte TikTok ci-dessus,{" "}
            <b>Enregistrer</b>.
          </li>
          <li>
            Pour tester avant l'approbation : bascule <b>Sandbox</b> en haut de la page (créez un sandbox) → <b>Target users</b> : ajoutez le
            compte TikTok de l'agence. Le sandbox a sa propre Client key / Client secret : saisissez-les ici le temps des essais, puis <b>Connecter
            TikTok</b> (vidéo envoyée en brouillon ou en privé).
          </li>
          <li>
            Repassez en <b>Production</b> → <b>App review</b> : expliquez l'usage de chaque produit et scope (« l'équipe de l'agence prépare une vidéo,
            un administrateur la valide, le dashboard l'envoie sur le compte TikTok de l'agence »), joignez une vidéo de démonstration (enregistrement
            d'écran de cet onglet et de l'éditeur de post avec la section TikTok), <b>Save</b> puis <b>Submit for review</b>. États : <b>In review</b>,
            puis <b>Live</b> (approuvée) ou <b>Not approved</b> (lisez <b>Review comments</b>, corrigez, resoumettez).
          </li>
          <li>
            Pour publier en public en mode « Publication directe » : demandez l'<b>audit</b> de la Content Posting API depuis la page du produit. Sans
            audit, les vidéos restent privées, 5 comptes au plus par 24 h. TikTok vérifie les écrans du dashboard : compte publiant affiché, choix de
            la confidentialité par l'utilisateur sans valeur par défaut, commentaires / duo / collage décochés par défaut, divulgation du contenu
            commercial (« Votre marque », « Contenu de marque ») avec les mentions légales, aperçu avant envoi et accord explicite. L'éditeur de post
            les applique déjà. Une fois l'audit accordé, cochez <b>Audit TikTok accordé</b> ci-dessus.
          </li>
        </ol>
        <p className="soc-p">
          <a className="soc-ext" href="https://developers.tiktok.com/apps/" target="_blank" rel="noreferrer">Ouvrir mes apps TikTok <ExternalLink size={12} aria-hidden="true" /></a>
        </p>
      </div>
    </Card>
  );
}
