import type { KnipConfig } from 'knip'

export default {
  entry: [
    // The SQL reader's child process, spawned by its path (reader.ts)
    'src/read-only.ts',
    // The routes `vite dev` hands every other request to (vite.config.ts)
    'src/server/dev.ts',
  ],
  project: ['src/**/*.ts', 'test/**/*.ts'],
  ignoreDependencies: [
    // Built into @effect/tsgo; referenced by name in tsconfig
    '@effect/language-service',
  ],
  // Installed by mise (mise.toml)
  ignoreBinaries: ['jactionlint'],
} satisfies KnipConfig
