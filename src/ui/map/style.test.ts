import { Array as Arr, Option, Record as Rec } from 'effect'
import { describe, expect, test } from 'vitest'

import type { Dem, Ortho } from '../../races/terrarium.ts'

import { absolute, paletteOf, styleOf, tintOf, visibility } from './style.ts'
import type { TrackPoint } from './track.ts'

const track: ReadonlyArray<TrackPoint> = [
  [6.1, 45.5, 1000, 0, null],
  [6.1003, 45.5, 1040, 25, null],
  [6.1006, 45.5, 1020, 50, null],
]

const dem: Dem = {
  area: 'tar',
  tiles: '/terrain/tar/{z}/{x}/{y}.png',
  minzoom: 8,
  maxzoom: 16,
  attribution: '© IGN',
  bounds: [6, 45, 7, 46],
}

const ortho: Ortho = {
  area: 'tar',
  tiles: '/ortho/tar/{z}/{x}/{y}.jpg',
  minzoom: 10,
  maxzoom: 17,
  attribution: '© IGN',
  bounds: [6, 45, 7, 46],
}

// Each token under its own name, so a color says where it came from
const palette = paletteOf((name) => name)
const page = { palette, ground: 'satellite', origin: 'https://health.test' } as const

const layerIds = (style: ReturnType<typeof styleOf>) => Arr.map(style.layers, (layer) => layer.id)
const layoutOf = (style: ReturnType<typeof styleOf>, id: string) =>
  Option.getOrUndefined(Arr.findFirst(style.layers, (layer) => layer.id === id))?.layout

describe('paletteOf', () => {
  test('reads each color from its token, the fallback where the page has none', () => {
    expect(palette.accent).toBe('--accent')
    expect(palette.relief).toStrictEqual([
      '--relief-1',
      '--relief-2',
      '--relief-3',
      '--relief-4',
      '--relief-5',
    ])
    expect(palette.shade).toBe('--relief-shade')
    const fallbacks = paletteOf((_, fallback) => fallback)
    expect(fallbacks.page).toBe('#f5f5f3')
    expect(fallbacks.steep).toBe('#b5370b')
    expect(fallbacks.light).toBe('#ffffff')
  })
})

describe('absolute', () => {
  test('gives the worker a whole address for this app’s own tiles', () => {
    expect(absolute('/terrain/tar/{z}/{x}/{y}.png', 'https://health.test')).toBe(
      'https://health.test/terrain/tar/{z}/{x}/{y}.png'
    )
    expect(absolute('https://tiles.test/{z}/{x}/{y}.png', 'https://health.test')).toBe(
      'https://tiles.test/{z}/{x}/{y}.png'
    )
  })
})

describe('tintOf', () => {
  test('spreads the ground’s colors over the course’s altitudes', () => {
    // 1000 to 1040 m: the middle ± 3/4 of the span
    expect(tintOf(track, palette)).toStrictEqual([
      'interpolate',
      ['linear'],
      ['elevation'],
      990,
      '--relief-1',
      1005,
      '--relief-2',
      1020,
      '--relief-3',
      1035,
      '--relief-4',
      1050,
      '--relief-5',
    ])
  })
})

describe('styleOf', () => {
  test('drapes the photos on the relief, under the course', () => {
    const style = styleOf({ track, cuts: [1], dem, ortho }, page)
    expect(layerIds(style)).toStrictEqual([
      'ground',
      'tint',
      'relief',
      'photos',
      'photo-shade',
      'route-glow',
      'route-casing',
      'route',
      'cuts',
      'cursor',
    ])
    expect(style.terrain).toStrictEqual({ source: 'dem', exaggeration: 1.3 })
    expect(style.sources['photos']).toMatchObject({
      type: 'raster',
      tiles: ['https://health.test/ortho/tar/{z}/{x}/{y}.jpg'],
      bounds: [6, 45, 7, 46],
    })
    for (const id of ['photos', 'photo-shade']) {
      expect(layoutOf(style, id)).toStrictEqual({ visibility: 'visible' })
    }
  })

  test('hides the photos on the relief the visitor chose', () => {
    const style = styleOf({ track, cuts: [], dem, ortho }, { ...page, ground: 'relief' })
    expect(layoutOf(style, 'photos')).toStrictEqual({ visibility: 'none' })
    expect(visibility('relief')).toBe('none')
  })

  test('stands on the relief alone where there are no photos', () => {
    const style = styleOf({ track, cuts: [], dem, ortho: null }, page)
    expect(Rec.keys(style.sources)).toStrictEqual(['dem', 'relief', 'route', 'cuts', 'cursor'])
    expect(layerIds(style)).not.toContain('photos')
    expect(layerIds(style)).not.toContain('photo-shade')
  })

  test('reads the elevation where the server says, the tint no finer than z14', () => {
    const style = styleOf({ track, cuts: [], dem, ortho: null }, page)
    expect(style.sources['dem']).toStrictEqual({
      type: 'raster-dem',
      tiles: ['https://health.test/terrain/tar/{z}/{x}/{y}.png'],
      tileSize: 256,
      encoding: 'terrarium',
      minzoom: 8,
      maxzoom: 16,
      attribution: '© IGN',
      bounds: [6, 45, 7, 46],
    })
    expect(style.sources['relief']).toMatchObject({ maxzoom: 14 })
    // A vendor's tiles cover the world: no bounds
    const aws = styleOf(
      { track, cuts: [], dem: { ...dem, area: null, bounds: null, maxzoom: 12 }, ortho: null },
      page
    )
    expect(aws.sources['dem']).not.toHaveProperty('bounds')
    expect(aws.sources['relief']).toMatchObject({ maxzoom: 12 })
  })

  test('carries the course, its segment cuts and an empty cursor', () => {
    const style = styleOf({ track, cuts: [1, 2], dem, ortho: null }, page)
    expect(style.sources['route']).toMatchObject({
      type: 'geojson',
      data: { features: [{ properties: { grade: 160 } }, { properties: { grade: -80 } }] },
    })
    expect(style.sources['cuts']).toMatchObject({
      data: {
        features: [
          { geometry: { coordinates: [6.1003, 45.5] } },
          { geometry: { coordinates: [6.1006, 45.5] } },
        ],
      },
    })
    expect(style.sources['cursor']).toMatchObject({ data: { features: [] } })
  })
})
