import { defineConfig } from 'oxfmt'

export default defineConfig({
  arrowParens: 'always',
  printWidth: 100,
  semi: false,
  singleQuote: true,
  tabWidth: 2,
  trailingComma: 'es5',
  useTabs: false,
  ignorePatterns: [
    'cspell.json',
    '**/migrations',
    '.claude/**',
    '**/dist',
    'data/**',
    // Written by scripts/movekit.mjs, one exercise a line
    'src/strength/movekit.json',
  ],
  experimentalSortImports: {
    groups: [
      ['side_effect'],
      ['builtin'],
      ['external', 'type-external'],
      ['internal', 'type-internal'],
      ['parent', 'type-parent'],
      ['sibling', 'type-sibling'],
      ['index', 'type-index'],
    ],
  },
  experimentalSortPackageJson: {
    sortScripts: true,
  },
})
