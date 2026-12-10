import { existsSync, readdirSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { RELIEF, SHADING } from '../components/race-scene.ts'
import { THEMES } from '../features.ts'

// The two themes (public/themes): each sheet complete on its own, so a page cannot be styled in
// one and bare in the other. Both stay readable: text 4.5:1 on what it sits on (WCAG 2), classic
// in light and in dark; marks, the palette's own bar; the phone's tab bar clear of the screen's
// edges; motion only for whoever has not asked to reduce it.

const ROOT = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8')
const readIfThere = (path: string) => (existsSync(new URL(path, ROOT)) ? read(path) : '')
const sheet = (theme: string) =>
  read(`public/themes/${theme}.css`).replaceAll(/\/\*[\s\S]*?\*\//gu, '')

const classic = sheet('classic')
const paper = sheet('paper')
const SHEETS = [
  { theme: 'classic', css: classic },
  { theme: 'paper', css: paper },
]

// Every declaration of a sheet with the preludes around it, the rule's selector last
const declarations = (text: string) => {
  const found: Array<{ property: string; value: string; within: ReadonlyArray<string> }> = []
  const stack: Array<string> = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (character === '{') {
      stack.push(text.slice(start, index).trim().replaceAll(/\s+/gu, ' '))
      start = index + 1
    } else if (character === ';' || character === '}') {
      const [property, ...rest] = text.slice(start, index).split(':')
      if (rest.length > 0 && property !== undefined) {
        found.push({ property: property.trim(), value: rest.join(':').trim(), within: [...stack] })
      }
      if (character === '}') stack.pop()
      start = index + 1
    }
  }
  return found
}
const outsideKeyframes = (css: string) =>
  declarations(css).filter(
    (declaration) => !declaration.within.some((prelude) => prelude.startsWith('@keyframes'))
  )

const DARK = '@media (prefers-color-scheme: dark)'
// The custom properties a sheet sets on :root, in the light (`within` empty) or inside an at-rule
const rootTokens = (css: string, ...within: ReadonlyArray<string>): Record<string, string> =>
  Object.fromEntries(
    declarations(css)
      .filter(
        (d) =>
          d.property.startsWith('--') && d.within.join(' › ') === [...within, ':root'].join(' › ')
      )
      .map((d) => [d.property.slice(2), d.value])
  )

// The class names a sheet has a rule for
const classesOf = (css: string) =>
  new Set(
    declarations(css)
      .map((d) => d.within.at(-1) ?? '')
      .filter((selector) => !selector.startsWith('@'))
      .flatMap((selector) => [...selector.matchAll(/\.(-?[_a-z][\w-]*)/giu)].map((m) => m[1] ?? ''))
  )

const channels = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
const linear = (c: number) => (c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = channels(hex).map((c) => linear(c))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
// CIE Lab (D65), for the CIEDE2000 colour difference
const lab = (hex: string) => {
  const [r = 0, g = 0, b = 0] = channels(hex).map((c) => linear(c))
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
    const [hi, lo] = [luminance(color(a)), luminance(color(b))].toSorted((x, y) => y - x)
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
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
    if (Math.abs(dh) > 180) dh -= 360 * Math.sign(dh)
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
const GROUND = ['page', 'grid', ...[...RELIEF, ...Object.values(SHADING)].map(([n]) => n.slice(2))]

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

// Paper: every color an opaque token, every mark at 3:1 on its own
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

const paperTokens = rootTokens(paper)
const classicLight = rootTokens(classic)
const classicDark = { ...classicLight, ...rootTokens(classic, DARK) }

describe.each([
  { name: 'paper', tokens: paperTokens, bar: PAPER },
  { name: 'classic, light', tokens: classicLight, bar: CLASSIC },
  { name: 'classic, dark', tokens: classicDark, bar: CLASSIC },
])('the palette of $name', ({ tokens, bar }) => {
  const { contrast, deltaE } = measures(tokens)

  it('keeps text at 4.5:1 on every surface and on every fill', () => {
    for (const text of TEXTS) {
      for (const surface of ['page', 'surface']) {
        expect(contrast(text, surface), `--${text} on --${surface}`).toBeGreaterThanOrEqual(4.5)
      }
    }
    for (const text of bar.onWash) {
      expect(contrast(text, 'wash'), `--${text} on --wash`).toBeGreaterThanOrEqual(4.5)
    }
    for (const fill of ['accent', ...SERIES, ...ZONES]) {
      expect(contrast(`${fill}-ink`, fill), `--${fill}-ink on --${fill}`).toBeGreaterThanOrEqual(
        4.5
      )
    }
  })

  it('keeps marks at the palette’s bar and control boundaries at 3:1', () => {
    for (const mark of [...SERIES, ...ZONES]) {
      for (const ground of bar.chartGrounds) {
        expect(contrast(mark, ground), `--${mark} on --${ground}`).toBeGreaterThanOrEqual(bar.mark)
      }
    }
    for (const boundary of bar.boundaries) {
      for (const surface of ['surface', 'page']) {
        expect(contrast(boundary, surface), `--${boundary} on --${surface}`).toBeGreaterThanOrEqual(
          3
        )
      }
    }
    // The gauge: its arcs on their track, its ticks on the card
    for (const arc of ['series-1', 'series-3']) {
      expect(contrast(arc, 'grid'), `--${arc} on --grid`).toBeGreaterThanOrEqual(bar.mark)
    }
    expect(contrast('ink-2', 'surface')).toBeGreaterThanOrEqual(3)
  })

  it('keeps the series apart, and the status hues apart from them', () => {
    for (const [index, a] of SERIES.entries()) {
      for (const b of SERIES.slice(index + 1)) {
        expect(deltaE(a, b), `--${a} vs --${b}`).toBeGreaterThanOrEqual(20)
      }
    }
    if (!bar.statusApart) return
    for (const status of STATUSES) {
      for (const series of SERIES) {
        expect(deltaE(status, series), `--${status} vs --${series}`).toBeGreaterThanOrEqual(20)
      }
    }
  })

  it('keeps the course marks readable on every ground color of the race map', () => {
    // The casing puts --page next to each mark; past it, the hillshade and the distance fog blend
    // these in sRGB with weights summing to at most 1, so no blend is lighter than its lightest
    // color nor darker than its darkest: the ends of the list bound them all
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
})

describe('the tokens', () => {
  it('gives classic a dark value for every color, and nothing the light lacks', () => {
    const dark = rootTokens(classic, DARK)
    const colors = Object.entries(classicLight)
      .filter(([, value]) => /^(?:#|rgba?\()/u.test(value))
      .map(([name]) => name)
    expect(colors.length).toBeGreaterThan(30)
    expect(colors.filter((name) => dark[name] === undefined)).toEqual([])
    expect(Object.keys(dark).filter((name) => classicLight[name] === undefined)).toEqual([])
  })

  it('gives the race map paper’s ground colors as fallbacks', () => {
    for (const [name, hex] of [...RELIEF, ...Object.values(SHADING)]) {
      expect(hex, name).toBe(paperTokens[name.slice(2)])
    }
  })

  it('styles the OAuth pages with paper’s values', () => {
    // Plain HTML from the server, with a copy of the tokens they use
    const copies = ['src/server/oauth.ts', 'src/oauth/http.ts']
      .map((path) => readIfThere(path))
      .filter((source) => source !== '')
      .map((source) =>
        Object.fromEntries(
          [...source.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/giu)].map((m) => [
            m[1] ?? '',
            m[2] ?? '',
          ])
        )
      )
    expect(copies.length).toBeGreaterThan(0)
    for (const copy of copies) {
      expect(Object.keys(copy).length).toBeGreaterThan(5)
      for (const [name, hex] of Object.entries(copy))
        expect(hex, `--${name}`).toBe(paperTokens[name])
    }
  })

  it('gives the browser and the home screen a page’s colour', () => {
    // Paper names its --page in the head (ui/App.ts); classic has two and names none
    const named = /name: 'theme-color', content: '(#[0-9a-f]{6})'/u.exec(read('src/ui/App.ts'))
    expect(named?.[1]).toBe(paperTokens['page'])
    const manifest = JSON.parse(read('public/manifest.webmanifest')) as Record<string, unknown>
    expect([paperTokens['page'], classicLight['page']]).toContain(manifest['theme_color'])
    expect(manifest['background_color']).toBe(manifest['theme_color'])
  })
})

// --- What the pages ask of the sheets: their class names and the custom properties they read ---

// The app's own source files under a directory (no tests, no test helpers)
const sources = (directory: string, extension: string, deep: boolean): ReadonlyArray<string> =>
  existsSync(new URL(directory, ROOT))
    ? readdirSync(new URL(directory, ROOT), { recursive: deep, encoding: 'utf8' })
        .filter(
          (name) =>
            name.endsWith(extension) && !name.endsWith('.test.ts') && !name.endsWith('testing.ts')
        )
        .map((name) => read(`${directory}/${name}`))
    : []
// The pages in Effect UI and, until they are all ported, the old ones in React
const UI = sources('src/ui', '.ts', true)
const REACT = [...sources('src/routes', '.tsx', false), ...sources('src/components', '.tsx', false)]

// What an opening bracket at `open` encloses, quotes skipped
const enclosed = (source: string, open: number) => {
  let depth = 0
  let quote = ''
  for (let index = open; index < source.length; index += 1) {
    const character = source[index] ?? ''
    if (quote !== '') {
      if (character === '\\') index += 1
      else if (character === quote) quote = ''
    } else if (character === "'" || character === '"' || character === '`') {
      quote = character
    } else if (character === '(' || character === '{') {
      depth += 1
    } else if (character === ')' || character === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, index)
    }
  }
  return ''
}

// The class names in an expression: the words of its string literals, the ones a comparison
// reads left out. A template gives its fixed words (one a ${…} ends counts, `mark${…}`; one it
// completes does not, `seg-${…}`) and the literals inside its ${…}.
const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/gu
const wordsOf = (expression: string): ReadonlyArray<string> =>
  [...expression.matchAll(LITERAL)]
    .flatMap((match) => {
      const compared =
        /[!=]==\s*$/u.test(expression.slice(0, match.index)) ||
        /^\s*[!=]==/u.test(expression.slice(match.index + match[0].length))
      if (compared) return []
      const template = match[3]
      if (template === undefined) return (match[1] ?? match[2] ?? '').split(/\s+/u)
      return [
        ...[...template.matchAll(/\$\{([^}]*)\}/gu)].flatMap(([, inner = '']) => wordsOf(inner)),
        ...template
          .replaceAll(/\$\{[^}]*\}/gu, '\0 ')
          .split(/\s+/u)
          .filter((word) => !word.endsWith('-\0'))
          .map((word) => word.replace('\0', '')),
      ]
    })
    .filter((word) => /^[a-z][\w-]*$/iu.test(word))

// Effect UI: `.class(…)`, `classNames(…)`, a `class` attribute. React: `className`.
const classWords = (source: string): ReadonlyArray<string> => [
  ...[...source.matchAll(/\.class\(|\bclassNames\(|\bclassName=\{/gu)].flatMap((match) =>
    wordsOf(enclosed(source, match.index + match[0].length - 1))
  ),
  ...[
    ...source.matchAll(
      /\bclassName=("[^"]*")|\bclass:\s*('[^']*')|\('class',\s*('[^']*')|\.className = (.*)$/gmu
    ),
  ].flatMap((match) => wordsOf(match[1] ?? match[2] ?? match[3] ?? match[4] ?? '')),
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
  // Drawn by their attributes: the gauge's ring, a GPS track, a 3D move before it loads
  'ring',
  'route',
  'move3d-wait',
])

// The custom properties the pages read: `var(--x)` in an inline style or an SVG attribute, and a
// property's name handed to getComputedStyle (the race map, the 3D body). One with a fallback,
// or built from a variable (`--zone-${n}`), is not matched.
const propertiesIn = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(/var\(\s*--([a-z][\w-]*)\s*\)|['"`]--([a-z][\w-]*)['"`]/gu)].map(
    (match) => match[1] ?? match[2] ?? ''
  )
const READ = new Set([
  ...[
    ...UI,
    ...REACT,
    ...sources('src/components', '.ts', false),
    ...sources('src/anatomy', '.ts', false),
  ].flatMap((source) => propertiesIn(source)),
  // Built by number (components/parts.ts)
  ...ZONES.flatMap((zone) => [zone, `${zone}-ink`]),
])

describe('the two sheets', () => {
  it('has one sheet per theme', () => {
    expect(THEMES.toSorted()).toEqual(SHEETS.map(({ theme }) => theme).toSorted())
  })

  it('styles the same classes in both', () => {
    const [inClassic, inPaper] = [classesOf(classic), classesOf(paper)]
    expect(inClassic.size).toBeGreaterThan(150)
    expect([...inClassic].filter((name) => !inPaper.has(name))).toEqual([])
    expect([...inPaper].filter((name) => !inClassic.has(name))).toEqual([])
  })

  it('finds the pages’ classes and properties', () => {
    // The reading above still reads: a page's classes, a chart's color, the race map's ground
    const used = new Set([...UI, ...REACT].flatMap((source) => classWords(source)))
    for (const name of ['shell', 'active', 'choice', 'card', 'muted']) {
      expect(used, name).toContain(name)
    }
    for (const name of ['series-1', 'relief-1', 'zone-5-ink']) expect(READ, name).toContain(name)
  })

  it.each(SHEETS)('styles every class the pages use, in $theme', ({ css }) => {
    const styled = classesOf(css)
    const used = new Set([...UI, ...REACT].flatMap((source) => classWords(source)))
    expect([...used].filter((name) => !styled.has(name) && !HOOKS.has(name)).toSorted()).toEqual([])
    // A hook that got a rule is no longer one
    expect([...HOOKS].filter((name) => styled.has(name))).toEqual([])
  })

  it.each(SHEETS)('defines every custom property the pages read, in $theme', ({ css }) => {
    const root = rootTokens(css)
    expect([...READ].filter((name) => root[name] === undefined).toSorted()).toEqual([])
  })

  it.each(SHEETS)('defines every custom property it uses, in $theme', ({ css }) => {
    const defined = new Set(
      declarations(css)
        .filter((d) => d.property.startsWith('--'))
        .map((d) => d.property.slice(2))
    )
    const used = [...css.matchAll(/var\(\s*--([\w-]+)\s*\)/gu)].map((match) => match[1] ?? '')
    expect(used.length).toBeGreaterThan(100)
    expect([...new Set(used)].filter((name) => !defined.has(name))).toEqual([])
  })

  it.each(SHEETS)('fetches nothing but the app’s own files, in $theme', ({ css }) => {
    // A sheet lives under /themes: a relative URL would resolve there
    for (const [, url = ''] of css.matchAll(/url\(\s*['"]?([^'")]+)/gu)) {
      expect(url.startsWith('/'), url).toBe(true)
      expect(existsSync(new URL(`public${url}`, ROOT)), url).toBe(true)
    }
  })
})

describe.each(SHEETS)('the motion in $theme', ({ css }) => {
  const rules = outsideKeyframes(css)

  it('moves only under prefers-reduced-motion: no-preference', () => {
    for (const declaration of rules.filter((d) => /^(?:animation|transition)/u.test(d.property))) {
      expect(
        declaration.within.some(
          (prelude) =>
            prelude.replaceAll(/\s/gu, '') === '@media(prefers-reduced-motion:no-preference)'
        ),
        `${declaration.property} in ${declaration.within.join(' › ')}`
      ).toBe(true)
    }
  })

  it('never hides content behind an animation', () => {
    const opacities = rules.filter((d) => d.property === 'opacity')
    expect(opacities.length).toBeGreaterThan(0)
    for (const declaration of opacities) {
      expect(Number(declaration.value), declaration.within.join(' › ')).not.toBe(0)
    }
  })
})

describe.each(SHEETS)('the $theme sheet on a phone', ({ css }) => {
  const PHONE = '@media (max-width: 720px)'
  const COARSE = '@media (pointer: coarse)'
  const rules = outsideKeyframes(css)
  const at = (prelude: string, selector: string, property: string) =>
    rules.find(
      (d) => d.within.includes(prelude) && d.within.at(-1) === selector && d.property === property
    )?.value ?? ''

  it('keeps the tab bar and the fullscreen map’s controls clear of the notch and home indicator', () => {
    expect(at(PHONE, '.tabs', 'padding')).toContain('env(safe-area-inset-bottom)')
    expect(at(PHONE, '.tabs', 'min-height')).toContain('env(safe-area-inset-bottom)')
    // The page's last line stays above the bar
    expect(at(PHONE, '.shell', 'padding')).toContain('var(--tab-bar)')
    const corners = rules.filter((d) =>
      d.within.at(-1)?.startsWith('.maplibregl-pseudo-fullscreen')
    )
    for (const side of ['top', 'bottom', 'left', 'right']) {
      const corner = corners.find((d) => d.property === side)
      expect(corner?.value, side).toBe(`env(safe-area-inset-${side})`)
      expect(corner?.within, side).toHaveLength(1)
    }
  })

  it('shows the tab bar and its sheet on a phone only', () => {
    const hidden = rules.find(
      (d) => d.within.length === 1 && d.within[0]?.split(', ').includes('.tabs') === true
    )
    expect(hidden?.within[0]).toContain('.sheet')
    expect(hidden).toMatchObject({ property: 'display', value: 'none' })
    expect(at(PHONE, '.tabs', 'position')).toBe('fixed')
    expect(at(PHONE, '.sheet:popover-open', 'display')).toBe('grid')
    expect(at(PHONE, '.top nav, .top form', 'display')).toBe('none')
  })

  it('leaves MapLibre’s attribution toggle (a summary drawn as an icon) at its own size', () => {
    const sized = rules
      .filter((d) => d.within.includes(COARSE) && /^min-(?:height|width)$/u.test(d.property))
      .flatMap((d) => (d.within.at(-1) ?? '').split(/,(?![^(]*\))/u))
      .filter((selector) => selector.includes('summary'))
    expect(sized.length).toBeGreaterThan(0)
    for (const selector of sized) {
      expect(selector).toContain(':not(.maplibregl-ctrl-attrib-button)')
    }
  })

  it('puts the tab bar above everything the page stacks, the 3D view’s labels included', () => {
    // The labels of the 3D body stack from 0 to 10 (ui/body/scene.ts)
    const LABELS = 10
    const bar = Number(at(PHONE, '.tabs', 'z-index'))
    const others = rules
      .filter((d) => d.property === 'z-index' && d.within.at(-1) !== '.tabs')
      .map((d) => Number(d.value))
    expect(others.length).toBeGreaterThan(0)
    expect(bar).toBeGreaterThan(Math.max(...others, LABELS))
    // MapLibre's cooperative-gesture overlay is at 99999: the map keeps it inside
    expect(at(PHONE, '.race-map-canvas', 'isolation')).toBe('isolate')
  })

  it('sizes every field at 16px on touch, after every font set on one (iOS zooms under 16px)', () => {
    const fields = /\b(?:input|select|textarea)\b/u
    const sixteen = rules.findIndex(
      (d) =>
        d.within.includes(COARSE) &&
        fields.test(d.within.at(-1) ?? '') &&
        d.property === 'font-size' &&
        d.value === '16px'
    )
    expect(sixteen).toBeGreaterThan(-1)
    const later = rules
      .slice(sixteen + 1)
      .filter((d) => fields.test(d.within.at(-1) ?? '') && /^font(?:-size)?$/u.test(d.property))
    expect(later).toEqual([])
  })

  it('never asks a grid column for more than a card holds at 375px', () => {
    // 375 − 2 × 16 (the phone gutters) − 2 × 16 (a card's padding)
    const card = 375 - 2 * 16 - 2 * 16
    for (const d of rules.filter((x) => x.property === 'grid-template-columns')) {
      for (const [, px] of d.value.matchAll(/minmax\((\d+)px/gu)) {
        expect(Number(px), `${d.within.join(' › ')}: ${d.value}`).toBeLessThanOrEqual(card)
      }
    }
  })
})
