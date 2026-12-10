import { crc32, deflateSync } from 'node:zlib'

import { Number as Num } from 'effect'
import { describe, expect, test } from 'vitest'

import { terrariumPng } from '../../test/races.ts'

import {
  AWS,
  boundsOf,
  decodePng,
  demFor,
  encodePng,
  orthoFile,
  orthoFor,
  putTerrarium,
  terrainFile,
  terrariumAt,
  tileOf,
} from './terrarium.ts'
import type { Dem, Ortho } from './terrarium.ts'

// A 256 × 256 PNG of unfiltered rows, byte i of them worth i % 251, under this header (bit depth,
// colour type, compression, filter, interlace) with `channels` bytes a pixel
const pngOf = (header: ReadonlyArray<number>, channels: number) => {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(data, 8)
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const row = 1 + 256 * channels
  const raw = Uint8Array.from({ length: 256 * row }, (_, i) => (i % row === 0 ? 0 : i % 251))
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, 256)
  view.setUint32(4, 256)
  ihdr.set(header, 8)
  return new Uint8Array(
    Buffer.concat([
      Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', new Uint8Array()),
    ])
  )
}

describe('terrarium tiles', () => {
  test('decodes every PNG filter to the altitudes encoded', () => {
    const png = terrariumPng((x, y) => 1000 + x + y / 8, { filter: (y) => y % 5 })
    const raster = decodePng(png)
    if (raster === null) {
      throw new Error('not decoded')
    }
    // At a pixel's centre, its own altitude
    expect(terrariumAt(raster, 10.5, 20.5)).toBeCloseTo(1012.5, 6)
    // Between four pixels, bilinear
    expect(terrariumAt(raster, 11, 21)).toBeCloseTo(1000 + 10.5 + 20.5 / 8, 6)
    // Past the tile's edge, the edge's own pixels
    expect(terrariumAt(raster, -5, 10.5)).toBe(1001.25)
    expect(terrariumAt(raster, 300, 10.5)).toBe(1256.25)
    expect(terrariumAt(raster, 10.5, 300)).toBe(1041.875)
    // Nowhere, no altitude
    expect(terrariumAt(raster, Number.NaN, 10.5)).toBeNull()
    expect(terrariumAt(raster, 10.5, Number.NaN)).toBeNull()
  })

  test('reads RGBA as RGB, and refuses other colour types, depths and an interlaced one', () => {
    const rgba = decodePng(pngOf([8, 6, 0, 0, 0], 4))
    // The first two pixels: their alpha (the row's bytes 4 and 8) dropped
    expect(rgba?.rgb.subarray(0, 6)).toStrictEqual(Uint8Array.from([1, 2, 3, 5, 6, 7]))
    expect(decodePng(pngOf([8, 2, 0, 0, 0], 3))?.rgb.subarray(0, 6)).toStrictEqual(
      Uint8Array.from([1, 2, 3, 4, 5, 6])
    )
    for (const [header, channels] of [
      [[8, 0, 0, 0, 0], 1],
      [[8, 3, 0, 0, 0], 1],
      [[8, 4, 0, 0, 0], 2],
      [[16, 2, 0, 0, 0], 3],
      [[8, 2, 0, 0, 1], 3],
    ] as const) {
      expect([header, decodePng(pngOf(header, channels))]).toStrictEqual([header, null])
    }
  })

  test('writes a PNG that reads back byte for byte', () => {
    // A ramp, a ridge, noise and a no-data hole: every filter gets its rows
    const rgb = new Uint8Array(256 * 256 * 3)
    for (let p = 0; p < 256 * 256; p += 1) {
      const x = p % 256
      const y = Math.floor(p / 256)
      const metres =
        x > 200 && y > 200
          ? -32768
          : 900 + 2 * x - Math.abs(y - 128) + ((x * 7919 + y * 104729) % 13) / 10
      putTerrarium(rgb, p, Num.round(metres, 1))
    }
    const png = encodePng({ width: 256, height: 256, rgb })
    const raster = decodePng(png)
    expect(raster?.rgb).toStrictEqual(rgb)
    if (raster === null) {
      throw new Error('not decoded')
    }
    expect(terrariumAt(raster, 10.5, 128.5)).toBeCloseTo(
      900 + 20 + ((10 * 7919 + 128 * 104729) % 13) / 10,
      2
    )
    expect(terrariumAt(raster, 220.5, 220.5)).toBeNull()
    // The rows filtered: well under the 197 KB of raw pixels
    expect(png.length).toBeLessThan(120_000)
  })

  test('refuses another size, or what is not a PNG', () => {
    expect(decodePng(terrariumPng(() => 0, { size: 512 }))).toBeNull()
    expect(decodePng(new TextEncoder().encode('<html>Access Denied</html>'))).toBeNull()
    const png = terrariumPng(() => 0)
    expect(decodePng(png.subarray(0, 60))).toBeNull()
  })

  test('reads no altitude next to a no-data pixel', () => {
    const raster = decodePng(terrariumPng((x, y) => (x === 100 && y === 100 ? -32768 : 300)))
    if (raster === null) {
      throw new Error('not decoded')
    }
    expect(terrariumAt(raster, 99.6, 100.4)).toBeNull()
    expect(terrariumAt(raster, 50, 50)).toBe(300)
  })

  test('finds the tile and pixel under a point', () => {
    expect(tileOf({ lat: 0, lon: 0 }, 1)).toStrictEqual({ x: 1, y: 1, px: 0, py: 0 })
    // Chamonix at zoom 13
    const tile = tileOf({ lat: 45.9237, lon: 6.8694 }, 13)
    expect([tile.x, tile.y]).toStrictEqual([4252, 2916])
    // Past Web Mercator's last parallel, the tile at it
    expect(tileOf({ lat: 90, lon: 0 }, 1)).toStrictEqual(tileOf({ lat: 85.0511, lon: 0 }, 1))
    expect(tileOf({ lat: -90, lon: 0 }, 1)).toStrictEqual(tileOf({ lat: -85.0511, lon: 0 }, 1))
    expect([tileOf({ lat: 90, lon: 0 }, 1).y, tileOf({ lat: -90, lon: 0 }, 1).y]).toStrictEqual([
      0, 1,
    ])
    // A point that is none has no row
    expect(tileOf({ lat: Number.NaN, lon: 0 }, 13)).toStrictEqual({
      x: 4096,
      y: Number.NaN,
      px: 0,
      py: Number.NaN,
    })
  })

  test('boxes points west, south, east, north', () => {
    expect(
      boundsOf([
        { lat: 45, lon: 6 },
        { lat: -3, lon: 170 },
        { lat: 60, lon: -20 },
      ])
    ).toStrictEqual([-20, -3, 170, 60])
    expect(boundsOf([{ lat: 45, lon: 6 }])).toStrictEqual([6, 45, 6, 45])
    // No point: the box that holds none
    expect(boundsOf([])).toStrictEqual([180, 90, -180, -90])
  })

  test('prefers a local area that holds the whole race', () => {
    const tar: Dem = {
      area: 'tar',
      tiles: '/terrain/tar/{z}/{x}/{y}.png',
      minzoom: 8,
      maxzoom: 16,
      attribution: 'IGN',
      bounds: [6.77, 45.895, 6.99, 46.035],
    }
    expect(demFor([tar], [6.8, 45.9, 6.95, 46])).toBe(tar)
    expect(demFor([tar], [6.8, 45.9, 7.1, 46])).toBe(AWS)
    expect(demFor([], [6.8, 45.9, 6.95, 46])).toBe(AWS)
  })

  test('drapes the photos of an area holding the whole race, else none', () => {
    const paris: Ortho = {
      area: 'paris',
      tiles: '/ortho/paris/{z}/{x}/{y}.jpg',
      minzoom: 8,
      maxzoom: 17,
      attribution: '© IGN – BD ORTHO, Licence Ouverte 2.0',
      bounds: [2.215, 48.805, 2.475, 48.915],
    }
    expect(orthoFor([paris], [2.22, 48.82, 2.26, 48.85])).toBe(paris)
    // A course leaving the photos (Versailles) keeps the relief: no half-photo ground
    expect(orthoFor([paris], [2.12, 48.8, 2.26, 48.85])).toBeNull()
    expect(orthoFor([], [2.22, 48.82, 2.26, 48.85])).toBeNull()
  })

  // Every way out of an area folder: none of them is a file served
  const ESCAPES = [
    '../garmin.db',
    'paris/../../garmin.db',
    '%2e%2e/garmin.db',
    'paris/%2e%2e/x.png',
    'paris/%2e%2e/x.jpg',
    '/etc/passwd',
    'paris\\..\\x',
    'paris/12/1/1.png/../../x',
    'paris/12/1/1.jpg/../../x',
    'work/paris_l93.tif',
    'scripts/terrain.py',
    'scripts/ortho.py',
    'paris/README.md',
    'paris/blank.json',
    'paris/12/1/1.png\0',
    'paris/12/1/1.jpg\0',
    'paris/12/1/1.jpg%00',
    'paris/12/1/1.jpg\n',
    'Paris/12/1/1.jpg',
    'paris/123/1/1.jpg',
    'paris/12/-1/1.jpg',
    '',
  ]

  test('serves only tiles.json and z/x/y.png of an area', () => {
    expect(terrainFile('paris/tiles.json')).toStrictEqual({
      path: 'paris/tiles.json',
      type: 'application/json',
    })
    expect(terrainFile('tar/14/8504/5829.png')).toStrictEqual({
      path: 'tar/14/8504/5829.png',
      type: 'image/png',
    })
    for (const bad of [
      ...ESCAPES,
      // Photos are not elevation
      'paris/12/1/1.jpg',
    ]) {
      expect([bad, terrainFile(bad)]).toStrictEqual([bad, null])
    }
  })

  test('serves only tiles.json and z/x/y.jpg of an area of photos', () => {
    expect(orthoFile('paris/tiles.json')).toStrictEqual({
      path: 'paris/tiles.json',
      type: 'application/json',
    })
    expect(orthoFile('tar/17/68018/46654.jpg')).toStrictEqual({
      path: 'tar/17/68018/46654.jpg',
      type: 'image/jpeg',
    })
    for (const bad of [
      ...ESCAPES,
      // Elevation is not photos, and a photo is only ever .jpg
      'paris/12/1/1.png',
      'paris/12/1/1.jpeg',
      'paris/12/1/1.JPG',
      'paris/12/1/1.jpg.part',
    ]) {
      expect([bad, orthoFile(bad)]).toStrictEqual([bad, null])
    }
  })
})
