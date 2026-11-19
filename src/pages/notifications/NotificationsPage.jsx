import { useCallback, useEffect, useState } from "react";
import { BellOff, BellRing, Laptop, Send, Share, Smartphone, Trash2 } from "lucide-react";
import { Badge, Card, ErrorNote, Loading, Page } from "../../components/ops/OpsUI";
import {
  currentEnvironment,
  currentSubscription,
  disableOnThisDevice,
  enableOnThisDevice,
  endpointHash,
  getPrefs,
  listDevices,
  removeDevice,
  savePrefs,
  sendTest,
} from "../../services/push";
import { IOS_INSTALL_STEPS, browserOf, groupPrefs, prefPatch, pushErrorText, relativeTime, unblockSteps } from "../../services/pushFormat";
import "./notifications.css";

/**
 * « Mes notifications » : chaque membre de l'équipe active les notifications
 * push sur ses appareils (téléphone, ordinateur) et choisit les événements
 * qui le concernent. L'autorisation du navigateur n'est demandée qu'au clic.
 */
export default function NotificationsPage() {
  const [state, setState] = useState({ status: "loading", devices: [], prefs: [], error: null });
  const [env, setEnv] = useState(() => currentEnvironment());
  const [thisHash, setThisHash] = useState("");
  const [busy, setBusy] = useState(null); // "enable" | "disable" | "test" | id d'appareil | événement
  const [note, setNote] = useState(null); // { tone, text }
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      let next;
      try {
        const [devices, prefs, sub] = await Promise.all([listDevices(), getPrefs(), currentSubscription()]);
        const hash = sub ? await endpointHash(sub.endpoint) : "";
        if (alive) setThisHash(hash);
        next = { status: "ready", devices, prefs, error: null };
      } catch (e) {
        next = e?.code === 404
          ? { status: "unavailable", devices: [], prefs: [], error: null }
          : { status: "error", devices: [], prefs: [], error: e };
      }
      if (alive) {
        setState(next);
        setEnv(currentEnvironment());
      }
    })();
    return () => { alive = false; };
  }, [reload]);

  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const thisDevice = state.devices.find((d) => thisHash && d.endpointHash === thisHash) || null;

  const run = async (key, fn) => {
    setBusy(key);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setNote({ tone: "danger", text: pushErrorText(e) });
      setEnv(currentEnvironment());
    } finally {
      setBusy(null);
    }
  };

  const enable = () => run("enable", async () => {
    await enableOnThisDevice();
    setNote({ tone: "ok", text: "Notifications activées sur cet appareil. Envoyez un test pour vérifier." });
    refresh();
  });

  const disable = () => run("disable", async () => {
    await disableOnThisDevice();
    setNote({ tone: "info", text: "Notifications désactivées sur cet appareil." });
    refresh();
  });

  const test = () => run("test", async () => {
    const r = await sendTest();
    const sent = Number(r?.sent) || 0;
    setNote(sent
      ? { tone: "ok", text: `Notification de test envoyée à ${sent} appareil${sent > 1 ? "s" : ""}${r.failed ? ` (${r.failed} injoignable${r.failed > 1 ? "s" : ""})` : ""}.` }
      : { tone: "danger", text: "Aucun appareil n'a pu être joint. Réactivez les notifications sur votre téléphone." });
    if (r?.removed || r?.failed) refresh();
  });

  const remove = (device) => run(device.id, async () => {
    if (device.endpointHash === thisHash) await disableOnThisDevice();
    else await removeDevice(device.id);
    setState((s) => ({ ...s, devices: s.devices.filter((d) => d.id !== device.id) }));
  });

  const changePref = (event, change) => run(event.event, async () => {
    // Affichage immédiat, puis valeur renvoyée par l'API.
    setState((s) => ({ ...s, prefs: s.prefs.map((p) => (p.event === event.event ? { ...p, ...change } : p)) }));
    try {
      const prefs = await savePrefs(prefPatch(event, change));
      setState((s) => ({ ...s, prefs }));
    } catch (e) {
      setState((s) => ({ ...s, prefs: s.prefs.map((p) => (p.event === event.event ? event : p)) }));
      throw e;
    }
  });

  return (
    <Page
      title="Mes notifications"
      subtitle="Recevez sur votre téléphone ou votre ordinateur les nouvelles réservations, demandes de devis et paiements, même quand le dashboard est fermé."
    >
      {state.status === "loading" && <Card><Loading variant="form" /></Card>}

      {state.status === "unavailable" && (
        <Card label="Notifications indisponibles">
          <div className="pn-head">
            <div>
              <h2 className="pn-title">Disponible après la mise à jour de l'API</h2>
              <p className="pn-text">L'API en service ne gère pas encore les notifications push. Cette page fonctionnera dès sa mise à jour.</p>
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
          {note && <div className={`ops-alert ${note.tone}`} role={note.tone === "danger" ? "alert" : "status"}>{note.text}</div>}

          <ThisDevice
            env={env}
            subscribed={!!thisDevice}
            busy={busy}
            onEnable={enable}
            onDisable={disable}
            onTest={test}
            hasDevices={state.devices.length > 0}
          />

          <Card label="Mes appareils">
            <div className="pn-head">
              <div>
                <h2 className="pn-title">Mes appareils</h2>
                <p className="pn-text">Les notifications arrivent sur chacun de ces appareils.</p>
              </div>
              {state.devices.length > 0 && (
                <button type="button" className="res-btn" onClick={test} disabled={!!busy}>
                  <Send size={14} strokeWidth={1.8} aria-hidden="true" />
                  {busy === "test" ? "Envoi…" : "Envoyer un test"}
                </button>
              )}
            </div>
            {state.devices.length === 0 ? (
              <p className="pn-empty">Aucun appareil pour l'instant : activez les notifications sur votre téléphone pour être prévenu partout.</p>
            ) : (
              <ul className="pn-devices">
                {state.devices.map((d) => {
                  const mobile = /Android|iPhone|iPad/.test(d.label);
                  const Icon = mobile ? Smartphone : Laptop;
                  return (
                    <li key={d.id} className="pn-device">
                      <span className="pn-device-icon" aria-hidden="true"><Icon size={16} strokeWidth={1.8} /></span>
                      <span className="pn-device-text">
                        <b>{d.label}{d.endpointHash === thisHash && <Badge cls="info">Cet appareil</Badge>}{d.failing && <Badge cls="warn">Injoignable</Badge>}</b>
                        <span>
                          Ajouté {relativeTime(d.createdAt)}
                          {d.lastSuccessAt ? ` · dernière notification ${relativeTime(d.lastSuccessAt)}` : " · aucune notification reçue"}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="ops-icon-btn"
                        onClick={() => remove(d)}
                        disabled={!!busy}
                        aria-label={`Retirer ${d.label}`}
                        title="Retirer cet appareil"
                      >
                        <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card label="Événements">
            <div className="pn-head">
              <div>
                <h2 className="pn-title">Ce qui me notifie</h2>
                <p className="pn-text">
                  Vos choix valent pour tous vos appareils. « Seulement mes dossiers » : uniquement les dossiers qui vous sont attribués, et
                  ceux qui n'ont pas encore de conseiller.
                </p>
              </div>
            </div>
            {groupPrefs(state.prefs).map((group) => (
              <section key={group.label} className="pn-group" aria-label={group.label}>
                <h3 className="pn-group-label">{group.label}</h3>
                <ul className="pn-prefs">
                  {group.items.map((p) => (
                    <PrefRow key={p.event} pref={p} busy={busy === p.event} onChange={(change) => changePref(p, change)} />
                  ))}
                </ul>
              </section>
            ))}
            <p className="pn-foot">Les notifications ne contiennent ni nom de client, ni coordonnées, ni montant : seulement la destination, le nombre de voyageurs et la référence du dossier.</p>
          </Card>

          {env !== "ios-install" && <IosHelp />}
        </>
      )}
    </Page>
  );
}

/** Carte « Cet appareil » : selon l'état du navigateur. */
function ThisDevice({ env, subscribed, busy, onEnable, onDisable, onTest, hasDevices }) {
  if (env === "ios-install") {
    return (
      <Card label="Cet appareil">
        <div className="pn-head">
          <div>
            <h2 className="pn-title">Sur iPhone : ajoutez d'abord le site à l'écran d'accueil</h2>
            <p className="pn-text">Safari n'envoie les notifications qu'aux sites ajoutés à l'écran d'accueil (iOS 16.4 et plus).</p>
          </div>
          <Badge cls="info">Étape préalable</Badge>
        </div>
        <Steps steps={IOS_INSTALL_STEPS} icon={Share} />
      </Card>
    );
  }
  if (env === "ios-old") {
    return (
      <Card label="Cet appareil">
        <h2 className="pn-title">Mettez à jour l'iPhone</h2>
        <p className="pn-text">Les notifications des sites web demandent iOS 16.4 ou plus récent (Réglages → Général → Mise à jour logicielle).</p>
      </Card>
    );
  }
  if (env === "unsupported") {
    return (
      <Card label="Cet appareil">
        <h2 className="pn-title">Ce navigateur ne reçoit pas les notifications</h2>
        <p className="pn-text">Utilisez Chrome, Edge, Firefox ou Samsung Internet sur Android et sur ordinateur, ou Safari sur iPhone (site ajouté à l'écran d'accueil).</p>
      </Card>
    );
  }
  if (env === "denied") {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    return (
      <Card label="Cet appareil">
        <div className="pn-head">
          <div>
            <h2 className="pn-title">Notifications bloquées par le navigateur</h2>
            <p className="pn-text">Elles ont été refusées pour ce site. Le dashboard ne peut pas redemander : réautorisez-les dans le navigateur.</p>
          </div>
          <Badge cls="danger">Bloquées</Badge>
        </div>
        <Steps steps={unblockSteps(browserOf(ua))} />
      </Card>
    );
  }
  return (
    <Card label="Cet appareil">
      <div className="pn-device-hero">
        <span className={`pn-hero-icon ${subscribed ? "on" : ""}`} aria-hidden="true">
          {subscribed ? <BellRing size={20} strokeWidth={1.8} /> : <BellOff size={20} strokeWidth={1.8} />}
        </span>
        <div className="pn-hero-text">
          <h2 className="pn-title">{subscribed ? "Activées sur cet appareil" : "Pas encore activées sur cet appareil"}</h2>
          <p className="pn-text">
            {subscribed
              ? "Vous recevez ici les événements choisis ci-dessous."
              : hasDevices
                ? "Vous les recevez déjà sur un autre appareil. Activez-les aussi ici si vous le souhaitez."
                : "Le navigateur va vous demander l'autorisation d'afficher des notifications."}
          </p>
        </div>
        <div className="pn-hero-actions">
          {subscribed ? (
            <>
              <button type="button" className="res-btn primary" onClick={onTest} disabled={!!busy}>
                <Send size={14} strokeWidth={1.8} aria-hidden="true" />
                {busy === "test" ? "Envoi…" : "Envoyer un test"}
              </button>
              <button type="button" className="res-btn" onClick={onDisable} disabled={!!busy}>
                {busy === "disable" ? "Désactivation…" : "Désactiver ici"}
              </button>
            </>
          ) : (
            <button type="button" className="res-btn primary" onClick={onEnable} disabled={!!busy}>
              <BellRing size={14} strokeWidth={1.8} aria-hidden="true" />
              {busy === "enable" ? "Activation…" : "Activer sur cet appareil"}
            </button>
          )}
        </div>
      </div>
    </Card>
  );
}

function Steps({ steps, icon: Icon }) {
  return (
    <ol className="pn-steps">
      {steps.map((s, i) => (
        <li key={s}>
          <span className="pn-step-n" aria-hidden="true">{i + 1}</span>
          <span>{s}{Icon && i === 1 && <Icon size={13} strokeWidth={2} className="pn-inline-icon" aria-hidden="true" />}</span>
        </li>
      ))}
    </ol>
  );
}

function PrefRow({ pref, busy, onChange }) {
  const soon = pref.status === "soon";
  const id = `pn-pref-${pref.event}`;
  return (
    <li className={`pn-pref ${soon ? "is-soon" : ""}`}>
      <div className="pn-pref-text">
        <label htmlFor={id} className="pn-pref-label">
          {pref.label}
          {soon && <Badge cls="muted">Bientôt</Badge>}
        </label>
        <span className="pn-pref-desc">{pref.description}</span>
        {pref.scoped && pref.enabled && !soon && (
          <label className="pn-mine">
            <input type="checkbox" checked={pref.scope === "mine"} disabled={busy} onChange={(e) => onChange({ scope: e.target.checked ? "mine" : "all" })} />
            Seulement mes dossiers
          </label>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={!!pref.enabled}
        className="pn-switch"
        disabled={busy}
        onClick={() => onChange({ enabled: !pref.enabled })}
        title={soon ? "Sera envoyé dès que le module Réseaux le déclenchera" : undefined}
      >
        <span className="pn-switch-knob" aria-hidden="true" />
        <span className="sr-only">{pref.enabled ? "Activé" : "Désactivé"}</span>
      </button>
    </li>
  );
}

function IosHelp() {
  return (
    <details className="pn-help ops-card">
      <summary>
        <Smartphone size={15} strokeWidth={1.8} aria-hidden="true" />
        Sur iPhone ou iPad : comment activer les notifications
      </summary>
      <p className="pn-text">Safari ne les envoie qu'aux sites ajoutés à l'écran d'accueil, à partir d'iOS 16.4 :</p>
      <Steps steps={IOS_INSTALL_STEPS} icon={Share} />
    </details>
  );
}
