// Connexions → Postiz (fournisseur de publication facultatif) : clé API,
// URL de l'instance, test, comptes connectés dans Postiz, guide court.
import { useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Badge, Card } from "../../components/ops/OpsUI";
import { saveSocialSettings, socialError, testPostiz } from "../../services/social";
import { POSTIZ_APP_URL, POSTIZ_CLOUD_URL, postizAppUrl, postizUrlError } from "../../services/socialProviders";
import { AccountChip, Field, Help, NetworkDot } from "./SocialShared";

const keyError = (v) => (v && !/^[\x21-\x7E]{8,256}$/.test(String(v).trim()) ? "Clé API invalide : copiez-la sans espace." : null);

export function PostizCard({ data, isAdmin, unavailable, setMsg }) {
  const settings = data.settings;
  const supported = !!settings?.postizSupported;
  const canEdit = isAdmin && !unavailable && !!settings && supported;
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(settings?.postizBaseUrl || POSTIZ_CLOUD_URL);
  const [busy, setBusy] = useState(null);
  const list = data.integrations;
  const keySet = !!settings?.postizApiKeySet && !settings?.postizApiKeyUnreadable;
  const urlErr = postizUrlError(baseUrl);
  const kErr = keyError(apiKey);
  const dirty = !!settings && (!!apiKey.trim() || (baseUrl.trim() || POSTIZ_CLOUD_URL) !== settings.postizBaseUrl);
  const appUrl = settings?.postizAppUrl || postizAppUrl(settings?.postizBaseUrl);

  const run = async (name, fn, ok) => {
    setBusy(name);
    setMsg(null);
    try {
      const res = await fn();
      if (ok) setMsg({ tone: "ok", text: typeof ok === "function" ? ok(res) : ok });
      return res;
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Action impossible.") });
      return null;
    } finally {
      setBusy(null);
    }
  };
  const save = () =>
    run("save", async () => {
      const body = { postizBaseUrl: baseUrl.trim() || POSTIZ_CLOUD_URL };
      if (apiKey.trim()) body.postizApiKey = apiKey.trim();
      await saveSocialSettings(body);
      setApiKey("");
      data.reload();
    }, "Réglages Postiz enregistrés. Cliquez sur « Tester » pour vérifier la clé.");
  const remove = () => {
    if (!window.confirm("Supprimer la clé API Postiz ?\n\nLes réseaux publiés via Postiz passent en publication à la main jusqu'à la saisie d'une nouvelle clé.")) return;
    run("remove", async () => {
      await saveSocialSettings({ postizApiKey: "" });
      data.reload();
    }, "Clé API Postiz supprimée.");
  };
  // Test de la clé enregistrée, ou de celle saisie avant de l'enregistrer (jamais renvoyée par l'API).
  const test = async () => {
    setBusy("test");
    setMsg(null);
    try {
      const body = apiKey.trim() || baseUrl.trim() !== settings.postizBaseUrl ? { apiKey: apiKey.trim() || undefined, baseUrl: baseUrl.trim() || POSTIZ_CLOUD_URL } : undefined;
      const res = await testPostiz(body);
      const ok = res?.ok ?? res?.connected ?? true;
      const n = Number(res?.integrations);
      if (ok) data.refreshIntegrations();
      setMsg(
        ok
          ? { tone: "ok", text: Number.isFinite(n) && res?.integrations !== null ? `Clé Postiz valide : ${n} compte${n > 1 ? "s" : ""} connecté${n > 1 ? "s" : ""} dans Postiz.` : "Clé Postiz valide." }
          : { tone: "danger", text: res?.message || "Postiz ne reconnaît pas cette clé." }
      );
    } catch (e) {
      setMsg({ tone: "danger", text: socialError(e, "Test impossible.") });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card label="Postiz">
      <div className="soc-section-head">
        <h2 className="soc-h2">Postiz</h2>
        <Badge cls="muted">Facultatif</Badge>
        {keySet && <Badge cls="ok">Clé enregistrée</Badge>}
      </div>
      <p className="soc-p">
        Postiz est un outil de publication (<a className="soc-ext" href="https://postiz.com" target="_blank" rel="noreferrer">postiz.com</a>) qui publie
        à votre place sur les comptes connectés chez lui. Il rend YouTube, LinkedIn et X automatiques, et peut aussi remplacer la connexion directe de
        Facebook, Instagram ou TikTok. Le choix se fait réseau par réseau, en haut de cet onglet ; la validation par un administrateur reste ici.
      </p>
      {!supported && !unavailable && <p className="soc-inline-msg warn">Disponible après la mise à jour de l'API : le guide ci-dessous est déjà utilisable.</p>}
      {settings?.postizApiKeyUnreadable && <p className="soc-inline-msg warn">La clé API Postiz enregistrée est illisible (clé de chiffrement du serveur changée) : ressaisissez-la.</p>}

      <div id="postiz-app" className="soc-meta-form soc-anchor">
        <Field
          label="Clé API"
          htmlFor="soc-postiz-key"
          help="Clé de l'API publique de Postiz : dans Postiz, Settings (Paramètres) → Public API → copiez la clé. Elle est chiffrée sur le serveur et n'est plus jamais réaffichée."
          aside={settings?.postizApiKeySet ? <Badge cls="ok">Enregistrée ··· {settings.postizApiKeyLast4}</Badge> : <Badge cls="muted">Non enregistrée</Badge>}
        >
          <input
            id="soc-postiz-key"
            className="soc-input"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            disabled={!canEdit || !!busy}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            placeholder={settings?.postizApiKeySet ? "Laisser vide pour garder la clé actuelle" : "Coller la clé API ici"}
          />
          {kErr && <p className="soc-inline-msg danger">{kErr}</p>}
        </Field>
        <details className="soc-advanced">
          <summary>Avancé : instance Postiz auto-hébergée</summary>
          <Field label="URL de l'API Postiz" htmlFor="soc-postiz-url" help={`Laissez ${POSTIZ_CLOUD_URL} pour Postiz en ligne (cloud). Pour une instance installée sur votre serveur : adresse de son API publique, en https.`}>
            <input id="soc-postiz-url" className="soc-input" type="url" inputMode="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} disabled={!canEdit || !!busy} spellCheck={false} />
            {urlErr && <p className="soc-inline-msg danger">{urlErr}</p>}
          </Field>
        </details>
        <div className="soc-row">
          <button type="button" className="res-btn primary" onClick={save} disabled={!canEdit || !!busy || !dirty || !!kErr || !!urlErr}>{busy === "save" ? "Enregistrement…" : "Enregistrer"}</button>
          <button type="button" className="res-btn" onClick={test} disabled={!canEdit || !!busy || (!keySet && !apiKey.trim()) || !!kErr || !!urlErr}>{busy === "test" ? "Test…" : "Tester"}</button>
          {canEdit && settings?.postizApiKeySet && (
            <button type="button" className="ops-link soc-danger-link" onClick={remove} disabled={!!busy}>{busy === "remove" ? "Suppression…" : "Supprimer la clé"}</button>
          )}
        </div>
      </div>

      <div className="soc-block">
        <div className="soc-row">
          <a className="res-btn" href={appUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Ouvrir Postiz pour connecter mes comptes</a>
          <button type="button" className="res-btn" onClick={() => data.refreshIntegrations()} disabled={!keySet || data.integrationsLoading || unavailable}>
            <RefreshCw size={14} /> {data.integrationsLoading ? "Lecture…" : "Actualiser"}
          </button>
          <Help label="Aide : comptes Postiz">
            Les comptes se connectent dans Postiz (bouton « Add Channel »), pas ici. Revenez ensuite sur cet onglet et cliquez sur « Actualiser » : les
            comptes apparaissent ci-dessous et dans le choix « Publier : via Postiz » de chaque réseau.
          </Help>
        </div>
        {!keySet && supported && <p className="soc-hint">Enregistrez d'abord la clé API pour voir les comptes connectés dans Postiz.</p>}
        {data.integrationsError && <p className="soc-inline-msg danger">{socialError(data.integrationsError, "Lecture des comptes Postiz impossible : vérifiez la clé.")}</p>}
        {keySet && data.integrationsAvailable === false && <p className="soc-inline-msg warn">Liste des comptes Postiz : disponible après la mise à jour de l'API.</p>}
        {Array.isArray(list) && !list.length && <p className="soc-hint">Aucun compte connecté dans Postiz pour l'instant.</p>}
        {Array.isArray(list) && list.length > 0 && (
          <ul className="soc-accounts" aria-label="Comptes connectés dans Postiz">
            {list.map((i) => (
              <li key={i.id}>
                <span className="soc-acc-text">
                  <span className="soc-acc-top">
                    <AccountChip name={i.name} username={i.profile} avatar={i.avatar} sub={i.customer ? `client ${i.customer}` : ""} />
                    {i.network ? <NetworkDot network={i.network} size="sm" withLabel /> : <Badge cls="muted">{i.identifier || "réseau"} · non géré ici</Badge>}
                    {i.disabled ? <Badge cls="danger">Désactivé dans Postiz</Badge> : i.refreshNeeded ? <Badge cls="warn">À reconnecter dans Postiz</Badge> : <Badge cls="ok">Actif</Badge>}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export function PostizGuide() {
  return (
    <Card label="Guide : Postiz">
      <div id="postiz-guide" className="soc-anchor">
        <div className="soc-section-head">
          <h2 className="soc-h2">Guide : publier via Postiz</h2>
          <Badge cls="muted">Facultatif · 10 min environ</Badge>
        </div>
        <ol className="soc-guide">
          <li>
            Créez un compte sur <a href={POSTIZ_APP_URL} target="_blank" rel="noreferrer">platform.postiz.com</a> (version en ligne, abonnement Postiz) avec
            l'e-mail de l'agence.
          </li>
          <li>
            Dans Postiz, <b>Add Channel</b> : connectez les comptes de l'agence (YouTube, LinkedIn — profil ou Page —, X, et si vous le souhaitez
            Facebook, Instagram, TikTok). Chaque réseau demande sa propre autorisation dans une fenêtre du réseau.
          </li>
          <li>
            Dans Postiz : <b>Settings</b> → <b>Public API</b> → copiez la clé API. Collez-la dans la carte Postiz ci-dessus, <b>Enregistrer</b>, puis{" "}
            <b>Tester</b> et <b>Actualiser</b>.
          </li>
          <li>
            En haut de cet onglet, sur la carte de chaque réseau : <b>Publier : via Postiz</b>, puis choisissez le compte Postiz. Les posts validés de ce
            réseau partent ensuite par Postiz à l'heure prévue. Limites de Postiz : environ 100 créations de posts par heure, fichiers de 50 Mo au plus.
          </li>
        </ol>
      </div>
    </Card>
  );
}
