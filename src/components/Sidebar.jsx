import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import styles from '../styles/Sidebar.module.css'
import { useAuth } from '../context/AuthContext'
import { hasRole, rolesOf } from '../services/roles'
import { groupsOf, lastPathOf, modeOf, MODES, ROLE_LABELS } from './adminNav'
import { BellRing, ChevronDown, ExternalLink, LogOut } from 'lucide-react'

function initials(user) {
  const src = (user?.name || user?.email || '?').trim()
  const parts = src.split(/[\s@._-]+/).filter(Boolean)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?'
}

// Groupes repliables, tous ouverts par défaut ; le choix de chaque membre est gardé dans le
// navigateur, par mode (clé « admin:Ventes », « console:Canaux »).
const FOLD_KEY = 'adm-nav-folded-v2'
function initialFolded() {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLD_KEY))
    if (saved && typeof saved === 'object') return saved
  } catch { /* stockage indisponible : valeurs par défaut */ }
  return {}
}

// Chaque entrée n'apparaît qu'aux rôles qui peuvent s'en servir (l'API
// vérifie de toute façon les droits).
export default function Sidebar({ pending = 0, open = false, onClose }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const role = rolesOf(user)[0]
  const { pathname } = useLocation()
  const [folded, setFolded] = useState(initialFolded)
  // Console : configuration de la plateforme, réservée au gérant (le sélecteur n'apparaît qu'à lui).
  const mode = modeOf(pathname)
  const canConsole = hasRole(user, ...MODES.console.roles)
  const groups = groupsOf(mode)
  const switchTo = (m) => {
    if (m === mode) return
    onClose?.()
    navigate(lastPathOf(m))
  }

  const toggle = (label) => setFolded((f) => {
    const next = { ...f, [label]: !f[label] }
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)) } catch { /* rien */ }
    return next
  })

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <>
    {open && <div className={styles.scrim} onClick={onClose} aria-hidden="true" />}
    <aside className={`${styles.sidebar} ${open ? styles.open : ''} ${mode === 'console' ? styles.console : ''}`} id="adm-sidebar" data-mode={mode}>
      <div className={styles.brand}>
        <img src="/logo-asfari-symbole.png" alt="" className={styles.brandLogo} />
        <span className={styles.brandText}>
          <b>Asfari Voyage</b>
          <span>Back-office</span>
        </span>
      </div>

      {canConsole && (
        <>
          <div className={styles.modeSwitch} role="group" aria-label="Mode du back-office">
            {['admin', 'console'].map((m) => (
              <button
                key={m}
                type="button"
                className={styles.modeBtn}
                aria-pressed={mode === m}
                onClick={() => switchTo(m)}
                title={`${MODES[m].hint}${m === 'console' ? ' (Ctrl + ,)' : ''}`}
                aria-keyshortcuts={m === 'console' ? 'Control+Comma Meta+Comma' : undefined}
              >
                {MODES[m].label}
              </button>
            ))}
          </div>
          <p className={styles.modeHint}>{MODES[mode].hint}</p>
        </>
      )}

      <nav className={styles.nav} aria-label={mode === 'console' ? 'Navigation de la Console' : 'Navigation du back-office'}>
        {groups.map((group, gi) => {
          const all = group.items.filter((item) => hasRole(user, ...item.roles))
          if (!all.length) return null
          if (!group.label) {
            return (
              <div key={`plain-${gi}`} className={`${styles.navGroup} ${styles.navGroupPlain}`}>
                {all.map((item) => (
                  <NavLink key={item.to} to={item.to} onClick={onClose} className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}>
                    <item.icon className={styles.navIcon} size={17} strokeWidth={1.8} aria-hidden="true" />
                    <span className={styles.navLabel}>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            )
          }
          const foldKey = `${mode}:${group.label}`
          const isFolded = !!folded[foldKey]
          // Replié : seule la page en cours reste visible.
          const items = isFolded ? all.filter((item) => pathname.startsWith(item.to)) : all
          const id = `adm-nav-${mode}-${gi}`
          return (
            <div key={group.label} className={styles.navGroup}>
              <button
                type="button"
                className={styles.navGroupLabel}
                onClick={() => toggle(foldKey)}
                aria-expanded={!isFolded}
                aria-controls={id}
              >
                <span>{group.label}</span>
                <ChevronDown size={14} aria-hidden="true" className={`${styles.chevron} ${isFolded ? styles.chevronFolded : ''}`} />
              </button>
              <div id={id} className={styles.navGroupItems}>
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={onClose}
                  className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}
                >
                  <item.icon className={styles.navIcon} size={17} strokeWidth={1.8} aria-hidden="true" />
                  <span className={styles.navLabel}>{item.label}</span>
                  {item.badge && pending > 0 && (
                    <span className={styles.badge} aria-label={`${pending} en attente`}>{pending}</span>
                  )}
                </NavLink>
              ))}
              </div>
            </div>
          )
        })}
      </nav>

      <div className={styles.bottom}>
        <NavLink
          to="/dashboard/notifications"
          onClick={onClose}
          className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}
        >
          <BellRing className={styles.navIcon} size={17} strokeWidth={1.8} aria-hidden="true" />
          <span className={styles.navLabel}>Mes notifications</span>
        </NavLink>
        <a href="/" target="_blank" rel="noreferrer" className={styles.navItem}>
          <ExternalLink className={styles.navIcon} size={17} strokeWidth={1.8} aria-hidden="true" />
          <span className={styles.navLabel}>Ouvrir le site</span>
        </a>
        <div className={styles.user}>
          <span className={styles.avatar} aria-hidden="true">{initials(user)}</span>
          <span className={styles.userText}>
            <b title={user?.email}>{user?.name || user?.email || 'Membre'}</b>
            <span>{ROLE_LABELS[role] || 'Équipe'}</span>
          </span>
          <button type="button" onClick={handleLogout} className={styles.logout} aria-label="Se déconnecter" title="Se déconnecter">
            <LogOut size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
    </>
  )
}
