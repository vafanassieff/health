# Working on Health

A personal health dashboard (Garmin, Withings): a web app and an MCP server. This file is public;
keep anything personal out of it.

- **Stack:** Effect only. The server is `effect/http`'s router (`src/server/`), the data
  `effect/sql` on SQLite, the public API one list of tools served as MCP and REST (`src/api/`),
  the pages Effect UI (`src/ui/`), rendered on the server and brought alive in the browser. Node
  runs the TypeScript sources as they are; Vite builds only the browser's bundle. Effect's own
  guides are in `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/`: read them
  before writing Effect UI.
- **Git:** work on a feature branch and open a pull request. A push to `main` publishes the
  `:latest` image that servers deploy.
- **Gate:** `pnpm check && pnpm test && pnpm build`, all green before a push. `pnpm check` is the
  format, the spelling, shellcheck, the lint, the types and knip; `pnpm check:security` reads the
  workflows, the secrets and the known vulnerabilities, after a change to a workflow or a
  dependency. The tools beside Node are mise's (`mise install`). Format only the files you touch
  with `pnpm exec oxfmt <files>`. Never run `pnpm fix`: its `--fix-dangerously` rewrites unrelated
  files.
- **Lint:** the rules are Effect's (`oxlint.config.ts`). `Arr`, `Str`, `Rec`, `Num` and `pipe`
  rather than the native methods, a `Schema` for every JSON, `DateTime` and the clock for the
  time, the `Path`, `FileSystem` and crypto services rather than `node:*`. Tests are
  `@effect/vitest`'s, their layer given once (`layer(...)`, or `over(...)` of `test/over.ts`). A
  rule is turned off on one line, with its reason: `// oxlint-disable-next-line <rule> -- <why>`.
  A word the spell-check refuses and that is right goes into `cspell.json`.
- **Data:** `data/` holds private health data and `.tokens/` session tokens. Tests and scripts
  never write into them (use temp copies), and nothing from them leaves for an outside service.
- **Optional parts:** what is not the core dashboard is a feature of `src/features.ts`, off by
  default and turned on in `/settings`: its tools carry `feature`, its pages are in `FEATURE_OF`
  (`src/ui/routes.ts`), its sections on a core page read the settings.
- **Themes:** one stylesheet per theme in `public/themes/`. A class a page uses is styled in each
  of them.
- **The running server:** never `pkill`/`killall` node by pattern; stop only processes you
  started, and use another port for test servers. Deployment and the single-writer rule:
  `deploy/README.md`.
- **Language:** code, comments and commits in English; UI text in French.
