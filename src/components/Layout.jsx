import "../services/adminAssets";
import { Suspense, useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import CommandPalette from './CommandPalette'
import DetailModalProvider from './detail/DetailModalProvider'
import { AdminPageSkeleton } from './skeleton/AdminSkeletons'
import { usePendingReservations } from '../context/usePendingReservations'
import { syncThisDevice } from '../services/push'
import styles from '../styles/Layout.module.css'
import '../styles/admin-theme.css'

export default function Layout() {
  const pending = usePendingReservations()
  const [paletteOpen, setPaletteOpen] = useState(false)
  // Mobile : la sidebar devient un tiroir ouvert par le bouton ☰ de la barre du haut.
  const [navOpen, setNavOpen] = useState(false)

  // Design system admin (styles/admin-theme.css) : actif tant que le
  // dashboard est affiché, modales rendues hors du conteneur comprises.
  useEffect(() => {
    document.body.classList.add('adm')
    return () => document.body.classList.remove('adm')
  }, [])

  // Notifications push : abonnement de ce navigateur remis à jour côté API
  // (jamais de demande d'autorisation ici, seulement dans « Mes notifications »).
  useEffect(() => {
    syncThisDevice()
  }, [])

  // ⌘K / Ctrl+K : palette de recherche, depuis n'importe quel écran.
  // Échap ferme le tiroir de navigation (mobile).
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      } else if (e.key === 'Escape') {
        setNavOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openPalette = () => setPaletteOpen(true)

  return (
    <div className={styles.root}>
      <Sidebar pending={pending} open={navOpen} onClose={() => setNavOpen(false)} />
      <div className={styles.main}>
        <main className={styles.content}>
          <Topbar pending={pending} onSearch={openPalette} onMenu={() => setNavOpen(true)} menuOpen={navOpen} />
          {/* Inside the shell, not around it: every back-office page is a lazy
              chunk, and a Suspense above Layout would blank the sidebar on
              each navigation. */}
          {/* Modale de détail commune : réservation, package, hôtel, client
              s'ouvrent depuis n'importe quel tableau, sans quitter la page. */}
          <DetailModalProvider>
            <Suspense fallback={<AdminPageSkeleton />}>
              <Outlet />
            </Suspense>
          </DetailModalProvider>
        </main>
      </div>
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  )
}
