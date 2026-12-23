import {
  Array as Arr,
  Number as Num,
  Option,
  Order,
  Record as Rec,
  Schema,
  String as Str,
  pipe,
} from 'effect'

import { SIDE_LABEL } from '../journal/body-terms.ts'
import type { Side } from '../journal/body-terms.ts'
import type { NoteBody } from '../journal/note.ts'

// The anatomy model's catalog (data/anatomy/structures.json, see its README.md), without I/O and
// without Effect, for the server and the browser alike: the names of a structure, the layers the
// body map peels, the search, the checks of a pinned pain, its colour and size

export const TISSUES = [
  'bone',
  'muscle',
  'tendon',
  'ligament',
  'fascia',
  'cartilage',
  'bursa',
  'fat_pad',
] as const
export type Tissue = (typeof TISSUES)[number]

export interface Structure {
  readonly latin: string
  readonly english: string
  readonly french: string
  // The other common French term, often the older one
  readonly french_alt: string | null
  readonly kind: Tissue
  readonly side: Side
  readonly region: string
}

// By the model's mesh names (e.g. vastus_lateralis_r)
export type Catalog = Readonly<Record<string, Structure>>

export type BodyPoint = NonNullable<NoteBody['point']>

// The catalog's own entry for an id (never an inherited key like `constructor`)
export const structureOf = (catalog: Catalog | null, id: string): Structure | undefined =>
  catalog !== null && Rec.has(catalog, id) ? catalog[id] : undefined

// The model's bounding box (VERIFY.txt: the whole body, x ±0.335 at the hands, y 0.006…1.708 from
// the soles to the top of the head, z −0.130…0.137, the toes in front) and 5 cm around it: a point
// outside was not clicked on the model
const MODEL_BOUNDS = { min: [-0.39, -0.05, -0.19], max: [0.39, 1.76, 0.19] } as const

// What the map peels, from the surface in: the IT band, the gluteus maximus, the trapezius, the
// thoracolumbar fascia and the abdominal wall cover the deeper targets
export type Layer = 'surface' | 'muscle' | 'tendon' | 'ligament' | 'bone'
export const LAYERS: ReadonlyArray<{
  readonly id: Layer
  readonly label: string
  readonly kinds: ReadonlyArray<Tissue>
}> = [
  { id: 'surface', label: 'Fascias et bourses', kinds: ['fascia', 'bursa', 'fat_pad'] },
  { id: 'muscle', label: 'Muscles', kinds: ['muscle'] },
  { id: 'tendon', label: 'Tendons', kinds: ['tendon'] },
  { id: 'ligament', label: 'Ligaments et cartilages', kinds: ['ligament', 'cartilage'] },
  { id: 'bone', label: 'Os', kinds: ['bone'] },
]

export type SideFilter = 'both' | 'left' | 'right'

// "vaste latéral (quadriceps), côté droit": the side the note says (a midline structure has one too)
export const structureLabel = (french: string, side: Side) =>
  side === 'midline' ? french : `${french}, ${SIDE_LABEL[side]}`

export const isShown = (
  structure: Pick<Structure, 'kind' | 'side'>,
  layers: ReadonlySet<Layer>,
  side: SideFilter
) =>
  Arr.some(LAYERS, (layer) => layers.has(layer.id) && layer.kinds.includes(structure.kind)) &&
  (side === 'both' || structure.side === 'midline' || structure.side === side)

// Lowercase, without accents: 'Vaste latéral' → 'vaste lateral'
const fold = (text: string) =>
  pipe(text, Str.normalize('NFD'), Str.replaceAll(/\p{M}/gu, ''), Str.toLowerCase)

const words = (text: string) => pipe(fold(text), Str.split(/[^a-z0-9]+/u), Arr.filter(Boolean))

// What a structure is found by: its id (underscores as spaces) and its names
const haystack = (id: string, names: Pick<Structure, 'french' | 'french_alt' | 'english'>) =>
  fold(
    Arr.join(
      [Str.replaceAll(id, '_', ' '), names.french, names.french_alt ?? '', names.english],
      ' | '
    )
  )

const inFrench: Order.Order<string> = (a, b) => Str.localeCompare(a, b, ['fr'])

// The shown structures with every word of the query, by French name
export const searchStructures = (
  catalog: Catalog,
  query: string,
  shown: (id: string) => boolean
): Array<[string, Structure]> => {
  const wanted = words(query)
  return pipe(
    Rec.toEntries(catalog),
    Arr.filter(([id, structure]) => {
      const text = haystack(id, structure)
      return shown(id) && Arr.every(wanted, (word) => Str.includes(text, word))
    }),
    Arr.sortWith(([, structure]) => structure.french, inFrench)
  )
}

const SIDE_WORDS = new Set(['l', 'r', 'left', 'right', 'gauche', 'droit', 'droite'])

interface Candidate {
  readonly key: string
  readonly matched: number
  readonly onSide: number
  readonly unmatched: number
}
const nearest = Order.combineAll<Candidate>([
  Order.mapInput(Order.flip(Order.Number), (entry) => entry.matched),
  Order.mapInput(Order.Number, (entry) => entry.onSide),
  Order.mapInput(Order.Number, (entry) => entry.unmatched),
])

// The ids nearest an unknown one, for its refusal: its words but a side, each entry ranked by how
// many it holds, then on the asked side first, then by fewer id words the query does not name
export const closestIds = (catalog: Catalog, id: string, side: Side): ReadonlyArray<string> => {
  const wanted = Arr.filter(words(Str.replaceAll(id, '_', ' ')), (word) => !SIDE_WORDS.has(word))
  const candidates = pipe(
    Rec.toEntries(catalog),
    Arr.map(([key, structure]): Candidate => {
      const text = haystack(key, structure)
      return {
        key,
        matched: Arr.filter(wanted, (word) => Str.includes(text, word)).length,
        onSide: structure.side === side ? 0 : 1,
        unmatched: pipe(
          key,
          Str.split('_'),
          Arr.filter((word) => !wanted.includes(word))
        ).length,
      }
    }),
    Arr.filter((entry) => entry.matched > 0)
  )
  return pipe(
    Arr.sort(candidates, nearest),
    Arr.take(3),
    Arr.map((entry) => entry.key)
  )
}

const inside = (point: BodyPoint) =>
  Arr.every(point, (value, axis) =>
    Num.between(value, {
      minimum: MODEL_BOUNDS.min[axis] ?? 0,
      maximum: MODEL_BOUNDS.max[axis] ?? 0,
    })
  )

const pointJson = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown))

// Why a pinned pain cannot be written, or null: its point off the model; with the catalog, an
// unknown structure (with the nearest ids) or a side not the structure's
export const bodyMismatch = (
  body: { readonly structure: string; readonly side: Side; readonly point?: BodyPoint },
  catalog: Catalog | null
): string | null => {
  if (body.point !== undefined && !inside(body.point)) {
    return `The point ${Option.getOrElse(pointJson(body.point), () => '')} is outside the anatomy model.`
  }
  if (catalog === null) {
    return null
  }
  const structure = structureOf(catalog, body.structure)
  if (structure === undefined) {
    const closest = closestIds(catalog, body.structure, body.side)
    return `Unknown structure "${body.structure}"${closest.length === 0 ? '' : `; closest: ${Arr.join(closest, ', ')}`}.`
  }
  if (structure.side !== 'midline' && structure.side !== body.side) {
    return `${body.structure} is on the ${structure.side} side, not ${body.side}.`
  }
  return null
}

// A pain's colour and size, on the model and in the lists: 0–3, 4–6, 7–10
export type PainLevel = 'low' | 'mid' | 'high'
export const painLevel = (pain: number): PainLevel => {
  if (pain <= 3) {
    return 'low'
  }
  return pain <= 6 ? 'mid' : 'high'
}
export const PAIN_COLOR_VAR = {
  low: '--good',
  mid: '--warning-ink',
  high: '--critical',
} as const satisfies Record<PainLevel, `--${string}`>
// The muscles a strength session works, apart from the pains' hues, the model's ink and its teal
// highlight
const WORKED_COLOR_VAR = {
  primary: '--series-2',
  secondary: '--series-3',
} as const satisfies Record<'primary' | 'secondary', `--${string}`>
// Metres: 6 mm at 0, 18 mm at 10
export const pinRadius = (pain: number) => 0.006 + pain * 0.0012

// The 3D scene's colours, from the sheet's variables (the page as the stage, the model drawn in
// ink, what is pointed at in the first series' teal)
export interface ScenePalette {
  // The canvas' background
  readonly stage: string
  readonly base: string
  // Hovered and selected structures
  readonly highlight: string
  readonly pain: Record<PainLevel, string>
  // What a strength session works (the Renfo page): its primary and secondary muscles
  readonly worked: { readonly primary: string; readonly secondary: string }
}

export const readPalette = (style: Pick<CSSStyleDeclaration, 'getPropertyValue'>): ScenePalette => {
  const read = (name: string) => Str.trim(style.getPropertyValue(name))
  return {
    stage: read('--page'),
    base: read('--ink'),
    highlight: read('--series-1'),
    pain: {
      low: read(PAIN_COLOR_VAR.low),
      mid: read(PAIN_COLOR_VAR.mid),
      high: read(PAIN_COLOR_VAR.high),
    },
    worked: {
      primary: read(WORKED_COLOR_VAR.primary),
      secondary: read(WORKED_COLOR_VAR.secondary),
    },
  }
}
