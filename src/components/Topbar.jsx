import { Link, useLocation } from 'react-router-dom'
import { Bell, ChevronRight, Menu, Plus, Search } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { hasRole } from '../services/roles'
import { findNav, MODES } from './adminNav'
import styles from '../styles/Topbar.module.css'

// Barre du haut du back-office : fil d'Ariane, recherche (⌘K), demandes en
// attente, action principale de la page (ouverte par la page via ?new=1).
export default function Topbar({ pending = 0, onSearch, onMenu, menuOpen = false }) {
  const { pathname } = useLocation()
  const { user } = useAuth()
  const nav = findNav(pathname)
  const create = nav?.item.create
  const showCreate = create && hasRole(user, ...create.roles)

  return (
    <header className={styles.bar}>
      <button type="button" className={`${styles.iconBtn} ${styles.menu}`} onClick={onMenu} aria-label="Menu" aria-controls="adm-sidebar" aria-expanded={menuOpen}>
        <Menu size={17} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <nav aria-label="Fil d'Ariane" className={styles.crumbs}>
        <span className={styles.crumbGroup}>{nav ? [MODES[nav.mode].label, nav.group.label].filter(Boolean).join(' › ') : 'Back-office'}</span>
        <ChevronRight size={14} aria-hidden="true" className={styles.crumbSep} />
        <b className={styles.crumbPage} aria-current="page">{nav?.item.label || "Aujourd'hui"}</b>
      </nav>

      <button type="button" className={styles.search} onClick={onSearch} aria-keyshortcuts="Control+K Meta+K">
        <Search size={15} aria-hidden="true" />
        <span>Dossier, client, voyage…</span>
        <kbd>⌘K</kbd>
      </button>

      <Link
        to="/dashboard/reservations?status=pending"
        className={styles.iconBtn}
        aria-label={pending > 0 ? `${pending} réservation${pending > 1 ? 's' : ''} en attente` : 'Aucune réservation en attente'}
        title={pending > 0 ? `${pending} en attente` : 'Aucune réservation en attente'}
      >
        <Bell size={17} strokeWidth={1.7} aria-hidden="true" />
        {pending > 0 && <span className={styles.dot} aria-hidden="true" />}
      </Link>

      {showCreate && (
        <Link to={create.to} className={styles.cta}>
          <Plus size={15} strokeWidth={2} aria-hidden="true" />
          {create.label}
        </Link>
      )}
    </header>
  )
}
