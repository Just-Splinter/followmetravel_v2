// Follow Me Traveller (traveller/, followmetravel.ma) : app web mobile d'abord,
// branchée sur la même API que le site. Même dépendances que le site (package.json
// racine) ; seuls des modules purs du site sont réutilisés, par l'alias @site
// (client HTTP, polices auto-hébergées).
//
//   npm run traveller:dev     → http://localhost:5175 (traveller/.env.local : VITE_API_URL…)
//   npm run traveller:build   → dist-traveller/
//   npm run traveller:test
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'

const BUILD_ID = Date.now().toString(36)

export default defineConfig({
  root: fileURLToPath(new URL('./traveller', import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: { '@site': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __TRAVELLER_BUILD__: JSON.stringify(BUILD_ID),
  },
  server: { port: 5175 },
  preview: { port: 5175 },
  build: {
    outDir: fileURLToPath(new URL('./dist-traveller', import.meta.url)),
    emptyOutDir: true,
  },
  test: {
    include: ['src/**/*.test.{js,jsx}'],
    exclude: [...configDefaults.exclude],
    environment: 'node',
  },
})
