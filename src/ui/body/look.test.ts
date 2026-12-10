import { Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import type { Catalog, ScenePalette } from '../../anatomy/catalog.ts'

import { clickOf, hoverOf, lookKey, lookOf, PIN, pointOf, screenOf } from './look.ts'
import type { Hit } from './look.ts'

// What the body map's scene decides without three.js, over a made-up catalog and palette

const catalog: Catalog = {
  femur_r: {
    latin: 'Femur',
    english: 'Femur',
    french: 'fémur',
    french_alt: null,
    kind: 'bone',
    side: 'right',
    region: 'thigh',
  },
  vastus_lateralis_r: {
    latin: 'Musculus vastus lateralis',
    english: 'Vastus lateralis (quadriceps)',
    french: 'vaste latéral (quadriceps)',
    french_alt: 'vaste externe',
    kind: 'muscle',
    side: 'right',
    region: 'thigh',
  },
}

const palette: ScenePalette = {
  stage: '#ffffff',
  base: '#111111',
  highlight: '#008080',
  pain: { low: '#00aa00', mid: '#aaaa00', high: '#aa0000' },
  worked: { primary: '#0000aa', secondary: '#6666aa' },
}

const state = { catalog, selected: null, hovered: null, heat: {}, palette }

const hit = (name: string, z = 0): Hit => ({ name, point: [0, 1, z] })

describe('a structure’s look', () => {
  test('draws a structure with nothing on it in ink, at its tissue’s strength', () => {
    expect(lookOf('femur_r', state)).toStrictEqual({ color: '#111111', opacity: 0.6, fill: 0.04 })
    expect(lookOf('vastus_lateralis_r', state)).toStrictEqual({
      color: '#111111',
      opacity: 0.4,
      fill: 0.04,
    })
    // A mesh the catalog does not know
    expect(lookOf('unknown', state).opacity).toBe(0.4)
  })

  test('colours a pain by its level: 0–3, 4–6, 7–10', () => {
    const look = (pain: number) => lookOf('femur_r', { ...state, heat: { femur_r: pain } }).color
    expect(Arr.map([0, 3, 4, 6, 7, 10], (pain) => look(pain))).toStrictEqual([
      '#00aa00',
      '#00aa00',
      '#aaaa00',
      '#aaaa00',
      '#aa0000',
      '#aa0000',
    ])
    expect(lookOf('femur_r', { ...state, heat: { femur_r: 5 } })).toMatchObject({
      opacity: 0.9,
      fill: 0.35,
    })
  })

  test('shows what a session works under the pains, the primary muscles stronger', () => {
    const worked = { femur_r: 'primary', vastus_lateralis_r: 'secondary' } as const
    expect(lookOf('femur_r', { ...state, worked })).toStrictEqual({
      color: '#0000aa',
      opacity: 0.85,
      fill: 0.12,
    })
    expect(lookOf('vastus_lateralis_r', { ...state, worked })).toStrictEqual({
      color: '#6666aa',
      opacity: 0.55,
      fill: 0.12,
    })
    expect(lookOf('femur_r', { ...state, worked, heat: { femur_r: 8 } }).color).toBe('#aa0000')
  })

  test('highlights what is hovered or selected over everything else', () => {
    const highlight = { color: '#008080', opacity: 1, fill: 0.3 }
    const busy = { ...state, heat: { femur_r: 8 }, worked: { femur_r: 'primary' } as const }
    expect(lookOf('femur_r', { ...busy, hovered: 'femur_r' })).toStrictEqual(highlight)
    expect(lookOf('femur_r', { ...busy, selected: 'femur_r' })).toStrictEqual(highlight)
  })

  test('never reads an inherited key as a pain or a role', () => {
    expect(lookOf('constructor', state)).toStrictEqual({
      color: '#111111',
      opacity: 0.4,
      fill: 0.04,
    })
  })

  test('keys a material by its whole look', () => {
    expect(lookKey({ color: '#111111', opacity: 0.6, fill: 0.04 })).toBe('#111111|0.6|0.04')
    expect(lookKey(lookOf('femur_r', state))).not.toBe(lookKey(lookOf('vastus_lateralis_r', state)))
  })
})

describe('a pointer on the model', () => {
  test('rounds a hit point to the millimetre', () => {
    expect(pointOf({ x: 0.123_456, y: 1.000_49, z: -0.0996 })).toStrictEqual([0.123, 1, -0.1])
  })

  test('hovers the nearest structure, a pin in front or not', () => {
    expect(hoverOf([])).toBeNull()
    expect(
      hoverOf([hit(`${PIN}t1`), hit('femur_r', 0.1), hit('vastus_lateralis_r')])
    ).toStrictEqual({
      id: 'femur_r',
      point: [0, 1, 0.1],
    })
    expect(hoverOf([hit(`${PIN}t1`)])).toBeNull()
  })

  test('picks the nearest structure of a click that did not drag', () => {
    const hits = [hit('vastus_lateralis_r', 0.1), hit('femur_r')]
    expect(clickOf(hits, hits, 0)).toStrictEqual({
      tag: 'pick',
      id: 'vastus_lateralis_r',
      point: [0, 1, 0.1],
    })
    expect(clickOf(hits, hits, 4)).toMatchObject({ tag: 'pick' })
    // A drag turns the model
    expect(clickOf(hits, hits, 5)).toBeNull()
    // Pressed off the model, released on it
    expect(clickOf(hits, [], 0)).toBeNull()
  })

  test('gives the click to a pin, even with a structure in front', () => {
    const hits = [hit('femur_r'), hit(`${PIN}2026-12-01T08:00:00.000Z`)]
    expect(clickOf(hits, hits, 0)).toStrictEqual({ tag: 'pin', time: '2026-12-01T08:00:00.000Z' })
    // A pin's click has no drag limit
    expect(clickOf(hits, hits, 40)).toStrictEqual({ tag: 'pin', time: '2026-12-01T08:00:00.000Z' })
    // Only a pin that was pressed is clicked, and it still keeps the structure from being picked
    expect(clickOf(hits, [hit('femur_r')], 0)).toBeNull()
    // Of two pins, the nearest pressed one
    const two = [hit(`${PIN}a`), hit(`${PIN}b`)]
    expect(clickOf(two, [hit(`${PIN}b`)], 0)).toStrictEqual({ tag: 'pin', time: 'b' })
  })

  test('reads a still click on nothing as a miss', () => {
    expect(clickOf([], [], 0)).toStrictEqual({ tag: 'missed' })
    expect(clickOf([], [hit('femur_r')], 2)).toStrictEqual({ tag: 'missed' })
    expect(clickOf([], [], 3)).toBeNull()
  })

  test('places a label from normalized device coordinates', () => {
    const size = { width: 400, height: 200 }
    expect(screenOf({ x: 0, y: 0 }, size)).toStrictEqual([200, 100])
    expect(screenOf({ x: -1, y: 1 }, size)).toStrictEqual([0, 0])
    expect(screenOf({ x: 1, y: -1 }, size)).toStrictEqual([400, 200])
  })
})
