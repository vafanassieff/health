import { Array as Arr, Number as Num, Option, Record as Rec, String as Str } from 'effect'

import { painLevel, structureOf } from '../../anatomy/catalog.ts'
import type { BodyPoint, Catalog, ScenePalette, Tissue } from '../../anatomy/catalog.ts'

// What the body map's scene decides without three.js: each structure's look, what a pointer's
// hits mean, where the label goes.

// One material's look: its colour, its strength (how much it covers what is behind) and its fill
// (how much the faces seen straight on are tinted, against the contour's full strength)
export interface HoloLook {
  readonly color: string
  readonly opacity: number
  readonly fill: number
}

// How much each tissue shows when nothing is pinned on it: bones the brightest core
const TISSUE_GLOW: Record<Tissue, number> = {
  bone: 0.6,
  muscle: 0.4,
  tendon: 0.55,
  ligament: 0.55,
  fascia: 0.3,
  cartilage: 0.5,
  bursa: 0.35,
  fat_pad: 0.35,
}

export interface LookState {
  readonly catalog: Catalog
  readonly selected: string | null
  readonly hovered: string | null
  readonly heat: Readonly<Record<string, number>>
  readonly worked?: Readonly<Record<string, 'primary' | 'secondary'>> | undefined
  readonly palette: ScenePalette
}

// A record's own entry (never an inherited key like `constructor`)
const own = <A>(record: Readonly<Record<string, A>> | undefined, id: string): A | undefined =>
  record !== undefined && Rec.has(record, id) ? record[id] : undefined

// What is pointed at, hurts or is worked is filled too, to read as a volume among the contours
export const lookOf = (id: string, state: LookState): HoloLook => {
  const { palette } = state
  if (id === state.selected || id === state.hovered) {
    return { color: palette.highlight, opacity: 1, fill: 0.3 }
  }
  const pain = own(state.heat, id)
  if (pain !== undefined) {
    return { color: palette.pain[painLevel(pain)], opacity: 0.9, fill: 0.35 }
  }
  const role = own(state.worked, id)
  if (role !== undefined) {
    // Many at once and stacked: a lighter fill than a single structure's
    return { color: palette.worked[role], opacity: role === 'primary' ? 0.85 : 0.55, fill: 0.12 }
  }
  const kind = structureOf(state.catalog, id)?.kind
  return {
    color: palette.base,
    opacity: kind === undefined ? 0.4 : TISSUE_GLOW[kind],
    fill: 0.04,
  }
}

// One material per look
export const lookKey = (look: HoloLook) => `${look.color}|${look.opacity}|${look.fill}`

const round = (value: number) => Num.round(value, 3)

// A hit point as a note stores it: millimetres
export const pointOf = (point: {
  readonly x: number
  readonly y: number
  readonly z: number
}): BodyPoint => [round(point.x), round(point.y), round(point.z)]

// A pin's mesh name: never a structure's (their ids are [a-z0-9_])
export const PIN = 'pin:'

// What a ray went through, by its mesh's name
export interface Hit {
  readonly name: string
  readonly point: BodyPoint
}

// The structure pointed at: the nearest one, a pin in front or not. `hits` nearest first.
export const hoverOf = (hits: ReadonlyArray<Hit>): { id: string; point: BodyPoint } | null => {
  const hit = Option.getOrUndefined(
    Arr.findFirst(hits, (candidate) => !Str.startsWith(candidate.name, PIN))
  )
  return hit === undefined ? null : { id: hit.name, point: hit.point }
}

export type Click =
  | { readonly tag: 'pin'; readonly time: string }
  | { readonly tag: 'pick'; readonly id: string; readonly point: BodyPoint }
  // On nothing: what was pointed at no longer is
  | { readonly tag: 'missed' }

// What a click means, from its hits (nearest first), what the press before it went through and
// how far the pointer moved since, in pixels. Only what was pressed can be clicked. A pin is drawn
// over the model: the click is the pin's, even with a structure in front. A drag turns the model,
// it does not pick.
export const clickOf = (
  hits: ReadonlyArray<Hit>,
  pressed: ReadonlyArray<Hit>,
  moved: number
): Click | null => {
  if (hits.length === 0) {
    return moved <= 2 ? { tag: 'missed' } : null
  }
  const pin = Option.getOrUndefined(
    Arr.findFirst(
      hits,
      (hit) =>
        Str.startsWith(hit.name, PIN) &&
        Arr.some(pressed, (candidate) => candidate.name === hit.name)
    )
  )
  if (pin !== undefined) {
    return { tag: 'pin', time: Str.slice(pin.name, PIN.length) }
  }
  if (Arr.some(hits, (hit) => Str.startsWith(hit.name, PIN))) {
    return null
  }
  const [nearest] = hits
  return nearest !== undefined && moved <= 4 && hoverOf(pressed) !== null
    ? { tag: 'pick', id: nearest.name, point: nearest.point }
    : null
}

// Where the label of a point goes on a canvas of this size, in CSS pixels, from the point in
// normalized device coordinates
export const screenOf = (
  ndc: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number }
): readonly [x: number, y: number] => [
  (ndc.x * size.width) / 2 + size.width / 2,
  -(ndc.y * size.height) / 2 + size.height / 2,
]
