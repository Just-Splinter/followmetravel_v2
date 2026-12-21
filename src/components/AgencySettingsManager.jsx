import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { listUsers } from "../services/operations";
import { confirmMatches, getLaunchNoticePreview, launchProgress, sendLaunchNotice } from "../services/launchNotice";
import { useTravelData } from "../context/TravelDataContext";
import { useAuth } from "../context/AuthContext";
import { isAdmin } from "../services/roles";
import { DEFAULT_AGENCY, DEFAULT_OPENING_HOURS, DEFAULT_TRUST_BADGES, isLegacyTrustBadges, agencyDocumentAttrs, agencyFromPackages, agencyStats, cancellationLines, weeklyOpenMinutes, whatsappLink } from "../services/agency";
import RequiredDocsEditor from "./RequiredDocsEditor";

/** Téléphones / badges saisis en texte (virgules, lignes) ou déjà en tableau. */
const toList = (value, sep) =>
  (Array.isArray(value) ? value : String(value || "").split(sep)).map((v) => v.trim()).filter(Boolean);

// Valeur comparable d'un champ, pour compter les modifications non enregistrées.
const comparable = (key, value) => {
  if (key === "phones" || key === "advisorPhones") return JSON.stringify(toList(value, ","));
  if (key === "trustBadges") return JSON.stringify(toList(value, "\n"));
  return JSON.stringify(value ?? "");
};

function Field({ label, help, wide, missing, children }) {
  return (
    <label className={`cms-field${wide ? " wide" : ""}${missing ? " is-missing" : ""}`}>
      <span className="cms-field-label">{label}</span>
      {children}
      {help && <span className="cms-help">{help}</span>}
    </label>
  );
}

function Card({ title, desc, aside, children }) {
  return (
    <section className="cms-card">
      <div className="cms-card-head">
        <div style={{ minWidth: 0, flex: "1 1 240px" }}>
          <h3 className="cms-card-title">{title}</h3>
          {desc && <p className="cms-card-desc">{desc}</p>}
        </div>
        {aside}
      </div>
      <div className="cms-card-body">{children}</div>
    </section>
  );
}

function StatsPreview({ stats }) {
  const items = [
    stats.years && `${stats.years} ans d'activité`,
    stats.travelers && `${stats.travelers.toLocaleString("fr-FR")} voyageurs accompagnés`,
    stats.destinations && `${stats.destinations} destinations`,
    stats.rating && `${stats.rating.toLocaleString("fr-FR")}/5 sur Google${stats.reviews ? ` (${stats.reviews} avis)` : ""}`,
  ].filter(Boolean);
  return (
    <p className="cms-help" style={{ marginTop: 12 }}>
      Aperçu : {items.length ? items.join(" · ") : "aucun chiffre — le bandeau est masqué sur le site."}
    </p>
  );
}

/** Aperçu du pied de page du site public, à partir des valeurs du formulaire. */
function FooterPreview({ form }) {
  const phones = toList(form.phones, ",");
  const city = String(form.city || "").trim();
  return (
    <section className="cms-card">
      <div className="cms-card-head">
        <h3 className="cms-card-title">Aperçu — pied de page</h3>
      </div>
      <div style={{ paddingTop: 16 }}>
        <div className="cms-footer-preview">
          <div className="cms-footer-preview-name">{form.tradeName || "Nom commercial"}</div>
          {phones.map((p) => <div key={p} className="cms-footer-preview-strong">{p}</div>)}
          {form.email && <div className="cms-footer-preview-strong">{form.email}</div>}
          <div className="cms-footer-preview-bottom">
            <div>
              © {new Date().getFullYear()} {form.tradeName || "—"}
              {form.licenceNumber ? ` · Licence n° ${form.licenceNumber}` : ""}
            </div>
            <div className={city ? "" : "is-placeholder"}>{city ? `${city}, Maroc` : "Maroc (ville non renseignée)"}</div>
          </div>
        </div>
      </div>
      <p className="cms-help">Un champ vide est masqué sur le site plutôt qu'affiché vide.</p>
    </section>
  );
}

/**
 * « Prévenir les inscrits » : e-mail « Le site est en ligne » aux visiteurs inscrits sur la page
 * d'attente. Envoi en tâche de fond côté API (un e-mail toutes les quelques secondes) ; l'aperçu
 * est relu toutes les 3 s tant que l'envoi tourne.
 */
function LaunchNoticeCard() {
  const [preview, setPreview] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState(null);
  const [started, setStarted] = useState(null);

  const load = useCallback(() => getLaunchNoticePreview().then((p) => { setPreview(p); setLoadErr(null); }).catch((e) => setLoadErr(e?.message || String(e))), []);
  useEffect(() => { load(); }, [load]);
  const running = !!preview?.running;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [running, load]);

  const n = preview?.recipients || 0;
  const send = async () => {
    setSending(true);
    setSendErr(null);
    try {
      const r = await sendLaunchNotice();
      setStarted(r?.queued ?? 0);
      setConfirming(false);
      setTyped("");
      await load();
    } catch (e) {
      setSendErr(e?.message || String(e));
    } finally {
      setSending(false);
    }
  };

  const blocked = !preview || running || n === 0 || preview.comingSoon || !preview.template?.enabled || !preview.smtpConfigured;
  return (
    <Card
      title="Prévenir les inscrits"
      desc="Envoie l'e-mail « Le site est en ligne » aux visiteurs qui ont laissé leur adresse sur la page d'attente. Chaque adresse ne le reçoit qu'une fois, avec un lien pour se désinscrire."
      aside={running ? <span className="cms-pill warn">Envoi en cours</span> : null}
    >
      {loadErr && <p className="cms-status-bar error">{loadErr}</p>}
      {!preview && !loadErr && <p className="cms-help">Chargement…</p>}
      {preview && (
        <>
          <div className="cms-grid">
            <div>
              <span className="cms-field-label">À prévenir</span>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{n.toLocaleString("fr-FR")}</div>
              {preview.sample?.length > 0 && <span className="cms-help">{preview.sample.join(", ")}{n > preview.sample.length ? "…" : ""}</span>}
            </div>
            <div>
              <span className="cms-field-label">Déjà prévenus</span>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{(preview.alreadyNotified || 0).toLocaleString("fr-FR")}</div>
              {preview.errors > 0 && <span className="cms-help" style={{ color: "var(--adm-danger-fg)" }}>{preview.errors} échec{preview.errors > 1 ? "s" : ""} : renvoyé{preview.errors > 1 ? "s" : ""} au prochain envoi</span>}
            </div>
          </div>

          {preview.comingSoon && (
            <p className="cms-help" role="alert" style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--adm-warning-bg)", color: "var(--adm-warning-fg)" }}>
              Le site est encore fermé : ouvrez-le avant de prévenir les inscrits (page « Bientôt en ligne » désactivée, puis Enregistrer).
            </p>
          )}
          {!preview.smtpConfigured && <p className="cms-status-bar error" style={{ marginTop: 12 }}>Envoi d'e-mails non configuré sur le serveur.</p>}
          {!preview.template?.enabled && <p className="cms-status-bar error" style={{ marginTop: 12 }}>L'e-mail « Le site est en ligne » est désactivé dans Paramètres → Notifications.</p>}
          {preview.includesTestAccounts && <p className="cms-help" style={{ marginTop: 12 }}>Recette : les comptes de test sont inclus.</p>}

          <p className="cms-help" style={{ marginTop: 12 }}>
            E-mail : « {preview.subject} »{preview.template?.fromName ? `, de ${preview.template.fromName}` : ""}, un envoi toutes les {preview.intervalSeconds} s.{" "}
            <Link to={preview.template?.editPath || "/console/emails"}>Modifier l'e-mail</Link>
          </p>

          {running && <p className="cms-status-bar info" aria-live="polite" style={{ marginTop: 12 }}>Envoi en cours : {launchProgress(preview)}.</p>}
          {!running && started !== null && <p className="cms-status-bar ok" aria-live="polite" style={{ marginTop: 12 }}>{started ? `Envoi terminé : ${launchProgress(preview)}.` : "Aucun inscrit à prévenir."}</p>}
          {preview.errorSample?.length > 0 && !running && (
            <ul className="cms-help" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {preview.errorSample.map((e) => <li key={e.email + e.message}>{e.email} : {e.message}</li>)}
            </ul>
          )}
          {sendErr && <p className="cms-status-bar error" style={{ marginTop: 12 }}>{sendErr}</p>}

          {!confirming ? (
            <div style={{ marginTop: 14 }}>
              <button type="button" className="em-primary-btn" disabled={blocked} onClick={() => { setConfirming(true); setSendErr(null); }}>
                Prévenir {n.toLocaleString("fr-FR")} inscrit{n > 1 ? "s" : ""}
              </button>
            </div>
          ) : (
            <div style={{ marginTop: 14, display: "grid", gap: 8, maxWidth: 420 }}>
              <label className="cms-field">
                <span className="cms-field-label">Pour confirmer, tapez le nombre d'inscrits ({n.toLocaleString("fr-FR")})</span>
                <input className="cms-input" inputMode="numeric" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && confirmMatches(typed, n) && !sending) send(); }} />
                <span className="cms-help">L'envoi part aussitôt et ne peut pas être annulé.</span>
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="em-primary-btn" disabled={sending || blocked || !confirmMatches(typed, n)} onClick={send}>
                  {sending ? "Lancement…" : `Envoyer à ${n.toLocaleString("fr-FR")} inscrit${n > 1 ? "s" : ""}`}
                </button>
                <button type="button" className="em-btn-secondary" disabled={sending} onClick={() => { setConfirming(false); setTyped(""); }}>Annuler</button>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// Lundi d'abord ; clés de l'API (api/src/booking/opening-hours.ts).
const WEEK = [["mon", "Lundi"], ["tue", "Mardi"], ["wed", "Mercredi"], ["thu", "Jeudi"], ["fri", "Vendredi"], ["sat", "Samedi"], ["sun", "Dimanche"]];

/** Horaires d'ouverture par jour (plusieurs plages possibles) : base des délais du parcours de réservation. */
function OpeningHoursEditor({ value, onChange }) {
  const hours = { ...DEFAULT_OPENING_HOURS, ...(value || {}) };
  const setDay = (d, ranges) => onChange({ ...hours, [d]: ranges });
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {WEEK.map(([d, label]) => {
        const ranges = hours[d] || [];
        return (
          <div key={d} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <label htmlFor={`oh-${d}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 120, fontWeight: 600, fontSize: 13.5 }}>
              <input id={`oh-${d}`} type="checkbox" checked={ranges.length > 0} onChange={(e) => setDay(d, e.target.checked ? [{ from: "09:00", to: "19:00" }] : [])} />
              {label}
            </label>
            {ranges.length === 0 && <span className="cms-help" style={{ margin: 0 }}>Fermé</span>}
            {ranges.map((r, i) => (
              <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <input className="cms-input cms-input-sm" type="time" aria-label={`${label} — ouverture ${i + 1}`} value={r.from} onChange={(e) => setDay(d, ranges.map((x, n) => (n === i ? { ...x, from: e.target.value } : x)))} />
                <span aria-hidden="true">–</span>
                <input className="cms-input cms-input-sm" type="time" aria-label={`${label} — fermeture ${i + 1}`} value={r.to} onChange={(e) => setDay(d, ranges.map((x, n) => (n === i ? { ...x, to: e.target.value } : x)))} />
                {ranges.length > 1 && <button type="button" className="em-btn-secondary cms-btn-sm" aria-label={`Retirer la plage ${i + 1} du ${label.toLowerCase()}`} onClick={() => setDay(d, ranges.filter((_, n) => n !== i))}>Retirer</button>}
              </span>
            ))}
            {ranges.length > 0 && ranges.length < 3 && (
              <button type="button" className="em-btn-secondary cms-btn-sm" onClick={() => setDay(d, [...ranges, { from: "14:00", to: "18:00" }])}>Ajouter une plage</button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Jours fermés (fêtes) : dates ISO. */
function ClosedDaysEditor({ value, onChange }) {
  const days = [...new Set(Array.isArray(value) ? value : [])].sort();
  const fmt = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <input className="cms-input" type="date" aria-label="Ajouter un jour fermé" value="" onChange={(e) => e.target.value && onChange([...days, e.target.value].sort())} style={{ maxWidth: 220 }} />
      {days.length > 0 && (
        <ul style={{ display: "flex", flexWrap: "wrap", gap: 6, listStyle: "none", padding: 0, margin: 0 }}>
          {days.map((d) => (
            <li key={d} className="cms-pill" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              {fmt(d)}
              <button type="button" aria-label={`Retirer le ${fmt(d)}`} onClick={() => onChange(days.filter((x) => x !== d))} style={{ border: 0, background: "none", cursor: "pointer" }}>×</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Onglets de la fiche agence (un bloc affiché à la fois).
const TABS = [
  { id: "coords", label: "Coordonnées" },
  { id: "launch", label: "Lancement" },
  { id: "legal", label: "Mentions légales" },
  { id: "payment", label: "Paiement & relances" },
  { id: "booking", label: "Réservation en ligne" },
  { id: "cancel", label: "Annulation" },
  { id: "travelers", label: "Voyageurs" },
  { id: "stats", label: "Chiffres" },
  { id: "cgv", label: "Confiance & CGV" },
  { id: "mobile", label: "Application mobile" },
];

/**
 * Dashboard — Paramètres → Agence : coordonnées, mentions légales (factures,
 * contrats), WhatsApp, politique de paiement / relances, annulation, CGV.
 */
export default function AgencySettingsManager({ tabs: only = null } = {}) {
  // Panneaux de la Console : fiche agence, réservation et paiement, application mobile.
  const tabs = only ? TABS.filter((t) => only.includes(t.id)) : TABS;
  const { packages, packageActions } = useTravelData();
  const { user } = useAuth();
  const existing = useMemo(() => agencyFromPackages(packages), [packages]);
  // Dernière version enregistrée : base du compteur de modifications et de « Annuler ».
  const [initial, setInitial] = useState(() => ({ ...DEFAULT_AGENCY, ...existing }));
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState(tabs[0].id);

  const dirtyCount = useMemo(() => {
    const keys = new Set([...Object.keys(initial), ...Object.keys(form)]);
    let n = 0;
    keys.forEach((k) => { if (comparable(k, form[k]) !== comparable(k, initial[k])) n += 1; });
    return n;
  }, [form, initial]);

  const set = (key, value) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const text = (key, props = {}) => <input className="cms-input" value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)} {...props} />;
  const num = (key, props = {}) => (
    <input className="cms-input" type="number" min="0" value={form[key] ?? ""} onChange={(e) => set(key, e.target.value === "" ? "" : Number(e.target.value))} {...props} />
  );
  const area = (key, props = {}) => (
    <textarea className="cms-input cms-textarea" value={form[key] || ""} onChange={(e) => set(key, e.target.value)} {...props} />
  );

  // Équipe (objectifs mensuels par membre), chargée à l'ouverture de l'onglet « Application mobile ».
  const [team, setTeam] = useState([]);
  useEffect(() => {
    if (tab !== "mobile" || team.length) return;
    listUsers().then((r) => setTeam((r?.users || []).filter((u) => u.status && (u.roles || []).some((x) => x === "agent" || x === "admin")))).catch(() => {});
  }, [tab, team.length]);
  const ceiling = { ...DEFAULT_AGENCY.discountCeilingPercent, ...(form.discountCeilingPercent || {}) };
  const targets = { agency: form.monthlyTargets?.agency ?? null, users: { ...(form.monthlyTargets?.users || {}) } };
  const numOrNull = (v) => (v === "" || v === null || v === undefined ? null : Math.max(0, Number(v) || 0));
  const setTarget = (userId, value) => {
    const users = { ...targets.users };
    const n = numOrNull(value);
    if (n === null) delete users[userId];
    else users[userId] = n;
    set("monthlyTargets", { ...targets, users });
  };

  const tiers = form.cancellationPolicy?.length ? form.cancellationPolicy : DEFAULT_AGENCY.cancellationPolicy;
  const setTier = (i, key, value) => set("cancellationPolicy", tiers.map((t, n) => (n === i ? { ...t, [key]: Number(value) || 0 } : t)));

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const $id = form.$id;
      const info = Object.fromEntries(Object.entries(form).filter(([k]) => k !== "$id" && k !== "kind"));
      const attrs = agencyDocumentAttrs({
        ...info,
        phones: toList(info.phones, ","),
        advisorPhones: toList(info.advisorPhones, ","),
        trustBadges: toList(info.trustBadges, "\n"),
      });
      if ($id) await packageActions.update($id, attrs);
      else await packageActions.create(attrs);
      setInitial(form);
      setSaved(true);
    } catch (e) {
      setErr(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setErr(null);
    setForm(initial);
  };

  const wa = whatsappLink(form, "Bonjour, test du lien WhatsApp du site.");
  const cityMissing = !String(form.city || "").trim();

  return (
    <div className="cms-section">
      <div className="cms-section-head">
        <div className="cms-section-text">
          {/* Panneau de la Console : le titre de la page suffit. */}
          {!only && <h2 className="cms-section-title">Fiche agence</h2>}
          <p className="cms-section-desc">
            Utilisée partout : bouton WhatsApp et pied de page du site, page CGV, devis, contrats, factures, vouchers, échéanciers et relances de paiement.
          </p>
        </div>
        <div className="cms-section-actions">
          {dirtyCount > 0 && (
            <span className="cms-dirty">
              {dirtyCount} modification{dirtyCount > 1 ? "s" : ""} non enregistrée{dirtyCount > 1 ? "s" : ""}
            </span>
          )}
          {saved && dirtyCount === 0 && <span className="cms-saved">Fiche agence enregistrée</span>}
          <button className="em-btn-secondary" onClick={cancel} disabled={saving || dirtyCount === 0}>Annuler</button>
          <button className="em-primary-btn" onClick={save} disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
      </div>
      {err && <p className="cms-status-bar error" style={{ margin: 0 }}>{err}</p>}

      {tabs.length > 1 && (
      <div className="cms-tabs" role="tablist" aria-label="Rubriques de la fiche agence">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`agency-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="agency-panel"
            className={`cms-tab${tab === t.id ? " active" : ""}`}
            onClick={(e) => { setTab(t.id); e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }}
          >
            {t.label}
            {t.id === "coords" && cityMissing && <span className="cms-tab-dot" title="Ville manquante" aria-label="(ville manquante)" />}
            {t.id === "launch" && form.comingSoon && <span className="cms-tab-dot" title="Site fermé au public" aria-label="(site fermé au public)" />}
          </button>
        ))}
      </div>
      )}

      <div className="cms-agency-layout" id="agency-panel" role="tabpanel" aria-labelledby={`agency-tab-${tab}`}>
        <div className="cms-agency-main">
          {tab === "coords" && (
          <Card title="Coordonnées" aside={cityMissing && <span className="cms-card-warn">Ville manquante</span>}>
            <div className="cms-grid">
              <Field label="Nom commercial">{text("tradeName")}</Field>
              <Field label="Raison sociale">{text("legalName", { placeholder: "ASFARI VOYAGE SARL" })}</Field>
              <Field label="Adresse">{text("address")}</Field>
              <Field label="Ville" missing={cityMissing} help="Affichée dans le pied de page du site.">{text("city", { placeholder: "Ex. Casablanca" })}</Field>
              <Field label="Téléphones" help="Séparés par des virgules.">
                <input className="cms-input" value={Array.isArray(form.phones) ? form.phones.join(", ") : form.phones || ""} onChange={(e) => set("phones", e.target.value)} />
              </Field>
              <Field label="Numéros des conseillers" help="Encart « Besoin d'aide ? » des fiches voyage, séparés par des virgules. Vide : les téléphones ci-dessus.">
                <input className="cms-input" value={Array.isArray(form.advisorPhones) ? form.advisorPhones.join(", ") : form.advisorPhones || ""} placeholder="07 15 17 14 05, 06 64 58 64 25" onChange={(e) => set("advisorPhones", e.target.value)} />
              </Field>
              <Field
                label="WhatsApp (avec indicatif)"
                help={wa ? <>Utilisé par le bouton WhatsApp · <a href={wa} target="_blank" rel="noreferrer">Tester le lien</a></> : "Utilisé par le bouton WhatsApp."}
              >
                {text("whatsapp", { placeholder: "+212 6 64 58 64 25" })}
              </Field>
              <Field label="Email">{text("email")}</Field>
              <Field label="Site web">{text("website")}</Field>
            </div>
          </Card>)}

          {tab === "launch" && (
          <Card
            title="Lancement du site"
            desc="Avant l'ouverture, les visiteurs ne voient qu'une page « Bientôt en ligne » (compte à rebours, inscription, contacts). L'équipe connectée voit le site complet ; pour le montrer à un testeur sans compte, ajoutez ?apercu à l'adresse du site."
            aside={form.comingSoon && <span className="cms-pill warn">Site fermé au public</span>}
          >
            <div className="cms-grid">
              <Field label="Page « Bientôt en ligne »">
                <select className="cms-input" value={form.comingSoon ? "1" : "0"} onChange={(e) => set("comingSoon", e.target.value === "1")}>
                  <option value="0">Désactivée — site ouvert au public</option>
                  <option value="1">Activée — les visiteurs voient la page d'attente</option>
                </select>
              </Field>
              <Field label="Date de lancement" help="Compte à rebours, optionnel.">{text("launchDate", { type: "date" })}</Field>
              <Field label="Titre" help="Vide : « Le voyage commence bientôt. »" wide>{text("comingSoonTitle", { placeholder: "Le voyage commence bientôt." })}</Field>
              <Field label="Message" help="Vide : texte par défaut, traduit EN / AR." wide>{area("comingSoonMessage", { style: { minHeight: 60 } })}</Field>
            </div>
            <p className="cms-help" style={{ marginTop: 12 }}>
              {form.comingSoon ? "Le site public est fermé aux visiteurs tant que cette option est activée. " : ""}
              <a href="/?attente" target="_blank" rel="noreferrer">Aperçu de la page d'attente</a>
              {" · "}
              <a href="/?apercu" target="_blank" rel="noreferrer">Revenir au site complet</a>
            </p>
          </Card>)}
          {tab === "launch" && isAdmin(user) && <LaunchNoticeCard />}

          {tab === "legal" && (
          <Card title="Mentions légales" desc="Obligatoires sur les factures et contrats. Elles apparaissent en pied de page de chaque document PDF.">
            <div className="cms-grid">
              <Field label="N° de licence d'agence de voyages">{text("licenceNumber")}</Field>
              <Field label="ICE">{text("ice")}</Field>
              <Field label="Registre de commerce (RC)">{text("rc")}</Field>
              <Field label="Identifiant fiscal (IF)">{text("taxId")}</Field>
              <Field label="Patente">{text("patente")}</Field>
              <Field label="Capital social">{text("capital", { placeholder: "100 000 DH" })}</Field>
              <Field label="Banque">{text("bankName")}</Field>
              <Field label="RIB" help="Pour les virements clients.">{text("rib")}</Field>
              <Field label="Mention fiscale en bas de facture" wide>{area("invoiceMention", { style: { minHeight: 60 }, placeholder: "À faire valider par votre comptable" })}</Field>
            </div>
          </Card>)}

          {tab === "payment" && (
          <Card
            title="Paiement & relances"
            desc={`Échéancier par défaut : acompte ${form.depositPercent || 0} % sous ${form.depositDueDays || 0} jours, solde ${form.balanceDaysBeforeDeparture || 0} jours avant le départ (modifiable dossier par dossier). Rappel ${form.reminderDaysBefore || 0} jours avant chaque échéance, puis en cas de retard tous les ${form.overdueReminderEveryDays || 0} jours (${form.maxOverdueReminders || 0} relances au plus).`}
          >
            <div className="cms-grid">
              <Field label="Acompte (%)">{num("depositPercent", { max: 100 })}</Field>
              <Field label="Acompte à régler sous (jours)">{num("depositDueDays")}</Field>
              <Field label="Solde exigé avant le départ (jours)">{num("balanceDaysBeforeDeparture")}</Field>
              <Field label="Rappel avant échéance (jours)">{num("reminderDaysBefore")}</Field>
              <Field label="Relance en retard tous les (jours)">{num("overdueReminderEveryDays", { min: 1 })}</Field>
              <Field label="Nombre max. de relances de retard">{num("maxOverdueReminders")}</Field>
            </div>
          </Card>)}

          {tab === "booking" && (
          <>
          <Card
            title="Délais du parcours de réservation"
            desc={`Les délais courent seulement pendant les horaires d'ouverture (${Math.round(weeklyOpenMinutes(form.openingHours) / 60)} h par semaine) : rien n'expire la nuit ni un jour fermé. Le client voit toujours une date et une heure précises.`}
          >
            <div className="cms-grid">
              <Field label="Délai d'acceptation de l'offre (h d'ouverture)" help="Défaut 2 h, modifiable à l'envoi de chaque offre.">{num("offerAcceptHours", { min: 1 })}</Field>
              <Field label="Délai de paiement de l'acompte (h d'ouverture)" help="Défaut 28 h, après acceptation de l'offre.">{num("paymentDelayHours", { min: 1 })}</Field>
              <Field label="Alerte équipe si non traitée après (h)" help="Notification et e-mail au gérant. Défaut 2 h.">{num("reviewAlertHours", { min: 1 })}</Field>
              <Field label="Solde exigé avant le départ (jours)" help="Défaut 15. Un voyage peut avoir le sien.">{num("balanceDaysBeforeDeparture")}</Field>
            </div>
          </Card>
          <Card
            title="Relance d'abandon"
            desc="Si un visiteur commence une pré-réservation (e-mail saisi) sans l'envoyer, un unique e-mail de rappel part après le délai, avec un lien pour reprendre. Modèle : Console › E-mails › « Pré-réservation non terminée »."
          >
            <div className="cms-grid">
              <Field label="Relance d'abandon">
                <select className="cms-input" value={form.abandonedRecovery === false ? "0" : "1"} onChange={(e) => set("abandonedRecovery", e.target.value === "1")}>
                  <option value="1">Activée</option>
                  <option value="0">Désactivée</option>
                </select>
              </Field>
              <Field label="Délai avant la relance (h d'ouverture)" help="Défaut 2 h. Le compte repart tant que le visiteur modifie sa demande.">
                {num("abandonedRecoveryHours", { min: 1 })}
              </Field>
            </div>
          </Card>
          <Card title="Horaires d'ouverture" desc="Plages par jour de semaine. Exemple : une offre de 2 h envoyée à 18 h 30 expire le lendemain à 10 h 30.">
            <OpeningHoursEditor value={form.openingHours} onChange={(v) => set("openingHours", v)} />
          </Card>
          <Card title="Jours fermés" desc="Fêtes et fermetures exceptionnelles : aucun délai ne court ces jours-là.">
            <ClosedDaysEditor value={form.closedDays} onChange={(v) => set("closedDays", v)} />
          </Card>
          <Card title="Modalités de paiement" desc="Envoyées automatiquement quand le client accepte l'offre, et affichées dans son dossier.">
            <Field label="Texte envoyé au client" wide help="RIB, adresse et horaires de l'agence, Wafacash / Cash Plus…">
              {area("paymentInstructions", { style: { minHeight: 140 }, placeholder: "Virement : RIB …\nÀ l'agence : adresse, du lundi au samedi de 9 h à 19 h\nWafacash / Cash Plus : au nom de …" })}
            </Field>
          </Card>
          <Card title="Bébés, enfants et pièces exigées">
            <div className="cms-grid">
              <Field label="Bébé : moins de (ans)" help="Sans lit.">{num("infantMaxAge", { min: 0, max: 5 })}</Field>
              <Field label="Tarif bébé (DH)" help="0 = gratuit.">{num("infantPrice")}</Field>
              <Field label="Enfant avec son propre lit : à partir de (ans)" help="Lit d'appoint dans la chambre des parents (Double + lit enfant), au tarif de sa colonne enfant, sinon au prix de la chambre. Plus jeune, il partage le lit des parents au tarif enfant. 0 = selon les colonnes enfant du voyage.">
                {num("childBedFromAge", { max: 17 })}
              </Field>
              <Field label="Lit bébé">
                <select className="cms-input" value={form.cotPolicy || "on_request"} onChange={(e) => set("cotPolicy", e.target.value)}>
                  <option value="on_request">Sur demande, sans supplément (case à cocher)</option>
                  <option value="provided">Fourni d'office</option>
                  <option value="none">Non proposé</option>
                </select>
              </Field>
              <Field label="Suite familiale" help="Hors packages : l'équipe étudie la demande et propose un prix.">
                <select className="cms-input" value={form.familySuiteOnRequest === false ? "0" : "1"} onChange={(e) => set("familySuiteOnRequest", e.target.value === "1")}>
                  <option value="1">Proposée sur demande</option>
                  <option value="0">Non proposée</option>
                </select>
              </Field>
            </div>
            <div style={{ marginTop: 12 }}>
              <span className="cms-field-label">Pièces exigées par défaut, pour chaque voyageur</span>
              <RequiredDocsEditor idPrefix="agency-docs" value={form.requiredDocumentsDefault} onChange={(v) => set("requiredDocumentsDefault", v)} />
              <span className="cms-help">Chaque voyage peut définir sa propre liste. Omra : passeport, photo, vaccin contre la méningite.</span>
            </div>
          </Card>
          </>)}

          {tab === "cancel" && (
          <Card
            title="Conditions d'annulation (par défaut)"
            desc="Frais retenus selon le délai avant le départ. Un package peut avoir ses propres conditions (éditeur de package)."
            aside={
              <button className="em-btn-secondary cms-btn-sm" onClick={() => set("cancellationPolicy", [...tiers, { daysBefore: 0, feePercent: 100 }])}>
                Ajouter un palier
              </button>
            }
          >
            {tiers.map((t, i) => (
              <div key={i} className="cms-tier">
                <span>À partir de</span>
                <input className="cms-input cms-input-sm" type="number" min="0" aria-label="Jours avant le départ" value={t.daysBefore} onChange={(e) => setTier(i, "daysBefore", e.target.value)} />
                <span>jours avant : frais de</span>
                <input className="cms-input cms-input-sm" type="number" min="0" max="100" aria-label="Frais en %" value={t.feePercent} onChange={(e) => setTier(i, "feePercent", e.target.value)} />
                <span>%</span>
                <button className="em-btn-secondary cms-btn-sm" style={{ marginLeft: "auto" }} onClick={() => set("cancellationPolicy", tiers.filter((_, n) => n !== i))}>Retirer</button>
              </div>
            ))}
            <ul className="cms-tier-list">
              {cancellationLines(tiers).map((l) => <li key={l}>{l}</li>)}
            </ul>
          </Card>)}

          {tab === "travelers" && (
          <Card
            title="Voyageurs & fiche de réservation"
            desc="Contrôle des passeports à la réservation (site et dashboard) et valeurs par défaut de la fiche de réservation envoyée au client — modifiables dossier par dossier."
          >
            <div className="cms-grid">
              <Field label="Passeport valable au moins (mois)" help="Après le retour. 0 = pas de contrôle.">{num("passportValidityMonths", { max: 24 })}</Field>
              <Field label="Réservation remboursable (par défaut)">
                <select className="cms-input" value={form.refundable ? "1" : "0"} onChange={(e) => set("refundable", e.target.value === "1")}>
                  <option value="0">Non</option>
                  <option value="1">Oui, selon les conditions d'annulation</option>
                </select>
              </Field>
              <Field label="Réservation modifiable (par défaut)">
                <select className="cms-input" value={form.modifiable ? "1" : "0"} onChange={(e) => set("modifiable", e.target.value === "1")}>
                  <option value="0">Non</option>
                  <option value="1">Oui</option>
                </select>
              </Field>
              <Field label="Mention « N.B. » en bas de la fiche de réservation" wide>{area("reservationNote", { style: { minHeight: 60 } })}</Field>
            </div>
          </Card>)}

          {tab === "stats" && (
          <Card
            title="Chiffres affichés sur le site"
            desc="Bandeau de chiffres de la page d'accueil. Ne renseignez que des chiffres vérifiables : un champ vide n'est pas affiché."
          >
            <div className="cms-grid">
              <Field label="Année de création" help="Donne les années d'activité.">{num("foundedYear", { min: 1950, max: new Date().getFullYear(), placeholder: "2014" })}</Field>
              <Field label="Voyageurs accompagnés">{num("travelersCount", { placeholder: "18000" })}</Field>
              <Field label="Destinations proposées">{num("destinationsCount", { placeholder: "40" })}</Field>
              <Field label="Note Google (sur 5)">{num("googleRating", { step: "0.1", max: 5, placeholder: "4.8" })}</Field>
              <Field label="Nombre d'avis Google">{num("googleReviewsCount", { placeholder: "350" })}</Field>
              <Field label="Lien vers les avis Google">{text("googleReviewsUrl", { placeholder: "https://g.page/r/…" })}</Field>
            </div>
            <StatsPreview stats={agencyStats(form)} />
          </Card>)}

          {tab === "mobile" && (
          <Card
            title="Application mobile de l'équipe"
            desc="Règles appliquées par l'API pour l'application « Follow Me Agence » : remises sans validation, annulations, photo des virements et objectifs d'encaissement du mois. Jamais affichées sur le site public."
          >
            <div className="cms-grid">
              <Field label="Remise max. d'un conseiller sans validation (%)" help="Au-delà : demande au gérant (À valider). Gérant : sans plafond.">
                <input className="cms-input" type="number" min="0" max="100" value={ceiling.agent} onChange={(e) => set("discountCeilingPercent", { ...ceiling, agent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} />
              </Field>
              <Field label="Remise max. de la comptabilité (%)" help="0 = aucune remise possible.">
                <input className="cms-input" type="number" min="0" max="100" value={ceiling.accounting} onChange={(e) => set("discountCeilingPercent", { ...ceiling, accounting: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} />
              </Field>
              <Field label="Annulation par un conseiller">
                <select className="cms-input" value={form.cancellationRequiresAdmin === false ? "0" : "1"} onChange={(e) => set("cancellationRequiresAdmin", e.target.value === "1")}>
                  <option value="1">Demande validée par le gérant</option>
                  <option value="0">Directe</option>
                </select>
              </Field>
              <Field label="Photo du reçu obligatoire pour un virement au-delà de (DH)">{num("transferReceiptRequiredAbove")}</Field>
              <Field label="Objectif d'encaissement mensuel de l'agence (DH)" help="Vide : pas d'objectif affiché.">
                <input className="cms-input" type="number" min="0" value={targets.agency ?? ""} onChange={(e) => set("monthlyTargets", { ...targets, agency: numOrNull(e.target.value) })} />
              </Field>
            </div>
            {team.length > 0 && (
              <div className="cms-grid" style={{ marginTop: 12 }}>
                {team.map((u) => (
                  <Field key={u.$id} label={`Objectif mensuel — ${u.name || u.email} (DH)`}>
                    <input className="cms-input" type="number" min="0" value={targets.users[u.$id] ?? ""} onChange={(e) => setTarget(u.$id, e.target.value)} />
                  </Field>
                ))}
              </div>
            )}
          </Card>)}

          {tab === "cgv" && (
          <Card title="Confiance & CGV">
            <div className="cms-grid">
              <Field label="Garanties des fiches voyage" help="Une par ligne, dans « Conditions & garanties ». {licence} = n° de licence ci-dessus. Les conditions d'annulation et l'échéancier propres à chaque voyage s'affichent dessous." wide>
                <textarea
                  className="cms-input cms-textarea"
                  style={{ minHeight: 90 }}
                  value={isLegacyTrustBadges(form.trustBadges) ? DEFAULT_TRUST_BADGES.join("\n") : Array.isArray(form.trustBadges) ? form.trustBadges.join("\n") : form.trustBadges || ""}
                  onChange={(e) => set("trustBadges", e.target.value)}
                />
              </Field>
              <Field label="Conditions générales de vente (Markdown)" help="Vide : texte par défaut du site." wide>
                <textarea
                  className="cms-input cms-textarea mono"
                  style={{ minHeight: 200 }}
                  value={form.cgvText || ""}
                  onChange={(e) => set("cgvText", e.target.value)}
                  placeholder={"## 1. Objet\nLes présentes conditions…"}
                />
              </Field>
            </div>
          </Card>)}
        </div>

        {(tab === "coords" || tab === "legal") && (
          <aside className="cms-agency-aside">
            <FooterPreview form={form} />
          </aside>
        )}
      </div>
    </div>
  );
}
