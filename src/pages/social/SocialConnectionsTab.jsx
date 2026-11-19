import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, ExternalLink, Link2, RefreshCw, Unplug } from "lucide-react";
import { Badge, Card, ErrorNote, Loading } from "../../components/ops/OpsUI";
import {
  copyText,
  disconnectSocialAccount,
  getMetaConnectUrl,
  getMetaPages,
  isUnavailable,
  saveSocialSettings,
  selectMetaPage,
  socialError,
} from "../../services/social";
import { ACCOUNT_STATUS, NETWORKS, formatCasa, oauthErrorText } from "../../services/socialFormat";
import { PROVIDERS, integrationLabel, integrationsFor, networkRoute, providersFor, providersPatch } from "../../services/socialProviders";
import { tiktokOauthErrorText, tiktokRedirectFallback } from "../../services/socialTiktok";
import { API_URL } from "../../services/api";
import { CopyValue, Field, Help, NetworkDot, Unavailable } from "./SocialShared";
import { TiktokCard, TiktokGuide } from "./SocialTiktokCard";
import { PostizCard, PostizGuide } from "./SocialPostizCard";

const SITE_HOST = "followmetravel.ma";
const apiHost = () => API_URL.replace(/^https?:\/\//, "").replace(/[/:].*$/, "");
const fallbackRedirect = () => `${API_URL}/v1/social/meta/callback`;

const EXPIRY_HELP =
  "Facebook donne à l'application un accès valable environ 60 jours. « Expire bientôt » : il reste moins de 10 jours. Cliquez sur « Reconnecter » et validez à nouveau dans la fenêtre Facebook : rien n'est perdu, les posts programmés restent en place. Si l'accès expire, les publications automatiques échouent jusqu'à la reconnexion (le mode manuel continue de marcher).";

/** État affiché d'un réseau selon son fournisseur : en direct (compte), via Postiz (compte Postiz), à la main. */
function networkState(n, route, accounts) {
  if (route.provider === "manual") return { label: "À la main", cls: "muted", note: "Publication manuelle depuis l'application du réseau" };
  if (route.provider === "postiz") {
    if (route.mode === "manual") return { label: "Via Postiz", cls: "warn", note: route.issue };
    return { label: "Via Postiz", cls: route.issue ? "warn" : "ok", note: route.issue || (route.account ? integrationLabel({ name: route.account.name, profile: route.account.username }) : "Compte Postiz choisi") };
  }
  const list = accounts.filter((a) => a.network === n.key);
  const best = list.find((a) => a.displayStatus === "connected") || list.find((a) => a.displayStatus === "expiring") || list[0];
  if (!best) return { label: "Non connecté", cls: "muted", note: "Mode manuel en attendant la connexion" };
  const s = ACCOUNT_STATUS[best.displayStatus] || ACCOUNT_STATUS.disconnected;
  return { label: s.label, cls: s.cls, note: best.name || best.username || "" };
}

/**
 * Cartes des réseaux : état et choix « Publier : en direct / via Postiz / à
 * la main » (admin), avec le compte Postiz à utiliser. Enregistré aussitôt.
 */
function NetworkCards({ data, isAdmin, unavailable, setMsg }) {
  const settings = data.settings;
  const accounts = data.accounts || [];
  const [busy, setBusy] = useState(null);
  // « via Postiz » choisi, compte Postiz pas encore choisi : rien n'est enregistré avant (l'API exige le compte).
  const [pending, setPending] = useState({});
  const canEdit = isAdmin && !unavailable && !!settings?.providersSupported;
  const change = async (network, patch) => {
    const body = providersPatch(settings.providers, network, patch);
    if (!body) {
      setPending((p) => ({ ...p, [network]: patch.provider }));
      return;
    }
    setBusy(network);
    setMsg(null);
    try {
      await saveSocialSettings(body);
      setPending((p) => ({ ...p, [network]: undefined }));
      setMsg({ tone: "ok", text: "Mode de publication enregistré." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Enregistrement impossible.") });
    } finally {
      setBusy(null);
    }
  };
  return (
    <section id="soc-netcards" className="soc-anchor" aria-label="Réseaux et mode de publication">
      {!unavailable && settings && !settings.providersSupported && (
        <p className="soc-inline-msg warn soc-netcards-note">Choix « en direct / via Postiz / à la main » par réseau : disponible après la mise à jour de l'API.</p>
      )}
      <div className="soc-netcards">
        {NETWORKS.map((n) => {
          const route = networkRoute(n.key, { accounts, settings, integrations: data.integrations });
          const st = networkState(n, route, accounts);
          const saved = settings?.providers?.[n.key] || { provider: route.provider, postizIntegrationId: "" };
          const conf = pending[n.key] ? { ...saved, provider: pending[n.key] } : saved;
          const choices = integrationsFor(data.integrations, n.key);
          const selId = `soc-prov-${n.key}`;
          return (
            <article key={n.key} className="soc-netcard">
              <div className="soc-netcard-top">
                <NetworkDot network={n.key} withLabel />
                <Badge cls={st.cls}>{st.label}</Badge>
              </div>
              <p>{st.note}</p>
              <span className={`soc-mode ${route.mode}`}>{route.mode === "auto" ? (route.provider === "postiz" ? "Automatique via Postiz" : "Publication automatique") : "Publication manuelle"}</span>
              <div className="soc-netcard-prov">
                <label className="soc-field-label" htmlFor={selId}>Publier</label>
                <select id={selId} className="soc-input soc-select-sm" value={conf.provider} disabled={!canEdit || !!busy} onChange={(e) => change(n.key, { provider: e.target.value })}>
                  {providersFor(n.key).map((p) => <option key={p} value={p}>{PROVIDERS[p].label.charAt(0).toLowerCase() + PROVIDERS[p].label.slice(1)}</option>)}
                </select>
              </div>
              {conf.provider === "postiz" && (
                <div className="soc-netcard-prov">
                  <label className="soc-field-label" htmlFor={`${selId}-acc`}>Compte Postiz</label>
                  <select id={`${selId}-acc`} className="soc-input soc-select-sm" value={conf.postizIntegrationId} disabled={!canEdit || !!busy || !choices.length} onChange={(e) => change(n.key, { provider: "postiz", postizIntegrationId: e.target.value })}>
                    <option value="">{choices.length ? "Choisir…" : Array.isArray(data.integrations) ? `Aucun compte ${n.label} dans Postiz` : "Comptes Postiz non lus"}</option>
                    {conf.postizIntegrationId && !choices.some((i) => i.id === conf.postizIntegrationId) && <option value={conf.postizIntegrationId}>Compte enregistré ({conf.postizIntegrationId.slice(0, 8)}…)</option>}
                    {choices.map((i) => <option key={i.id} value={i.id}>{integrationLabel(i)}{i.disabled ? " — désactivé" : i.refreshNeeded ? " — à reconnecter" : ""}</option>)}
                  </select>
                </div>
              )}
              {pending[n.key] === "postiz" && <span className="soc-hint">Choisissez le compte Postiz pour enregistrer.</span>}
              {busy === n.key && <span className="soc-hint">Enregistrement…</span>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function MetaGuide({ redirectUri, appDomain, onCopiedRedirect }) {
  return (
    <Card label="Guide : créer l'application Meta">
      <div id="meta-guide" className="soc-anchor">
        <div className="soc-section-head">
          <h2 className="soc-h2">Guide pas à pas : créer l'application Meta</h2>
          <Badge cls="muted">Une seule fois · 20 min environ</Badge>
        </div>
        <p className="soc-p">
          L'application Meta est la « porte d'entrée » qui autorise le dashboard à publier sur la Page Facebook et le compte Instagram de l'agence. Elle
          reste en <b>mode Développement</b> : c'est suffisant pour publier sur vos propres comptes, sans examen de Meta.
        </p>
        <ol className="soc-guide">
          <li>
            Connectez-vous à <a href="https://developers.facebook.com/" target="_blank" rel="noreferrer">developers.facebook.com</a> avec le compte
            Facebook <b>administrateur de la Page</b> de l'agence. Cliquez sur <b>Commencer</b> (Get Started) et suivez l'inscription au compte
            développeur (vérification par SMS ou e-mail).
          </li>
          <li>
            Menu <b>Mes apps</b> (My Apps) → <b>Créer une app</b> (Create App). Cas d'utilisation : <b>Autre</b> (Other), puis type d'app{" "}
            <b>Entreprise</b> (Business). Nom : « Follow Me Travel — Publication », e-mail de contact de l'agence ; si Meta le demande, choisissez le
            portefeuille business (Business Manager) de l'agence.
          </li>
          <li>
            Dans le tableau de bord de l'app : <b>Ajouter des produits</b> (Add products) → <b>Facebook Login for Business</b> →{" "}
            <b>Configurer</b> (Set up).
          </li>
          <li>
            <b>Facebook Login for Business</b> → <b>Paramètres</b> (Settings) → champ <b>URI de redirection OAuth valides</b> (Valid OAuth Redirect
            URIs) : collez <CopyValue value={redirectUri} label="l'URI de redirection" onCopied={onCopiedRedirect} /> puis <b>Enregistrer les modifications</b>. Laissez « Connexion OAuth client » et « Connexion
            OAuth Web » activées.
          </li>
          <li>
            <b>Paramètres de l'app</b> → <b>Général</b> (App settings → Basic) : dans <b>Domaines de l'app</b> (App domains), ajoutez{" "}
            <CopyValue value={SITE_HOST} label="le domaine du site" /> et <CopyValue value={appDomain || apiHost()} label="le domaine de l'API" /> ; renseignez l'<b>URL de la politique de confidentialité</b> (
            <code>https://www.{SITE_HOST}/legal/confidentialite</code>) ; <b>Enregistrer les modifications</b>. Sur cette même page se trouvent l'
            <b>ID de l'app</b> (App ID) et la <b>Clé secrète</b> (App Secret, bouton <b>Afficher</b>, Facebook redemande votre mot de passe).
          </li>
          <li>
            <b>Rôles de l'app</b> → <b>Rôles</b> (App roles → Roles) : si une autre personne administre la Page, ajoutez son compte Facebook comme{" "}
            <b>Administrateur</b> ou <b>Développeur</b> de l'app ; elle doit accepter l'invitation (developers.facebook.com → notifications). En mode
            Développement, l'app ne peut publier que sur les Pages des personnes qui ont un rôle dans l'app.
          </li>
          <li id="meta-guide-ig" className="soc-anchor">
            <b>Instagram professionnel relié à la Page</b> : dans l'application Instagram → <b>Profil</b> → <b>☰</b> → <b>Paramètres et activité</b> →{" "}
            <b>Type de compte et outils</b> → <b>Passer à un compte professionnel</b> → <b>Entreprise</b>. Puis sur Facebook, depuis la Page :{" "}
            <b>Paramètres</b> → <b>Comptes liés</b> (Linked accounts) → <b>Instagram</b> → <b>Connecter le compte</b>. Sans ce lien, seule la Page
            Facebook sera connectée.
          </li>
          <li>
            Revenez ici : saisissez l'<b>App ID</b> et l'<b>App Secret</b> ci-dessus, <b>Enregistrer</b>, puis <b>Connecter Facebook / Instagram</b>.
            Dans la fenêtre Facebook, gardez toutes les autorisations cochées et sélectionnez la Page de l'agence ; au retour, choisissez la Page à
            utiliser.
          </li>
        </ol>
      </div>
    </Card>
  );
}

/** Choix de la Page Facebook au retour de l'autorisation (?meta=choose). */
function PageChooser({ onDone }) {
  const [state, setState] = useState({ status: "loading", pages: [], error: null });
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    let alive = true;
    getMetaPages()
      .then((res) => alive && setState({ status: "ready", pages: Array.isArray(res) ? res : res?.pages || [], error: null }))
      .catch((e) => alive && setState({ status: "error", pages: [], error: e }));
    return () => {
      alive = false;
    };
  }, []);
  const choose = async (page) => {
    setBusy(page.id);
    try {
      await selectMetaPage(page.id);
      onDone(`Page « ${page.name} » connectée.`);
    } catch (e) {
      setState((s) => ({ ...s, error: e }));
      setBusy(null);
    }
  };
  const igName = (p) => p.instagram?.username || p.instagramUsername || p.instagram_business_account?.username || p.instagram?.name || "";
  const hasIg = (p) => !!(p.instagram || p.instagramId || p.instagram_business_account);
  return (
    <Card label="Choisir la Page">
      <div className="soc-section-head">
        <h2 className="soc-h2">Choisissez la Page Facebook de l'agence</h2>
        <Help label="Aide : choix de la Page">
          Facebook liste les Pages que votre compte administre. Choisissez celle de l'agence : son compte Instagram professionnel, s'il est relié, est
          connecté en même temps.
        </Help>
      </div>
      {state.status === "loading" && <Loading variant="list" rows={3} label="Lecture des Pages…" />}
      {state.error && <ErrorNote error={new Error(socialError(state.error, "Lecture des Pages impossible : relancez la connexion."))} />}
      {state.status === "ready" && !state.pages.length && <p className="soc-p">Aucune Page trouvée : vérifiez que votre compte administre la Page, puis relancez la connexion.</p>}
      <ul className="soc-pages">
        {state.pages.map((p) => (
          <li key={p.id}>
            {p.picture || p.avatar ? <img src={p.picture?.url || p.picture || p.avatar} alt="" /> : <span className="soc-pv-avatar">{(p.name || "?")[0]}</span>}
            <span className="soc-pages-text">
              <b>{p.name}</b>
              <span>{hasIg(p) ? `Instagram : ${igName(p) || "compte professionnel relié"}` : "Pas de compte Instagram professionnel relié"}</span>
              {p.canPublish === false && <span className="ops-danger-text">Votre compte n'a pas le droit de publier sur cette Page (rôle « Créer du contenu » requis).</span>}
            </span>
            <button type="button" className="res-btn small primary" onClick={() => choose(p)} disabled={!!busy || p.canPublish === false}>{busy === p.id ? "Connexion…" : "Utiliser cette Page"}</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function SocialConnectionsTab(props) {
  if (props.data.status === "loading") return <Card><Loading variant="list" rows={4} /></Card>;
  // Formulaire initialisé avec les réglages lus (remonté s'ils changent).
  const s = props.data.settings;
  return <ConnectionsBody key={[s?.metaAppId, s?.graphVersion, s?.tiktokClientKey, s?.tiktokMode, s?.tiktokAudited, s?.tiktokVideoList, s?.postizBaseUrl].join("|")} {...props} />;
}

function ConnectionsBody({ data, isAdmin, setRedirectCopied }) {
  const [params, setParams] = useSearchParams();
  const settings = data.settings;
  const accounts = data.accounts || [];
  const [appId, setAppId] = useState(settings?.metaAppId || "");
  const [secret, setSecret] = useState("");
  const [graph, setGraph] = useState(settings?.graphVersion || "v23.0");
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const choosing = params.get("meta") === "choose";
  const metaError = params.get("meta") === "error" ? oauthErrorText(params.get("reason")) : null;
  const tiktokError = params.get("tiktok") === "error" ? tiktokOauthErrorText(params.get("reason")) : null;
  const tiktokOk = params.get("tiktok") === "connected";

  const unavailable = data.status === "unavailable";
  const redirectUri = settings?.redirectUri || fallbackRedirect();
  const canEdit = isAdmin && !unavailable && !!settings;
  const metaAccounts = accounts.filter((a) => a.network === "facebook" || a.network === "instagram");

  const appIdError = appId && !/^\d{5,25}$/.test(appId.trim()) ? "L'App ID ne contient que des chiffres (15 à 16 en général)." : null;
  const secretError = secret && !/^[\x21-\x7E]{16,128}$/.test(secret.trim()) ? "App Secret invalide : 32 caractères en général, sans espace." : null;
  const graphError = graph && !/^v\d{1,2}\.\d$/.test(graph.trim()) ? "Format attendu : v23.0" : null;
  const dirty = settings && (appId.trim() !== settings.metaAppId || graph.trim() !== settings.graphVersion || !!secret.trim());

  const save = async () => {
    setBusy("save");
    setMsg(null);
    try {
      const body = { metaAppId: appId.trim(), graphVersion: graph.trim() || "v23.0" };
      if (secret.trim()) body.metaAppSecret = secret.trim();
      await saveSocialSettings(body);
      setSecret("");
      setMsg({ tone: "ok", text: "Identifiants Meta enregistrés. Vous pouvez maintenant connecter Facebook / Instagram." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Enregistrement impossible.") });
    } finally {
      setBusy(null);
    }
  };
  const removeSecret = async () => {
    if (!window.confirm("Supprimer l'App Secret enregistré ?\n\nLa publication automatique s'arrête jusqu'à la saisie d'un nouveau secret ; le mode manuel continue de marcher.")) return;
    setBusy("secret");
    setMsg(null);
    try {
      await saveSocialSettings({ metaAppSecret: "" });
      setMsg({ tone: "ok", text: "App Secret supprimé." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Suppression impossible.") });
    } finally {
      setBusy(null);
    }
  };
  const connect = async () => {
    setBusy("connect");
    setMsg(null);
    try {
      const res = await getMetaConnectUrl();
      const url = typeof res === "string" ? res : res?.url || res?.authorizeUrl;
      if (!url) throw new Error("Adresse d'autorisation absente de la réponse de l'API.");
      window.location.assign(url);
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Connexion impossible.") });
      setBusy(null);
    }
  };
  const disconnect = async (a) => {
    if (!window.confirm(`Déconnecter « ${a.name || a.network} » ?\n\nLes posts programmés sur ce compte passeront en échec ; le mode manuel reste disponible.`)) return;
    setBusy(`dc:${a.id}`);
    try {
      await disconnectSocialAccount(a.id);
      setMsg({ tone: "ok", text: "Compte déconnecté." });
      data.reload();
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e) });
    } finally {
      setBusy(null);
    }
  };
  const copyUri = async () => {
    const ok = await copyText(redirectUri);
    if (ok) setRedirectCopied(true);
    setMsg({ tone: ok ? "ok" : "danger", text: ok ? "URI de redirection copiée : collez-la dans Facebook Login for Business → Paramètres." : "Copie impossible : sélectionnez l'adresse à la main." });
  };
  const closeChooser = (text) => {
    setParams((p) => {
      p.delete("meta");
      return p;
    }, { replace: true });
    if (text) setMsg({ tone: "ok", text });
    data.reload();
  };

  return (
    <>
      {unavailable && (
        <Unavailable>
          L'API en service ne gère pas encore la connexion des réseaux. Le guide de création de l'application Meta ci-dessous est déjà utilisable ; en
          attendant, tous les réseaux fonctionnent en mode manuel.
        </Unavailable>
      )}
      {!isAdmin && !unavailable && <div className="ops-alert info">Les identifiants Meta et la connexion des comptes sont réservés à l'administrateur : vous voyez leur état en lecture seule.</div>}
      {settings?.metaAppSecretUnreadable && (
        <div className="ops-alert warn">L'App Secret enregistré est illisible (clé de chiffrement du serveur changée) : ressaisissez-le ci-dessous, puis reconnectez Facebook / Instagram.</div>
      )}
      {metaError && <div className="ops-alert danger">{metaError}</div>}
      {tiktokError && <div className="ops-alert danger">{tiktokError}</div>}
      {tiktokOk && !msg && <div className="ops-alert ok" role="status">Compte TikTok connecté. Choisissez le mode de publication ci-dessous, puis créez un post TikTok avec une vidéo.</div>}
      {msg && <div className={`ops-alert ${msg.tone}`} role="status">{msg.text}</div>}

      <NetworkCards data={data} isAdmin={isAdmin} unavailable={unavailable} setMsg={setMsg} />

      {choosing && !unavailable && <PageChooser onDone={closeChooser} />}

      <Card label="Facebook et Instagram">
        <div className="soc-section-head">
          <h2 className="soc-h2">Facebook et Instagram (Meta)</h2>
          <Badge cls={metaAccounts.some((a) => a.status === "connected") ? "ok" : "muted"}>
            {metaAccounts.some((a) => a.status === "connected") ? "Connecté" : "Non connecté"}
          </Badge>
        </div>
        <p className="soc-p">Publication automatique sur la Page Facebook et le compte Instagram professionnel de l'agence, via l'application Meta de l'agence.</p>

        <div id="meta-app" className="soc-meta-form soc-anchor">
          <Field
            label="App ID"
            htmlFor="soc-meta-appid"
            help="Numéro de l'application Meta : tableau de bord Meta (developers.facebook.com → Mes apps → votre app) → Paramètres de l'app → Général → « ID de l'app »."
          >
            <input id="soc-meta-appid" className="soc-input" inputMode="numeric" value={appId} onChange={(e) => setAppId(e.target.value)} disabled={!canEdit || !!busy} placeholder="Ex. : 1234567890123456" autoComplete="off" />
            {appIdError && <p className="soc-inline-msg danger">{appIdError}</p>}
          </Field>
          <Field
            label="App Secret"
            htmlFor="soc-meta-secret"
            help="Clé secrète de l'application : Paramètres de l'app → Général → « Clé secrète » → Afficher. Elle est chiffrée sur le serveur et n'est plus jamais réaffichée, ici comme ailleurs. Ne la communiquez à personne."
            aside={settings?.metaAppSecretSet ? <Badge cls="ok">Enregistrée ··· {settings.metaAppSecretLast4}</Badge> : <Badge cls="muted">Non enregistrée</Badge>}
          >
            <input
              id="soc-meta-secret"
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
              placeholder={settings?.metaAppSecretSet ? "Laisser vide pour garder la clé actuelle" : "Coller la clé secrète ici"}
            />
            {secretError && <p className="soc-inline-msg danger">{secretError}</p>}
          </Field>
          <Field
            label="Version de l'API Graph"
            htmlFor="soc-meta-graph"
            help="Version de l'interface Meta utilisée pour publier. Gardez v23.0 sauf si Meta annonce la fin de cette version (e-mail aux développeurs) : indiquez alors la version proposée."
          >
            <input id="soc-meta-graph" className="soc-input soc-short" value={graph} onChange={(e) => setGraph(e.target.value)} disabled={!canEdit || !!busy} />
            {graphError && <p className="soc-inline-msg danger">{graphError}</p>}
          </Field>
          <div className="soc-row">
            <button type="button" className="res-btn primary" onClick={save} disabled={!canEdit || !!busy || !dirty || !!appIdError || !!secretError || !!graphError || !appId.trim()}>
              {busy === "save" ? "Enregistrement…" : "Enregistrer"}
            </button>
            {canEdit && settings?.metaAppSecretSet && (
              <button type="button" className="ops-link soc-danger-link" onClick={removeSecret} disabled={!!busy}>
                {busy === "secret" ? "Suppression…" : "Supprimer l'App Secret"}
              </button>
            )}
          </div>
        </div>

        <div id="meta-redirect" className="soc-anchor soc-block">
          <Field
            label="URI de redirection"
            help="Adresse où Facebook renvoie après votre autorisation. Elle doit être collée telle quelle dans Meta : Facebook Login for Business → Paramètres → « URI de redirection OAuth valides »."
          >
            <div className="soc-urlbox">
              <code>{redirectUri}</code>
              <button type="button" className="res-btn small" onClick={copyUri}><Copy size={14} /> Copier</button>
            </div>
          </Field>
        </div>

        <div id="meta-connect" className="soc-anchor soc-block">
          <div className="soc-row">
            <button type="button" className="res-btn primary" onClick={connect} disabled={!isAdmin || unavailable || !settings?.metaAppId || !settings?.metaAppSecretSet || !!busy}>
              <Link2 size={15} /> {busy === "connect" ? "Ouverture de Facebook…" : metaAccounts.length ? "Reconnecter Facebook / Instagram" : "Connecter Facebook / Instagram"}
            </button>
            <Help label="Aide : connexion">
              Ouvre Facebook pour autoriser l'application. Connectez-vous avec le compte administrateur de la Page, gardez toutes les autorisations
              cochées, puis choisissez la Page de l'agence au retour. Disponible une fois l'App ID et l'App Secret enregistrés.
            </Help>
          </div>
          {!settings?.metaAppSecretSet && !unavailable && <p className="soc-hint">Enregistrez d'abord l'App ID et l'App Secret.</p>}
        </div>

        {metaAccounts.length > 0 && (
          <ul className="soc-accounts">
            {metaAccounts.map((a) => {
              const st = ACCOUNT_STATUS[a.displayStatus] || ACCOUNT_STATUS.disconnected;
              const needs = ["expiring", "expired", "error"].includes(a.displayStatus);
              return (
                <li key={a.id}>
                  {a.avatar ? <img src={a.avatar} alt="" className="soc-acc-avatar" /> : <span className="soc-pv-avatar">{(a.name || "?")[0]}</span>}
                  <span className="soc-acc-text">
                    <span className="soc-acc-top">
                      <b>{a.name || a.externalId}</b>
                      {a.username && a.username !== a.name && <span className="ops-muted">@{a.username}</span>}
                      <NetworkDot network={a.network} size="sm" withLabel />
                      <Badge cls={st.cls}>{st.label}</Badge>
                      {a.displayStatus === "expiring" && <Help label="Aide : expire bientôt">{EXPIRY_HELP}</Help>}
                    </span>
                    <span className="soc-acc-sub">
                      {a.expiresAt ? `Accès valable jusqu'au ${formatCasa(a.expiresAt, { day: "numeric", month: "long", year: "numeric" })}` : "Accès sans date d'expiration"}
                      {a.connectedBy ? ` · connecté par ${a.connectedBy}` : ""}
                    </span>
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
        {metaAccounts.length > 0 && !metaAccounts.some((a) => a.network === "instagram") && (
          <p className="soc-inline-msg warn">
            Aucun compte Instagram relié à cette Page : passez le compte Instagram en professionnel et reliez-le à la Page (étape 7 du guide), puis
            reconnectez.
          </p>
        )}
      </Card>

      <MetaGuide redirectUri={redirectUri} appDomain={settings?.appDomain} onCopiedRedirect={() => setRedirectCopied(true)} />

      <TiktokCard data={data} isAdmin={isAdmin} unavailable={unavailable} setMsg={setMsg} />
      <TiktokGuide redirectUri={settings?.tiktokRedirectUri || tiktokRedirectFallback(API_URL)} />

      <PostizCard data={data} isAdmin={isAdmin} unavailable={unavailable} setMsg={setMsg} />
      <PostizGuide />

      <Card label="Publication à la main">
        <div className="soc-section-head">
          <h2 className="soc-h2">Publication à la main</h2>
          <Badge cls="muted">Tous les réseaux</Badge>
        </div>
        <p className="soc-p">
          YouTube, LinkedIn et X se publient à la main, ou automatiquement via Postiz. Tout réseau réglé « à la main » (ou dont le compte n'est pas
          connecté) fonctionne ainsi : préparez le post ici, faites-le valider, puis utilisez « Télécharger le visuel » et « Copier la légende » dans
          l'éditeur, publiez depuis l'application du réseau et marquez le post comme publié en collant son adresse. Les clics du lien court sont
          mesurés de la même façon.
        </p>
        <p className="soc-p">
          <a className="soc-ext" href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">Ouvrir mes apps Meta <ExternalLink size={12} aria-hidden="true" /></a>
        </p>
      </Card>
      {data.settingsError && !isUnavailable(data.settingsError) && <ErrorNote error={new Error(socialError(data.settingsError, "Lecture des réglages impossible."))} />}
    </>
  );
}
