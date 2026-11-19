import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CornerDownLeft, Plus, Search } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { hasRole } from '../services/roles'
import { allNavItems, MODES } from './adminNav'
import styles from '../styles/CommandPalette.module.css'

const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Écrans où une recherche texte peut être transmise (?q=).
const SEARCH_TARGETS = [
  { to: '/dashboard/reservations', label: 'les réservations', roles: ['admin', 'agent', 'accounting'] },
  { to: '/dashboard/clients', label: 'les clients', roles: ['admin', 'agent', 'accounting'] },
  { to: '/dashboard/packages', label: 'les packages', roles: ['admin', 'agent'] },
  { to: '/dashboard/hotel', label: 'les hôtels', roles: ['admin', 'agent'] },
]

/**
 * Palette de recherche (⌘K / Ctrl+K) : aller à un écran, lancer une action
 * de création, ou chercher un texte dans une liste (dossier, client, voyage).
 */
export default function CommandPalette({ onClose }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  const pages = useMemo(
    // Les deux modes : chaque résultat dit s'il est en Admin ou en Console.
    () => allNavItems().filter((i) => hasRole(user, ...i.roles)).map((i) => ({ ...i, group: `${MODES[i.mode].label} › ${i.group}` })),
    [user],
  )

  const results = useMemo(() => {
    const q = norm(query.trim())
    const search = []
    if (q) {
      for (const t of SEARCH_TARGETS) {
        if (hasRole(user, ...t.roles)) {
          search.push({ key: 'q' + t.to, section: 'Rechercher', icon: Search, label: `« ${query.trim()} » dans ${t.label}`, to: `${t.to}?q=${encodeURIComponent(query.trim())}` })
        }
      }
    }
    const actions = []
    const seen = new Set()
    for (const p of pages) {
      if (p.create && hasRole(user, ...p.create.roles) && !seen.has(p.create.to) && (!q || norm(p.create.label).includes(q))) {
        seen.add(p.create.to)
        actions.push({ key: 'c' + p.create.to, section: 'Actions', icon: Plus, label: p.create.label, to: p.create.to })
      }
    }
    const nav = []
    for (const p of pages) {
      if (!q || norm(p.label).includes(q) || norm(p.group).includes(q)) {
        nav.push({ key: 'p' + p.to, section: 'Aller à', icon: p.icon, label: p.label, hint: p.group, to: p.to })
      }
    }
    // Une page ou une action dont le nom correspond passe avant la recherche
    // plein texte : « journal » + Entrée ouvre le Journal.
    return q && (nav.length || actions.length) ? [...nav, ...actions, ...search] : [...search, ...actions, ...nav]
  }, [query, pages, user])

  // Montée seulement à l'ouverture (voir Layout) : l'état repart de zéro.
  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const go = (r) => {
    if (!r) return
    onClose()
    navigate(r.to)
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(results[index]) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }

  let lastSection = null
  return (
    <div className={styles.backdrop} onMouseDown={onClose}>
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="Recherche rapide"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className={styles.inputRow}>
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
            placeholder="Chercher un dossier, un client, un voyage, un écran…"
            aria-label="Rechercher"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={results[index] ? `cmdk-${index}` : undefined}
          />
          <kbd>Échap</kbd>
        </div>
        <ul id="cmdk-list" ref={listRef} className={styles.list} role="listbox">
          {results.length === 0 && <li className={styles.empty}>Aucun résultat</li>}
          {results.map((r, i) => {
            const header = r.section !== lastSection ? r.section : null
            lastSection = r.section
            const Icon = r.icon
            return (
              <li key={r.key} role="presentation">
                {header && <div className={styles.section}>{header}</div>}
                <div
                  id={`cmdk-${i}`}
                  role="option"
                  aria-selected={i === index}
                  className={styles.item}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => go(r)}
                >
                  {Icon && <Icon size={16} strokeWidth={1.8} aria-hidden="true" />}
                  <span className={styles.label}>{r.label}</span>
                  {r.hint && <span className={styles.hint}>{r.hint}</span>}
                  {i === index ? <CornerDownLeft size={14} aria-hidden="true" className={styles.enter} /> : <ArrowRight size={14} aria-hidden="true" className={styles.arrow} />}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
