import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Identifiant du build : publié dans /version.json et compilé dans l'appli
// (src/services/appVersion.js) pour que les onglets restés sur une ancienne
// version se mettent à jour d'eux-mêmes.
const BUILD_ID = Date.now().toString(36)

const versionFile = {
  name: 'fmt-version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, date: new Date().toISOString() }) })
  },
}

// Feuille de styles principale non bloquante : <link rel=preload as=style>
// qui devient une feuille de styles une fois chargée. Le contenu pré-rendu
// (seo-snap, styles en ligne) s'affiche sans l'attendre ; React attend qu'elle
// soit appliquée avant son premier rendu (stylesApplied, src/main.jsx).
const asyncCss = {
  name: 'fmt-async-css',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      return html.replace(
        /<link rel="stylesheet"( crossorigin)? href="(\/assets\/[^"]+\.css)">/g,
        (_, co = '', href) =>
          `<link rel="preload" as="style"${co} href="${href}" data-fmt-css onload="this.onload=null;this.rel='stylesheet'">` +
          `<noscript><link rel="stylesheet"${co} href="${href}"></noscript>`,
      )
    },
  },
}

// Polices critiques (titres Fraunces, texte Instrument Sans, latin) préchargées :
// sans cela, elles ne partent qu'après le téléchargement et l'analyse du CSS.
const FONT_PRELOADS = ['fraunces-normal-latin', 'instrument-sans-normal-latin']
const fontPreload = {
  name: 'fmt-font-preload',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      const files = Object.keys(ctx.bundle || {})
      // « …-latin-<hash> » et pas « …-latin-ext-<hash> »
      const tags = FONT_PRELOADS.map((name) => files.find((f) => new RegExp(`^assets/${name}-(?!ext-)[\\w-]+\\.woff2$`).test(f)))
        .filter(Boolean)
        .map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${f}`, crossorigin: '' }, injectTo: 'head' }))
      return { html, tags }
    },
  },
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    versionFile,
    asyncCss,
    fontPreload,
  ],
  build: {
    // Polices jamais intégrées en base64 dans le CSS (fichiers séparés, en cache un an).
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
  },
  define: {
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(BUILD_ID),
  },
  // Only VITE_ variables reach the client bundle, and they are PUBLIC (URLs,
  // ids). LLM keys (DeepSeek, OpenRouter) live in the API (api/.env, Secret
  // api-env) — the dashboard calls /v1/ai/*.
  envPrefix: ['VITE_'],
  test: {
    environment: 'node',
    globals: false,
    // pdfIngest.test.js uses node:test (run: node --test src/services/pdfIngest.test.js)
    // api/, mobile/ and wweb/ have their own vitest config (cd api && npm test, cd mobile && npm test, cd wweb && npm test)
    // .claude/** : copies de travail des agents (worktrees), pas le code du site.
    exclude: [...configDefaults.exclude, '**/pdfIngest.test.js', 'api/**', 'mobile/**', 'wweb/**', '.claude/**'],
  },
})