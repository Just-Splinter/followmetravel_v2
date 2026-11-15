import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Polices du site public, hébergées avec le site (scripts/self-host-fonts.mjs).
import './styles/fonts.css'
import './index.css'
import Starter from './styles/Starter.jsx'
import { preloadPublicRoute } from './styles/publicPages'
import { EventsProvider } from './context/EventsContext.jsx'
import { watchAppVersion } from './services/appVersion'
// Installation de l'app (PWA) : l'événement du navigateur part au chargement.
import './services/installPrompt'

// Onglets ouverts sur une ancienne version : rechargés à la prochaine page.
watchAppVersion()

// AppProvider used to wrap this tree. Its only remaining consumer was the
// sidebar badge, and its state came from src/data/seed.js — mock packages and
// reservations shipped to every visitor. Both are gone; the badge now reads
// Appwrite (see usePendingReservations).

// GoogleReCaptchaProvider used to wrap this whole tree, loading Google's
// script (and its framed iframe) on every single page — the admin login,
// every marketing page, all of it — even though only the two booking flows
// (BookingFlow.jsx, OmraBooking.jsx) ever call useGoogleReCaptcha(). It's
// scoped locally around each of those now instead.

/**
 * La feuille de styles principale ne bloque plus l'affichage (index.html la
 * charge en `preload`, plugin fmt-async-css de vite.config.js) : le contenu
 * pré-rendu s'affiche sans l'attendre. React, lui, ne rend qu'une fois les
 * styles appliqués — jamais de page sans mise en forme. 4 s au plus.
 */
function stylesApplied() {
  const links = [...document.querySelectorAll('link[data-fmt-css]')]
  const one = (link) =>
    new Promise((resolve) => {
      const ready = () => link.rel === 'stylesheet' && link.sheet
      if (ready()) return resolve()
      const onEvent = (e) => {
        if (e.type === 'error' || ready()) {
          link.removeEventListener('load', onEvent)
          link.removeEventListener('error', onEvent)
          resolve()
        }
      }
      link.addEventListener('load', onEvent)
      link.addEventListener('error', onEvent)
    })
  const timeout = new Promise((resolve) => setTimeout(resolve, 4000))
  return Promise.race([Promise.all(links.map(one)), timeout])
}

function render() {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <EventsProvider>
        <Starter />
      </EventsProvider>
    </StrictMode>,
  )
}

// Page d'arrivée hors du bundle d'entrée (fiche voyage, recherche…) : chargée
// avant le premier rendu, en même temps que les styles.
Promise.all([stylesApplied(), preloadPublicRoute(window.location.pathname)]).then(render, render)
