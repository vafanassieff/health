import * as NodeServices from '@effect/platform-node/NodeServices'
import { describe, expect, layer } from '@effect/vitest'
import {
  Array as Arr,
  Context,
  Effect,
  FileSystem,
  Layer,
  Number as Num,
  Option,
  Order,
  Path,
  Record as Rec,
  Schema,
  String as Str,
  pipe,
} from 'effect'

import { THEMES } from '../features.ts'

import { RELIEF, SHADING } from './map/race-scene.ts'

// The two themes (public/themes): each sheet complete on its own, so a page cannot be styled in
// one and bare in the other. Both stay readable: text 4.5:1 on what it sits on (WCAG 2), each
// theme in light and in dark; marks, the palette's own bar; the phone's tab bar clear of the
// screen's edges; motion only for whoever has not asked to reduce it.

// Every declaration of a sheet with the preludes around it, the rule's selector last
const declarations = (text: string) => {
  const found: Array<{ property: string; value: string; within: ReadonlyArray<string> }> = []
  const stack: Array<string> = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (character === '{') {
      stack.push(pipe(text, Str.slice(start, index), Str.trim, Str.replaceAll(/\s+/gu, ' ')))
      start = index + 1
    } else if (character === ';' || character === '}') {
      const [property, ...rest] = pipe(text, Str.slice(start, index), Str.split(':'))
      if (rest.length > 0) {
        found.push({
          property: Str.trim(property),
          value: pipe(rest, Arr.join(':'), Str.trim),
          within: [...stack],
        })
      }
      if (character === '}') {
        stack.pop()
      }
      start = index + 1
    }
  }
  return found
}
const outsideKeyframes = (css: string) =>
  Arr.filter(
    declarations(css),
    (declaration) =>
      !Arr.some(declaration.within, (prelude) => Str.startsWith(prelude, '@keyframes'))
  )

const DARK = '@media (prefers-color-scheme: dark)'
// The custom properties a sheet sets on :root, in the light (`within` empty) or inside an at-rule
const rootTokens = (css: string, ...within: ReadonlyArray<string>): Record<string, string> =>
  Rec.fromEntries(
    pipe(
      declarations(css),
      Arr.filter(
        (d) =>
          Str.startsWith(d.property, '--') &&
          Arr.join(d.within, ' › ') === Arr.join([...within, ':root'], ' › ')
      ),
      Arr.map((d) => [Str.slice(d.property, 2), d.value])
    )
  )

// The class names a sheet has a rule for
const classesOf = (css: string) =>
  new Set(
    pipe(
      declarations(css),
      Arr.map((d) => d.within.at(-1) ?? ''),
      Arr.filter((selector) => !Str.startsWith(selector, '@')),
      Arr.flatMap((selector) =>
        Arr.map([...Str.matchAll(selector, /\.(-?[_a-z][\w-]*)/giu)], (m) => m[1] ?? '')
      )
    )
  )

const channels = (hex: string) =>
  Arr.map([1, 3, 5], (i) => Number.parseInt(Str.slice(hex, i, i + 2), 16) / 255)
const linear = (c: number) => (c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = Arr.map(channels(hex), (c) => linear(c))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
// CIE Lab (D65), for the CIEDE2000 colour difference
const lab = (hex: string) => {
  const [r = 0, g = 0, b = 0] = Arr.map(channels(hex), (c) => linear(c))
  const f = (t: number) => (t > 216 / 24_389 ? Math.cbrt(t) : (24_389 / 27 / 116) * t + 16 / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.950_47)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.088_83)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const
}

// A palette's two measures: the WCAG contrast of two of its tokens, and how far apart two look
const measures = (tokens: Record<string, string>) => {
  const color = (name: string) => {
    const hex = tokens[name]
    if (hex === undefined || !/^#[0-9a-f]{6}$/iu.test(hex)) {
      throw new Error(`no opaque --${name} on :root`)
    }
    return hex
  }
  const contrast = (a: string, b: string) => {
    const [x, y] = [luminance(color(a)), luminance(color(b))]
    return (Num.max(x, y) + 0.05) / (Num.min(x, y) + 0.05)
  }
  const deltaE = (a: string, b: string) => {
    const rad = Math.PI / 180
    const [L1, a1, b1] = lab(color(a))
    const [L2, a2, b2] = lab(color(b))
    const meanC = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
    const G = 0.5 * (1 - Math.sqrt(meanC ** 7 / (meanC ** 7 + 25 ** 7)))
    const [ap1, ap2] = [(1 + G) * a1, (1 + G) * a2]
    const [C1, C2] = [Math.hypot(ap1, b1), Math.hypot(ap2, b2)]
    const hue = (x: number, y: number) =>
      x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / rad + 360) % 360
    const [h1, h2] = [hue(ap1, b1), hue(ap2, b2)]
    let dh = h2 - h1
    if (Math.abs(dh) > 180) {
      dh -= 360 * Math.sign(dh)
    }
    const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad)
    const [L, C] = [(L1 + L2) / 2, (C1 + C2) / 2]
    const H = Math.abs(h1 - h2) > 180 ? (h1 + h2) / 2 + 180 : (h1 + h2) / 2
    const T =
      1 -
      0.17 * Math.cos((H - 30) * rad) +
      0.24 * Math.cos(2 * H * rad) +
      0.32 * Math.cos((3 * H + 6) * rad) -
      0.2 * Math.cos((4 * H - 63) * rad)
    const SL = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2)
    const SC = 1 + 0.045 * C
    const SH = 1 + 0.015 * C * T
    const RT =
      -2 *
      Math.sqrt(C ** 7 / (C ** 7 + 25 ** 7)) *
      Math.sin(60 * Math.exp(-(((H - 275) / 25) ** 2)) * rad)
    const [l, c, h] = [(L2 - L1) / SL, (C2 - C1) / SC, dH / SH]
    return Math.sqrt(l ** 2 + c ** 2 + h ** 2 + RT * c * h)
  }
  return { contrast, deltaE }
}

const TEXTS = ['ink', 'ink-2', 'muted', 'good', 'critical', 'warning-ink', 'accent']
const SERIES = ['series-1', 'series-2', 'series-3', 'series-4']
const ZONES = ['zone-1', 'zone-2', 'zone-3', 'zone-4', 'zone-5']
const STATUSES = ['good', 'critical', 'warning-ink']
// The race map's ground under the course's marks
const GROUND = [
  'page',
  'grid',
  ...Arr.map([...RELIEF, ...Rec.values(SHADING)], ([n]) => Str.slice(n, 2)),
]

// What a theme promises of its colors
interface Bar {
  // The text inks that sit on a wash (a hover, a chosen row)
  readonly onWash: ReadonlyArray<string>
  // What a chart is drawn on
  readonly chartGrounds: ReadonlyArray<string>
  // A series' or a zone's mark against its ground
  readonly mark: number
  // The boundary of a field or a button, at 3:1
  readonly boundaries: ReadonlyArray<string>
  // The status hues ΔE 20 from every series
  readonly statusApart: boolean
}

// Paper, light and dark: every color an opaque token, every mark at 3:1 on its own
const PAPER: Bar = {
  onWash: TEXTS,
  chartGrounds: ['surface', 'page'],
  mark: 3,
  boundaries: ['ring', 'axis'],
  statusApart: true,
}
// Classic: the data-viz reference palette. A mark under 3:1 there always has its words beside it
// (a legend, a label, the chart's table view) and never falls under 2:1; a status sits near the
// palette's orange and yellow, and always says its state in words. Its charts are drawn in cards;
// only the neutral inks sit on a wash; --axis is a chart's, --field a control's boundary.
const CLASSIC: Bar = {
  onWash: ['ink', 'ink-2', 'muted'],
  chartGrounds: ['surface'],
  mark: 2,
  boundaries: ['field'],
  statusApart: false,
}

// --- What the pages ask of the sheets: their class names and the custom properties they read ---

// What an opening bracket at `open` encloses, quotes skipped
const enclosed = (source: string, open: number) => {
  let depth = 0
  let quote = ''
  for (let index = open; index < source.length; index += 1) {
    const character = source[index] ?? ''
    if (quote !== '') {
      if (character === '\\') {
        index += 1
      } else if (character === quote) {
        quote = ''
      }
    } else if (character === "'" || character === '"' || character === '`') {
      quote = character
    } else if (character === '(' || character === '{') {
      depth += 1
    } else if (character === ')' || character === '}') {
      depth -= 1
      if (depth === 0) {
        return Str.slice(source, open + 1, index)
      }
    }
  }
  return ''
}

// The class names in an expression: the words of its string literals, the ones a comparison
// reads left out. A template gives its fixed words (one a ${…} ends counts, `mark${…}`; one it
// completes does not, `seg-${…}`) and the literals inside its ${…}.
const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/gu
const wordsOf = (expression: string): ReadonlyArray<string> =>
  pipe(
    [...Str.matchAll(expression, LITERAL)],
    Arr.flatMap((match) => {
      const compared =
        /[!=]==\s*$/u.test(Str.slice(expression, 0, match.index)) ||
        /^\s*[!=]==/u.test(Str.slice(expression, (match.index ?? 0) + match[0].length))
      if (compared) {
        return []
      }
      const template = match[3]
      if (template === undefined) {
        return Str.split(match[1] ?? match[2] ?? '', /\s+/u)
      }
      return [
        ...Arr.flatMap([...Str.matchAll(template, /\$\{([^}]*)\}/gu)], ([, inner = '']) =>
          wordsOf(inner)
        ),
        ...pipe(
          template,
          Str.replaceAll(/\$\{[^}]*\}/gu, '\0 '),
          Str.split(/\s+/u),
          Arr.filter((word) => !Str.endsWith(word, '-\0')),
          Arr.map((word) => Str.replace(word, '\0', ''))
        ),
      ]
    }),
    Arr.filter((word) => /^[a-z][\w-]*$/iu.test(word))
  )

// `.class(…)`, `classNames(…)`, a `class` attribute, an element's `className` set by a mount
const classWords = (source: string): ReadonlyArray<string> => [
  ...Arr.flatMap([...Str.matchAll(source, /\.class\(|\bclassNames\(/gu)], (match) =>
    wordsOf(enclosed(source, (match.index ?? 0) + match[0].length - 1))
  ),
  ...Arr.flatMap(
    [...Str.matchAll(source, /\bclass:\s*('[^']*')|\('class',\s*('[^']*')|\.className = (.*)$/gmu)],
    (match) => wordsOf(match[1] ?? match[2] ?? match[3] ?? '')
  ),
]

// Classes the markup carries that need no rule: the name of a page or of one of its parts, set
// beside the classes that style it (a hook for a test, or for a rule to come)
const HOOKS = new Set([
  // Pages
  'home',
  'hud',
  'renfo-page',
  'exercises-page',
  // Parts of a page
  'home-day',
  'body-controls',
  'body-form',
  'exercise',
  'renfo-evidence',
  // The session player's states
  'player-rest',
  'player-work',
  'player-timer',
  // Drawn by their attributes: the gauge's ring, a GPS track, a 3D move's stage before it loads
  'ring',
  'route',
  'studio-wait',
])

// The custom properties the pages read: `var(--x)` in an inline style or an SVG attribute, and a
// property's name handed to getComputedStyle (the race map, the 3D body). One with a fallback,
// or built from a variable (`--zone-${n}`), is not matched.
const propertiesIn = (source: string): ReadonlyArray<string> =>
  Arr.map(
    [...Str.matchAll(source, /var\(\s*--([a-z][\w-]*)\s*\)|['"`]--([a-z][\w-]*)['"`]/gu)],
    (match) => match[1] ?? match[2] ?? ''
  )

const SHEETS = [{ theme: 'classic' }, { theme: 'paper' }] as const

const Manifest = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

// What the tests read of the repository, once: the two sheets (their comments off) and their
// tokens, the pages' sources, the custom properties they read
const project = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = new URL('../..', import.meta.url)
  const fileOf = (file: string) => path.fromFileUrl(new URL(file, root))
  const exists = (file: string) => Effect.flatMap(fileOf(file), (found) => fs.exists(found))
  const read = (file: string) => Effect.flatMap(fileOf(file), (found) => fs.readFileString(found))
  const readIfThere = (file: string) =>
    Effect.flatMap(exists(file), (there) => (there ? read(file) : Effect.succeed('')))
  const sheet = (theme: string) =>
    Effect.map(read(`public/themes/${theme}.css`), (css) =>
      Str.replaceAll(css, /\/\*[\s\S]*?\*\//gu, '')
    )
  // The app's own source files under a directory (no tests, no test helpers)
  const sources = Effect.fnUntraced(function* (
    directory: string,
    extension: string,
    deep: boolean
  ) {
    if (!(yield* exists(directory))) {
      return []
    }
    const names = yield* fs.readDirectory(yield* fileOf(directory), { recursive: deep })
    return yield* Effect.forEach(
      Arr.filter(
        names,
        (name) =>
          Str.endsWith(name, extension) &&
          !Str.endsWith(name, '.test.ts') &&
          !Str.endsWith(name, 'testing.ts')
      ),
      (name) => read(`${directory}/${name}`)
    )
  })
  const classic = yield* sheet('classic')
  const paper = yield* sheet('paper')
  const classicLight = rootTokens(classic)
  const paperLight = rootTokens(paper)
  // The pages
  const ui = yield* sources('src/ui', '.ts', true)
  const anatomy = yield* sources('src/anatomy', '.ts', false)
  return {
    exists,
    read,
    readIfThere,
    css: { classic, paper },
    tokens: {
      paperLight,
      paperDark: { ...paperLight, ...rootTokens(paper, DARK) },
      classicLight,
      classicDark: { ...classicLight, ...rootTokens(classic, DARK) },
    },
    ui,
    // The custom properties the pages read
    properties: new Set([
      ...Arr.flatMap([...ui, ...anatomy], (source) => propertiesIn(source)),
      // Built by number (charts/parts.ts)
      ...Arr.flatMap(ZONES, (zone) => [zone, `${zone}-ink`]),
    ]),
  }
})

class Project extends Context.Service<Project, Effect.Success<typeof project>>()(
  'ui/themes.test/Project'
) {
  static readonly layer = Layer.effect(Project, project).pipe(Layer.provide(NodeServices.layer))
}

layer(Project.layer)((test) => {
  describe.for([
    { name: 'paper, light', palette: 'paperLight', bar: PAPER },
    { name: 'paper, dark', palette: 'paperDark', bar: PAPER },
    { name: 'classic, light', palette: 'classicLight', bar: CLASSIC },
    { name: 'classic, dark', palette: 'classicDark', bar: CLASSIC },
  ] as const)('the palette of $name', ({ palette, bar }) => {
    const measured = Effect.map(Project, ({ tokens }) => measures(tokens[palette]))

    test.effect('keeps text at 4.5:1 on every surface and on every fill', () =>
      Effect.gen(function* () {
        const { contrast } = yield* measured
        for (const text of TEXTS) {
          for (const surface of ['page', 'surface']) {
            expect(contrast(text, surface), `--${text} on --${surface}`).toBeGreaterThanOrEqual(4.5)
          }
        }
        for (const text of bar.onWash) {
          expect(contrast(text, 'wash'), `--${text} on --wash`).toBeGreaterThanOrEqual(4.5)
        }
        for (const fill of ['accent', ...SERIES, ...ZONES]) {
          expect(
            contrast(`${fill}-ink`, fill),
            `--${fill}-ink on --${fill}`
          ).toBeGreaterThanOrEqual(4.5)
        }
      })
    )

    test.effect('keeps marks at the palette’s bar and control boundaries at 3:1', () =>
      Effect.gen(function* () {
        const { contrast } = yield* measured
        for (const mark of [...SERIES, ...ZONES]) {
          for (const ground of bar.chartGrounds) {
            expect(contrast(mark, ground), `--${mark} on --${ground}`).toBeGreaterThanOrEqual(
              bar.mark
            )
          }
        }
        for (const boundary of bar.boundaries) {
          for (const surface of ['surface', 'page']) {
            expect(
              contrast(boundary, surface),
              `--${boundary} on --${surface}`
            ).toBeGreaterThanOrEqual(3)
          }
        }
        // The gauge: its arcs on their track, its ticks on the card
        for (const arc of ['series-1', 'series-3']) {
          expect(contrast(arc, 'grid'), `--${arc} on --grid`).toBeGreaterThanOrEqual(bar.mark)
        }
        expect(contrast('ink-2', 'surface')).toBeGreaterThanOrEqual(3)
      })
    )

    test.effect('keeps the series apart, and the status hues apart from them', () =>
      Effect.gen(function* () {
        const { deltaE } = yield* measured
        for (const [index, a] of SERIES.entries()) {
          for (const b of SERIES.slice(index + 1)) {
            expect(deltaE(a, b), `--${a} vs --${b}`).toBeGreaterThanOrEqual(20)
          }
        }
        if (!bar.statusApart) {
          return
        }
        for (const status of STATUSES) {
          for (const series of SERIES) {
            expect(deltaE(status, series), `--${status} vs --${series}`).toBeGreaterThanOrEqual(20)
          }
        }
      })
    )

    test.effect('keeps the course marks readable on every ground color of the race map', () =>
      Effect.gen(function* () {
        const { contrast } = yield* measured
        // The casing puts --page next to each mark; past it, the hillshade and the distance fog
        // blend these in sRGB with weights summing to at most 1, so no blend is lighter than its
        // lightest color nor darker than its darkest: the ends of the list bound them all
        // (The relief only: the aerial photos have no palette, so on them --page in the casing is
        // the whole contrast, the 'page' row below)
        for (const surface of GROUND) {
          for (const mark of ['warning-ink', 'critical', 'accent']) {
            expect(contrast(mark, surface), `--${mark} on --${surface}`).toBeGreaterThanOrEqual(3)
          }
          for (const mark of ['series-1', 'series-3']) {
            expect(contrast(mark, surface), `--${mark} on --${surface}`).toBeGreaterThanOrEqual(
              bar.mark
            )
          }
        }
      })
    )
  })

  describe('the tokens', () => {
    test.effect.each(SHEETS)(
      'gives $theme a dark value for every color, and nothing the light lacks',
      ({ theme }) =>
        Effect.gen(function* () {
          const { css } = yield* Project
          const [light, dark] = [rootTokens(css[theme]), rootTokens(css[theme], DARK)]
          const colors = pipe(
            Rec.toEntries(light),
            Arr.filter(([, value]) => /^(?:#|rgba?\()/u.test(value)),
            Arr.map(([name]) => name)
          )
          expect(colors.length).toBeGreaterThan(30)
          expect(Arr.filter(colors, (name) => dark[name] === undefined)).toStrictEqual([])
          expect(Arr.filter(Rec.keys(dark), (name) => light[name] === undefined)).toStrictEqual([])
          // The browser's own parts (fields, scrollbars) follow
          const scheme = (...within: ReadonlyArray<string>) =>
            pipe(
              declarations(css[theme]),
              Arr.findFirst(
                (d) =>
                  d.property === 'color-scheme' &&
                  Arr.join(d.within, ' › ') === Arr.join([...within, ':root'], ' › ')
              ),
              Option.map((d) => d.value),
              Option.getOrUndefined
            )
          expect([scheme(), scheme(DARK)]).toStrictEqual(['light', 'dark'])
        })
    )

    test.effect('gives the race map paper’s ground colors as fallbacks', () =>
      Effect.gen(function* () {
        const { tokens } = yield* Project
        for (const [name, hex] of [...RELIEF, ...Rec.values(SHADING)]) {
          expect(hex, name).toBe(tokens.paperLight[Str.slice(name, 2)])
        }
      })
    )

    test.effect('styles the OAuth pages with paper’s values, light and dark', () =>
      Effect.gen(function* () {
        const { readIfThere, tokens } = yield* Project
        // Plain HTML from the server, with a copy of the tokens they use: the light ones, then
        // the dark ones in their media query
        const copyOf = (text: string) =>
          Rec.fromEntries(
            Arr.map([...Str.matchAll(text, /--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/giu)], (m) => [
              m[1] ?? '',
              m[2] ?? '',
            ])
          )
        const sources = Arr.filter(
          yield* Effect.forEach(['src/server/oauth.ts'], readIfThere),
          (source) => source !== ''
        )
        expect(sources.length).toBeGreaterThan(0)
        for (const source of sources) {
          const [light, night = ''] = Str.split(source, '@media(prefers-color-scheme:dark)')
          const [copy, dark] = [copyOf(light), copyOf(/^\{:root\{[^}]*\}/u.exec(night)?.[0] ?? '')]
          expect(Rec.keys(copy).length).toBeGreaterThan(5)
          expect(Rec.keys(dark)).toStrictEqual(Rec.keys(copy))
          for (const [name, hex] of Rec.toEntries(copy)) {
            expect(hex, `--${name}`).toBe(tokens.paperLight[name])
          }
          for (const [name, hex] of Rec.toEntries(dark)) {
            expect(hex, `--${name} at night`).toBe(tokens.paperDark[name])
          }
        }
      })
    )

    test.effect('leaves the browser the page’s colour, and gives the home screen a page’s', () =>
      Effect.gen(function* () {
        const { read, tokens } = yield* Project
        // Each theme has two --page, and a head's meta carries no media: the head (ui/app.ts)
        // names no theme-color, and the browser takes the page's background
        expect(yield* read('src/ui/app.ts')).not.toMatch(/name: 'theme-color'/u)
        const manifest = yield* Schema.decodeEffect(Manifest)(
          yield* read('public/manifest.webmanifest')
        )
        expect([tokens.paperLight['page'], tokens.classicLight['page']]).toContain(
          manifest['theme_color']
        )
        expect(manifest['background_color']).toBe(manifest['theme_color'])
      })
    )
  })

  describe('the two sheets', () => {
    test.effect('has one sheet per theme', () =>
      Effect.sync(() => {
        expect(Arr.sort(THEMES, Order.String)).toStrictEqual(
          pipe(
            SHEETS,
            Arr.map(({ theme }) => theme),
            Arr.sortBy(Order.String)
          )
        )
      })
    )

    test.effect('styles the same classes in both', () =>
      Effect.gen(function* () {
        const { css } = yield* Project
        const [inClassic, inPaper] = [classesOf(css.classic), classesOf(css.paper)]
        expect(inClassic.size).toBeGreaterThan(150)
        expect(Arr.filter([...inClassic], (name) => !inPaper.has(name))).toStrictEqual([])
        expect(Arr.filter([...inPaper], (name) => !inClassic.has(name))).toStrictEqual([])
      })
    )

    test.effect('finds the pages’ classes and properties', () =>
      Effect.gen(function* () {
        const { properties, ui } = yield* Project
        // The reading above still reads: a page's classes, a chart's color, the race map's ground
        const used = new Set(Arr.flatMap(ui, (source) => classWords(source)))
        for (const name of ['shell', 'active', 'choice', 'card', 'muted']) {
          expect(used, name).toContain(name)
        }
        for (const name of ['series-1', 'relief-1', 'zone-5-ink']) {
          expect(properties, name).toContain(name)
        }
      })
    )

    test.effect.each(SHEETS)('styles every class the pages use, in $theme', ({ theme }) =>
      Effect.gen(function* () {
        const { css, ui } = yield* Project
        const styled = classesOf(css[theme])
        const used = new Set(Arr.flatMap(ui, (source) => classWords(source)))
        expect(
          pipe(
            [...used],
            Arr.filter((name) => !styled.has(name) && !HOOKS.has(name)),
            Arr.sortBy(Order.String)
          )
        ).toStrictEqual([])
        // A hook that got a rule is no longer one
        expect(Arr.filter([...HOOKS], (name) => styled.has(name))).toStrictEqual([])
      })
    )

    test.effect.each(SHEETS)(
      'defines every custom property the pages read, in $theme',
      ({ theme }) =>
        Effect.gen(function* () {
          const { css, properties } = yield* Project
          const root = rootTokens(css[theme])
          expect(
            pipe(
              [...properties],
              Arr.filter((name) => root[name] === undefined),
              Arr.sortBy(Order.String)
            )
          ).toStrictEqual([])
        })
    )

    test.effect.each(SHEETS)('defines every custom property it uses, in $theme', ({ theme }) =>
      Effect.gen(function* () {
        const sheet = (yield* Project).css[theme]
        const defined = new Set(
          pipe(
            declarations(sheet),
            Arr.filter((d) => Str.startsWith(d.property, '--')),
            Arr.map((d) => Str.slice(d.property, 2))
          )
        )
        const used = Arr.map(
          [...Str.matchAll(sheet, /var\(\s*--([\w-]+)\s*\)/gu)],
          (match) => match[1] ?? ''
        )
        expect(used.length).toBeGreaterThan(100)
        expect(Arr.filter([...new Set(used)], (name) => !defined.has(name))).toStrictEqual([])
      })
    )

    test.effect.each(SHEETS)('fetches nothing but the app’s own files, in $theme', ({ theme }) =>
      Effect.gen(function* () {
        const { css, exists } = yield* Project
        // A sheet lives under /themes: a relative URL would resolve there
        for (const [, url = ''] of Str.matchAll(css[theme], /url\(\s*['"]?([^'")]+)/gu)) {
          expect(Str.startsWith(url, '/'), url).toBe(true)
          expect(yield* exists(`public${url}`), url).toBe(true)
        }
      })
    )
  })

  describe.for(SHEETS)('the motion in $theme', ({ theme }) => {
    const sheet = Effect.map(Project, ({ css }) => outsideKeyframes(css[theme]))

    test.effect('moves only under prefers-reduced-motion: no-preference', () =>
      Effect.gen(function* () {
        const rules = yield* sheet
        for (const declaration of Arr.filter(rules, (d) =>
          /^(?:animation|transition)/u.test(d.property)
        )) {
          expect(
            Arr.some(
              declaration.within,
              (prelude) =>
                Str.replaceAll(prelude, /\s/gu, '') ===
                '@media(prefers-reduced-motion:no-preference)'
            ),
            `${declaration.property} in ${Arr.join(declaration.within, ' › ')}`
          ).toBe(true)
        }
      })
    )

    test.effect('never hides content behind an animation', () =>
      Effect.gen(function* () {
        const rules = yield* sheet
        const opacities = Arr.filter(rules, (d) => d.property === 'opacity')
        expect(opacities.length).toBeGreaterThan(0)
        for (const declaration of opacities) {
          expect(Number(declaration.value), Arr.join(declaration.within, ' › ')).not.toBe(0)
        }
      })
    )
  })

  describe.for(SHEETS)('the $theme sheet on a phone', ({ theme }) => {
    const PHONE = '@media (max-width: 720px)'
    const COARSE = '@media (pointer: coarse)'
    // The sheet's rules, and a property's value in a rule under a prelude
    const sheet = Effect.map(Project, ({ css }) => {
      const rules = outsideKeyframes(css[theme])
      const at = (prelude: string, selector: string, property: string) =>
        pipe(
          Arr.findFirst(
            rules,
            (d) =>
              d.within.includes(prelude) && d.within.at(-1) === selector && d.property === property
          ),
          Option.map((d) => d.value),
          Option.getOrElse(() => '')
        )
      return { rules, at }
    })

    test.effect(
      'keeps the tab bar and the fullscreen map’s controls clear of the notch and home indicator',
      () =>
        Effect.gen(function* () {
          const { rules, at } = yield* sheet
          expect(at(PHONE, '.tabs', 'padding')).toContain('env(safe-area-inset-bottom)')
          expect(at(PHONE, '.tabs', 'min-height')).toContain('env(safe-area-inset-bottom)')
          // The page's last line stays above the bar
          expect(at(PHONE, '.shell', 'padding')).toContain('var(--tab-bar)')
          const corners = Arr.filter(rules, (d) =>
            Str.startsWith(d.within.at(-1) ?? '', '.maplibregl-pseudo-fullscreen')
          )
          for (const side of ['top', 'bottom', 'left', 'right']) {
            const corner = Option.getOrUndefined(Arr.findFirst(corners, (d) => d.property === side))
            expect(corner?.value, side).toBe(`env(safe-area-inset-${side})`)
            expect(corner?.within, side).toHaveLength(1)
          }
        })
    )

    test.effect('shows the tab bar on a phone only, the Réglages menu once opened', () =>
      Effect.gen(function* () {
        const { rules, at } = yield* sheet
        const hidden = Option.getOrUndefined(
          Arr.findFirst(
            rules,
            (d) => d.within.length === 1 && Str.split(d.within[0] ?? '', ', ').includes('.tabs')
          )
        )
        expect(hidden?.within[0]).toContain('.menu')
        expect(hidden).toMatchObject({ property: 'display', value: 'none' })
        expect(at(PHONE, '.tabs', 'position')).toBe('fixed')
        // The header's tabs give way to the tab bar; Réglages stays, its menu at every width
        expect(at(PHONE, '.top nav', 'display')).toBe('none')
        const open = Arr.filter(
          rules,
          (d) => d.within.at(-1) === '.menu:popover-open' && d.property === 'display'
        )
        expect(Arr.map(open, (d) => [d.within.length, d.value])).toStrictEqual([[1, 'grid']])
      })
    )

    test.effect(
      'leaves MapLibre’s attribution toggle (a summary drawn as an icon) at its own size',
      () =>
        Effect.gen(function* () {
          const { rules } = yield* sheet
          const sized = pipe(
            rules,
            Arr.filter(
              (d) => d.within.includes(COARSE) && /^min-(?:height|width)$/u.test(d.property)
            ),
            Arr.flatMap((d) => Str.split(d.within.at(-1) ?? '', /,(?![^(]*\))/u)),
            Arr.filter((selector) => Str.includes(selector, 'summary'))
          )
          expect(sized.length).toBeGreaterThan(0)
          for (const selector of sized) {
            expect(selector).toContain(':not(.maplibregl-ctrl-attrib-button)')
          }
        })
    )

    test.effect(
      'puts the tab bar above everything the page stacks, the 3D view’s labels included',
      () =>
        Effect.gen(function* () {
          const { rules, at } = yield* sheet
          // The labels of the 3D body stack from 0 to 10 (ui/body/scene.ts)
          const LABELS = 10
          const bar = Number(at(PHONE, '.tabs', 'z-index'))
          const others = pipe(
            rules,
            Arr.filter((d) => d.property === 'z-index' && d.within.at(-1) !== '.tabs'),
            Arr.map((d) => Number(d.value))
          )
          expect(others.length).toBeGreaterThan(0)
          expect(bar).toBeGreaterThan(Math.max(...others, LABELS))
          // MapLibre's cooperative-gesture overlay is at 99999: the map keeps it inside
          expect(at(PHONE, '.race-map-canvas', 'isolation')).toBe('isolate')
        })
    )

    test.effect(
      'sizes every field at 16px on touch, after every font set on one (iOS zooms under 16px)',
      () =>
        Effect.gen(function* () {
          const { rules } = yield* sheet
          const fields = /\b(?:input|select|textarea)\b/u
          const sixteen = Option.getOrElse(
            Arr.findFirstIndex(
              rules,
              (d) =>
                d.within.includes(COARSE) &&
                fields.test(d.within.at(-1) ?? '') &&
                d.property === 'font-size' &&
                d.value === '16px'
            ),
            () => -1
          )
          expect(sixteen).toBeGreaterThan(-1)
          const later = Arr.filter(
            rules.slice(sixteen + 1),
            (d) => fields.test(d.within.at(-1) ?? '') && /^font(?:-size)?$/u.test(d.property)
          )
          expect(later).toStrictEqual([])
        })
    )

    test.effect('never asks a grid column for more than a card holds at 375px', () =>
      Effect.gen(function* () {
        const { rules } = yield* sheet
        // 375 − 2 × 16 (the phone gutters) − 2 × 16 (a card's padding)
        const card = 375 - 2 * 16 - 2 * 16
        for (const d of Arr.filter(rules, (x) => x.property === 'grid-template-columns')) {
          for (const [, px] of Str.matchAll(d.value, /minmax\((\d+)px/gu)) {
            expect(Number(px), `${Arr.join(d.within, ' › ')}: ${d.value}`).toBeLessThanOrEqual(card)
          }
        }
      })
    )
  })
})
