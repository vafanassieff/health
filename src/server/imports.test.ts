import { readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

// The image runs the sources with the production dependencies only, and the pages are rendered
// by the server: what the server loads must not reach a package of the build (three.js, MapLibre:
// those load in the browser, through a dynamic import the server never follows).

const ROOT = resolve(import.meta.dirname, '..', '..')

interface Manifest {
  readonly dependencies: Record<string, string>
}
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Manifest
const production = new Set(Object.keys(manifest.dependencies))

// A module's static imports of values: `import 'x'`, `import … from 'x'`, `export … from 'x'`
// (never `import type`, which Node strips)
const IMPORT =
  /^import\s+'(?<effect>[^']+)'|^(?:import|export)\s+(?<type>type\s+)?[^;'"]*?\sfrom\s+'(?<from>[^']+)'/gmu

const specifiers = (source: string) =>
  [...source.matchAll(IMPORT)].flatMap((match) => {
    if (match.groups?.type !== undefined) return []
    const specifier = match.groups?.effect ?? match.groups?.from
    return specifier === undefined ? [] : [specifier]
  })

// `effect/ui/html` → effect, `@effect/platform-node/NodeServices` → @effect/platform-node
const packageOf = (specifier: string) =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')

// Every package the entry loads at startup, with one module that imports it
const loaded = (entry: string) => {
  const seen = new Set<string>()
  const packages = new Map<string, string>()
  const walk = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    if (!file.endsWith('.ts')) return
    for (const specifier of specifiers(readFileSync(file, 'utf8'))) {
      if (specifier.startsWith('.')) walk(resolve(dirname(file), specifier))
      else if (specifier.startsWith('#src/')) walk(join(ROOT, 'src', specifier.slice(5)))
      else if (!specifier.startsWith('node:') && !builtinModules.includes(specifier)) {
        packages.set(packageOf(specifier), relative(ROOT, file))
      }
    }
  }
  walk(join(ROOT, entry))
  return packages
}

describe('what the image runs', () => {
  it.each(['src/server/main.ts', 'src/garmin/cli.ts', 'src/ingest.ts', 'src/export.ts'])(
    '%s loads only production dependencies',
    (entry) => {
      const outside = [...loaded(entry)].filter(([name]) => !production.has(name))
      expect(outside).toEqual([])
    }
  )

  it('reads imports as Node does', () => {
    const source = [
      "import 'side-effect'",
      "import type { A } from 'types-only'",
      "import { type B, c } from 'values'",
      'import {',
      '  d,',
      "} from '@scope/name/deep'",
      "export * from './relative.ts'",
      "const lazy = () => import('browser-only')",
    ].join('\n')
    expect(specifiers(source)).toEqual([
      'side-effect',
      'values',
      '@scope/name/deep',
      './relative.ts',
    ])
    expect(packageOf('@scope/name/deep')).toBe('@scope/name')
    expect(packageOf('effect/ui/html')).toBe('effect')
  })
})
