import { builtinModules } from 'node:module'

import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, layer } from '@effect/vitest'
import {
  Effect,
  FileSystem,
  Path,
  Schema,
  Array as Arr,
  Record as Rec,
  String as Str,
} from 'effect'
import type { PlatformError } from 'effect'

// The image runs the sources with the production dependencies only, and the pages are rendered
// by the server: what the server loads must not reach a package of the build (three.js, MapLibre:
// those load in the browser, through a dynamic import the server never follows).

const root = Effect.map(Path.Path, (path) => path.resolve(import.meta.dirname, '..', '..'))

const Manifest = Schema.fromJsonString(
  Schema.Struct({ dependencies: Schema.Record(Schema.String, Schema.String) })
)
const production = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const manifest = yield* Effect.flatMap(
    fs.readFileString(path.join(yield* root, 'package.json')),
    Schema.decodeEffect(Manifest)
  )
  return new Set(Rec.keys(manifest.dependencies))
})

// A module's static imports of values: `import 'x'`, `import … from 'x'`, `export … from 'x'`
// (never `import type`, which Node strips)
const IMPORT =
  /^import\s+'(?<effect>[^']+)'|^(?:import|export)\s+(?<type>type\s+)?[^;'"]*?\sfrom\s+'(?<from>[^']+)'/gmu

const specifiers = (source: string) =>
  Arr.flatMap([...Str.matchAll(source, IMPORT)], (match) => {
    if (match.groups?.type !== undefined) {
      return []
    }
    const specifier = match.groups?.effect ?? match.groups?.from
    return specifier === undefined ? [] : [specifier]
  })

// `effect/ui/html` → effect, `@effect/platform-node/NodeServices` → @effect/platform-node
const packageOf = (specifier: string) =>
  Arr.join(Str.split(specifier, '/').slice(0, Str.startsWith(specifier, '@') ? 2 : 1), '/')

// Every package the entry loads at startup, with one module that imports it
const loaded = Effect.fnUntraced(function* (entry: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const base = yield* root
  const seen = new Set<string>()
  const packages = new Map<string, string>()
  const walk = (file: string): Effect.Effect<void, PlatformError.PlatformError> =>
    Effect.gen(function* () {
      if (seen.has(file)) {
        return
      }
      seen.add(file)
      if (!Str.endsWith(file, '.ts')) {
        return
      }
      for (const specifier of specifiers(yield* fs.readFileString(file))) {
        if (Str.startsWith(specifier, '.')) {
          yield* walk(path.resolve(path.dirname(file), specifier))
        } else if (Str.startsWith(specifier, '#src/')) {
          yield* walk(path.join(base, 'src', Str.slice(specifier, 5)))
        } else if (!Str.startsWith(specifier, 'node:') && !builtinModules.includes(specifier)) {
          packages.set(packageOf(specifier), path.relative(base, file))
        }
      }
    })
  yield* walk(path.join(base, entry))
  return packages
})

layer(NodeServices.layer)('what the image runs', (test) => {
  test.effect.each(['src/server/main.ts', 'src/garmin/cli.ts', 'src/ingest.ts', 'src/export.ts'])(
    '%s loads only production dependencies',
    (entry) =>
      Effect.gen(function* () {
        const allowed = yield* production
        const outside = Arr.filter([...(yield* loaded(entry))], ([name]) => !allowed.has(name))
        expect(outside).toStrictEqual([])
      })
  )

  test('reads imports as Node does', () => {
    const source = Arr.join(
      [
        "import 'side-effect'",
        "import type { A } from 'types-only'",
        "import { type B, c } from 'values'",
        'import {',
        '  d,',
        "} from '@scope/name/deep'",
        "export * from './relative.ts'",
        "const lazy = () => import('browser-only')",
      ],
      '\n'
    )
    expect(specifiers(source)).toStrictEqual([
      'side-effect',
      'values',
      '@scope/name/deep',
      './relative.ts',
    ])
    expect(packageOf('@scope/name/deep')).toBe('@scope/name')
    expect(packageOf('effect/ui/html')).toBe('effect')
  })
})
