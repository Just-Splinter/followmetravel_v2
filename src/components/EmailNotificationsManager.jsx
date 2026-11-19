import { useEffect, useMemo, useState } from "react";
import { useTravelData } from "../context/TravelDataContext";
import db, { Collections } from "../services/database";
import {
  EMAIL_TRIGGERS,
  emailSettingsFromPackages,
  emailSettingsDocumentAttrs,
  triggerConfig,
  hasDefaultTemplate,
} from "../services/emailSettings";

const AUDIENCE_LABEL = { client: "Client", admin: "Agence" };

/** Dashboard — Notifications tab: which reservation events send a template email, and with which template. */
export default function EmailNotificationsManager() {
  const { packages, packageActions } = useTravelData();
  const existing = useMemo(() => emailSettingsFromPackages(packages), [packages]);

  const [triggers, setTriggers] = useState({});
  const [adminEmails, setAdminEmails] = useState("");
  // Dernière version enregistrée : base du compteur de modifications et de « Annuler ».
  const [initial, setInitial] = useState({ triggers: {}, adminEmails: "" });
  const [templates, setTemplates] = useState([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  // Seed local state once the singleton doc is known — mirrors
  // ContactImagesManager's approach (useState(() => ...) can't be used here
  // since `existing` isn't known until the products fetch resolves).
  const [seededId, setSeededId] = useState(null);
  if (existing && existing.$id !== seededId) {
    setSeededId(existing.$id);
    setTriggers(existing.triggers || {});
    setAdminEmails(existing.adminEmails || "");
    setInitial({ triggers: existing.triggers || {}, adminEmails: existing.adminEmails || "" });
  }

  // Templates live outside TravelDataContext (a separate collection, and
  // MailProvider isn't mounted on this route) — fetched directly here.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await db.listAll(Collections.EMAIL_TEMPLATES);
        if (!cancelled) setTemplates(res.documents ?? res);
      } catch (e) {
        if (!cancelled) setErr(e?.message || String(e));
      } finally {
        if (!cancelled) setLoadingTemplates(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const setTrigger = (key, patch) =>
    setTriggers((prev) => ({ ...prev, [key]: { ...triggerConfig({ triggers: prev }, key), ...patch } }));

  const save = async () => {
    const incomplete = EMAIL_TRIGGERS.filter((t) => triggers[t.key]?.enabled && !triggers[t.key]?.templateId && !hasDefaultTemplate(t.key));
    if (incomplete.length > 0) {
      setErr(`Choisissez un template pour : ${incomplete.map((t) => t.label).join(", ")}`);
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const attrs = emailSettingsDocumentAttrs({ triggers, adminEmails });
      if (existing?.$id) await packageActions.update(existing.$id, attrs);
      else await packageActions.create(attrs);
      setInitial({ triggers, adminEmails });
    } catch (e) {
      setErr(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const hasAdminTrigger = EMAIL_TRIGGERS.some((t) => t.audience === "admin");

  // Déclencheurs modifiés (activation ou template) + adresse(s) de l'agence.
  const sameTrigger = (a, b) => !!a.enabled === !!b.enabled && (a.templateId || "") === (b.templateId || "");
  const dirtyCount =
    EMAIL_TRIGGERS.filter((t) => !sameTrigger(triggerConfig({ triggers }, t.key), triggerConfig(initial, t.key))).length +
    (adminEmails !== initial.adminEmails ? 1 : 0);
  const cancel = () => {
    setErr(null);
    setTriggers(initial.triggers);
    setAdminEmails(initial.adminEmails);
  };

  return (
    <div className="cms-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          <h2 className="cms-section-title">Notifications email</h2>
          <p className="cms-section-desc">
            Pour chaque événement, choisissez s'il déclenche un envoi automatique et quel template de Mail Manager utiliser.
          </p>
        </div>
        <div className="cms-section-actions">
          {dirtyCount > 0 && (
            <span className="cms-dirty">
              {dirtyCount} modification{dirtyCount > 1 ? "s" : ""} non enregistrée{dirtyCount > 1 ? "s" : ""}
            </span>
          )}
          <button className="em-btn-secondary" onClick={cancel} disabled={saving || dirtyCount === 0}>Annuler</button>
          <button className="em-primary-btn" onClick={save} disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </div>
      {err && <p className="cms-status-bar error" style={{ margin: 0 }}>{err}</p>}

      {hasAdminTrigger && (
        <section className="cms-card">
          <div className="cms-card-head">
            <h3 className="cms-card-title">Destinataires côté agence</h3>
          </div>
          <div className="cms-card-body">
            <label className="cms-field" htmlFor="notif-admin-emails" style={{ maxWidth: 420 }}>
              <span className="cms-field-label">Email(s) de l'agence</span>
              <input
                id="notif-admin-emails"
                className="cms-input"
                value={adminEmails}
                onChange={(e) => setAdminEmails(e.target.value)}
                placeholder="reservations@followmetravel.ma"
              />
              <span className="cms-help">Reçoivent les notifications « Agence ». Séparés par des virgules.</span>
            </label>
          </div>
        </section>
      )}

      <section className="cms-card">
        <div className="cms-card-head">
          <h3 className="cms-card-title">Événements</h3>
          <span className="cms-card-meta">
            {EMAIL_TRIGGERS.filter((t) => triggerConfig({ triggers }, t.key).enabled).length} sur {EMAIL_TRIGGERS.length} activés
          </span>
        </div>
        <div className="cms-notif-list">
          {EMAIL_TRIGGERS.map((trig) => {
            const cfg = triggerConfig({ triggers }, trig.key);
            return (
              <div key={trig.key} className="cms-notif-row">
                <label className="cms-notif-toggle">
                  <input
                    type="checkbox"
                    aria-label={`Activer : ${trig.label}`}
                    checked={!!cfg.enabled}
                    onChange={(e) => setTrigger(trig.key, { enabled: e.target.checked })}
                  />
                  <span className="cms-notif-switch" aria-hidden="true" />
                </label>

                <div className="cms-notif-info">
                  <div className="cms-notif-title">
                    {trig.label}
                    <span className={`cms-pill ${trig.audience === "admin" ? "brand" : "info"}`}>{AUDIENCE_LABEL[trig.audience]}</span>
                  </div>
                  <div className="cms-notif-hint">{trig.hint}</div>
                </div>

                <select
                  className="em-select cms-notif-select"
                  aria-label={`Template pour : ${trig.label}`}
                  value={cfg.templateId || ""}
                  disabled={!cfg.enabled || loadingTemplates}
                  onChange={(e) => setTrigger(trig.key, { templateId: e.target.value })}
                >
                  <option value="">{loadingTemplates ? "Chargement…" : hasDefaultTemplate(trig.key) ? "Modèle par défaut" : "Choisir un template"}</option>
                  {templates.map((tpl) => (
                    <option key={tpl.$id} value={tpl.$id}>{tpl.name || "Sans nom"}</option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
        {!loadingTemplates && templates.length === 0 && (
          <p className="cms-help" style={{ padding: "0 16px 14px" }}>
            Aucun template disponible — créez-en un dans Mail Manager avant d'activer une notification.
          </p>
        )}
      </section>
    </div>
  );
}
