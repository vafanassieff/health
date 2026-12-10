import { plugin as effectUi } from 'effect/ui/html/HtmlServerVite'
import { defineConfig } from 'vite'

// The browser's side of the app (src/ui, Effect UI): `vite build` bundles its entry into
// dist/client, which the server (src/server/main.ts) serves; `vite dev` serves the sources and
// passes every other request to the server's routes (src/server/dev.ts), reloaded on edit. Tests
// use vitest.config.ts.
export default defineConfig({
  plugins: [{ ...effectUi({ entry: '/src/server/dev.ts' }), apply: 'serve' }],
  build: {
    outDir: 'dist/client',
    // Where the server finds the entry's hashed files (src/server/assets.ts)
    manifest: true,
    rolldownOptions: { input: 'src/ui/client.ts' },
  },
  // MapLibre's worker (the race page's map) imports a shared chunk: an ES module worker
  worker: { format: 'es' },
  server: {
    port: 3000,
    // Vite's own list, then the health data and the secrets: `vite dev` serves the project's files
    // before the app's gate
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/data/**',
        '**/.tokens/**',
        '*.db',
        '*.db-*',
        '*.fit',
        '*.zip',
      ],
    },
  },
})
