import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { KeyRound, MoreHorizontal, UserCog, Users, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { ROLE_LABELS, createUser, deleteUser, listUsers, updateUser } from "../../services/operations";
import { STAFF_ROLES } from "../../services/roles";
import { dateFr, initials } from "../../services/opsFormat";
import { Badge, Card, Chips, Empty, ErrorNote, Loading, Page, SearchField } from "../../components/ops/OpsUI";

// Ce que chaque rôle ouvre dans le back-office (menus de adminNav.js, droits
// de roles.js — l'API revérifie tout côté serveur).
const ROLE_HINTS = {
  admin: "Tout, y compris l'équipe et les accès, le Mail Manager, le journal d'activité et les suppressions.",
  agent: "Réservations, clients, planning, pipeline et relances ; catalogue (packages, hôtels) et paramètres du site. Pas l'équipe ni le journal.",
  accounting: "Réservations, paiements, échéancier et relances de paiement, factures, clients. Pas le catalogue ni les paramètres.",
};

const randomPassword = () => `Fmt-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

function MemberModal({ member, onClose, onSaved }) {
  const creating = !member;
  const [form, setForm] = useState(() => ({
    email: member?.email || "",
    name: member?.name || "",
    roles: member?.roles || ["agent"],
    password: creating ? randomPassword() : "",
  }));
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const toggle = (role) => setForm((f) => ({ ...f, roles: f.roles.includes(role) ? f.roles.filter((r) => r !== role) : [...f.roles, role] }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = creating
        ? await createUser(form)
        : await updateUser(member.$id, { name: form.name, roles: form.roles, ...(form.password ? { password: form.password } : {}) });
      onSaved(saved, form.password);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="res-modal-backdrop" onClick={onClose}>
      <div className="res-modal" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="res-modal-header">
          <div className="res-modal-title"><UserCog size={18} />{creating ? "Inviter un membre" : `Modifier ${member.name || member.email}`}</div>
          <button className="res-modal-close" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </div>
        <div className="res-modal-body">
          <ErrorNote error={error} />
          <div className="ops-form">
            <label>Email<input type="email" value={form.email} disabled={!creating} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label>Nom<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="full">
              {creating ? "Mot de passe initial (à transmettre au collaborateur)" : "Nouveau mot de passe (laisser vide pour ne pas changer)"}
              <input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={creating ? "" : "8 caractères minimum"} />
            </label>
          </div>
          <div className="ops-section">Rôles</div>
          {STAFF_ROLES.map((r) => (
            <label key={r} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 0", cursor: "pointer" }}>
              <input type="checkbox" checked={form.roles.includes(r)} onChange={() => toggle(r)} style={{ marginTop: 3 }} />
              <span><strong>{ROLE_LABELS[r]}</strong><div className="ops-muted">{ROLE_HINTS[r]}</div></span>
            </label>
          ))}
          {form.roles.length === 0 && <div className="ops-alert warn">Sans rôle, le compte est un compte client (pas d'accès au dashboard).</div>}
        </div>
        <div className="res-modal-actions">
          <button className="res-btn" onClick={onClose}>Annuler</button>
          <button className="res-btn primary" disabled={saving || !form.email} onClick={save}>{creating ? "Créer le compte" : "Enregistrer"}</button>
        </div>
      </div>
    </div>
  );
}

/** Menu « … » d'un membre, en position fixe pour ne pas être rogné par le défilement du tableau. */
function RowMenu({ items }) {
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!pos) return undefined;
    const close = () => setPos(null);
    const onKey = (e) => e.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [pos]);
  const open = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPos(pos ? null : { top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
  };
  return (
    <span className="ops-menu-wrap">
      <button type="button" className="ops-icon-btn" aria-label="Plus d'actions" aria-haspopup="menu" aria-expanded={!!pos} onMouseDown={(e) => e.stopPropagation()} onClick={open}>
        <MoreHorizontal size={16} />
      </button>
      {pos && (
        <div className="ops-menu" role="menu" style={{ position: "fixed", top: pos.top, right: pos.right, left: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={it.danger ? "danger" : ""} onClick={() => { setPos(null); it.onClick(); }}>{it.label}</button>
          ))}
        </div>
      )}
    </span>
  );
}

export default function TeamPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [staff, setStaff] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(undefined); // undefined : fermé, null : création
  const [notice, setNotice] = useState(null);

  // « Inviter un membre » de la barre du haut : /console/equipe?new=1 ouvre le formulaire.
  useEffect(() => {
    if (searchParams.get("new") !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lien entrant, appliqué une fois puis retiré de l'URL
    setEditing(null);
    setSearchParams((p) => { p.delete("new"); return p; }, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(() => {
    listUsers({ all, q }).then((d) => {
      setError(null);
      setData(d);
    }).catch(setError);
  }, [all, q]);
  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  // Équipe complète (sans recherche) pour les compteurs des cartes de rôles.
  const loadStaff = useCallback(() => {
    listUsers().then((d) => setStaff(d.users)).catch(() => setStaff([]));
  }, []);
  useEffect(loadStaff, [loadStaff]);
  const reload = () => {
    load();
    loadStaff();
  };

  // Suppression définitive : confirmation explicite (les dossiers assignés deviennent non assignés).
  const remove = async (m) => {
    const message = `Supprimer définitivement le compte ${m.email} ?\n\nSes dossiers assignés redeviendront non assignés. L'historique est conservé. Pour une simple suspension, utilisez « Désactiver ».`;
    if (!window.confirm(message)) return;
    try {
      const r = await deleteUser(m.$id);
      setNotice(`Compte ${m.email} supprimé${r.unassigned ? ` — ${r.unassigned} dossier(s) à réassigner` : ""}.`);
      reload();
    } catch (e) {
      setError(e);
    }
  };

  const toggleStatus = async (m) => {
    try {
      await updateUser(m.$id, { status: !m.status });
      reload();
    } catch (e) {
      setError(e);
    }
  };

  const users = data?.users || [];
  const inactive = users.filter((m) => !m.status).length;

  return (
    <Page title="Comptes et accès" subtitle="Les personnes qui ont accès au back-office et ce qu'elles peuvent faire. Un compte désactivé est déconnecté immédiatement.">
      <ErrorNote error={error} />
      {notice && (
        <div className="ops-alert info">
          <KeyRound size={16} />
          <div style={{ flex: 1 }}>{notice}</div>
          <button className="ops-icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNotice(null)} aria-label="Fermer"><X size={14} /></button>
        </div>
      )}
      <section className="ops-roles" aria-label="Rôles">
        {STAFF_ROLES.map((r) => (
          <article key={r} className="ops-role">
            <span className="ops-role-top">
              <b>{ROLE_LABELS[r]}</b>
              <span>{staff ? staff.filter((m) => m.roles.includes(r)).length : "–"} membre(s)</span>
            </span>
            <p>{ROLE_HINTS[r]}</p>
          </article>
        ))}
      </section>
      <Card flush label="Membres">
        <div className="ops-card-bar">
          <SearchField small value={q} onChange={setQ} placeholder="Chercher un nom ou un email…" style={{ flex: "1 1 240px", maxWidth: 320 }} />
          <Chips
            value={all ? "all" : "team"}
            onChange={(k) => setAll(k === "all")}
            options={[
              { key: "team", label: "Équipe" },
              { key: "all", label: "Tous les comptes (clients compris)" },
            ]}
          />
          {data && (
            <span className="ops-card-note">
              {users.length} compte(s){inactive ? ` · ${inactive} désactivé(s)` : ""}
            </span>
          )}
        </div>
        {!data ? (
          <Loading rows={5} cols={6} />
        ) : users.length === 0 ? (
          <Empty icon={Users} title="Aucun compte" />
        ) : (
          <div className="ops-scroll">
            <table className="ops-table" style={{ minWidth: 820 }}>
              <thead><tr><th>Membre</th><th>Rôle</th><th>Connexion</th><th>Dernier accès</th><th>Statut</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {users.map((m) => {
                  const me = m.$id === user?.$id;
                  return (
                    <tr key={m.$id}>
                      <td>
                        <span className="ops-member">
                          <span className={`ops-avatar ${me ? "me" : ""}`} aria-hidden="true">{initials(m.name, m.email)}</span>
                          <span className="ops-2l">
                            <b style={{ fontWeight: 500, color: "var(--adm-ink)" }}>{m.name || "—"}{me && <span className="ops-muted" style={{ fontWeight: 400 }}> (vous)</span>}</b>
                            <span className="s">{m.email}</span>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="ops-tags">
                          {m.roles.length ? m.roles.map((r) => <Badge key={r} cls={r === "admin" ? "info" : "muted"}>{ROLE_LABELS[r] || r}</Badge>) : <Badge cls="muted">Client</Badge>}
                        </span>
                      </td>
                      <td style={{ color: "var(--adm-text-2)" }}>{[m.hasPassword && "Email + mot de passe", m.google && "Google"].filter(Boolean).join(" · ") || "—"}</td>
                      <td style={{ color: "var(--adm-text-2)" }} className="nowrap">{m.accessedAt ? dateFr(m.accessedAt, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "jamais"}</td>
                      <td>{m.status ? <Badge cls="ok">Actif</Badge> : <Badge cls="danger">Désactivé</Badge>}</td>
                      <td style={{ textAlign: "right", width: 44 }}>
                        <RowMenu
                          items={[
                            { label: "Modifier", onClick: () => setEditing(m) },
                            ...(me ? [] : [
                              { label: m.status ? "Désactiver" : "Réactiver", onClick: () => toggleStatus(m) },
                              { label: "Supprimer", danger: true, onClick: () => remove(m) },
                            ]),
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing !== undefined && (
        <MemberModal
          member={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(saved, password) => {
            setEditing(undefined);
            if (password) setNotice(`Identifiants de ${saved.email} : mot de passe « ${password} » — à transmettre de façon sécurisée, il ne sera plus affiché.`);
            reload();
          }}
        />
      )}
    </Page>
  );
}
