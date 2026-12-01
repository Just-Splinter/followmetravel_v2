import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // Hors code source : build, maquettes HTML statiques, dossiers de travail des agents.
  globalIgnores(['dist', 'dist-traveller', 'api/dist', 'maquette', '.claude']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    // Un fichier de contexte exporte volontairement son Provider et son hook (useX) :
    // ce n'est gênant que pour le rechargement à chaud en développement.
    files: ['src/context/**/*.{js,jsx}', 'src/marketing/i18n.jsx', 'traveller/src/i18n.jsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // Worker WhatsApp Web (Node, pas de navigateur).
    files: ['wweb/**/*.js'],
    languageOptions: { globals: globals.node },
  },
])
