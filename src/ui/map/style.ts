import { Array as Arr, String as Str } from 'effect'
import type { MapOptions } from 'maplibre-gl'

import type { Bounds, Dem, Ortho } from '../../races/terrarium.ts'

import { RELIEF, reliefStops, SHADING } from './race-scene.ts'
import type { Ground } from './race-scene.ts'
import { pointsOf, routeOf } from './track.ts'
import type { TrackPoint } from './track.ts'

// The race map's style, without a map: its sources (the elevation, the photos, the course) and
// its layers, from the course and the page's colors. No basemap vendor, no key: IGN's aerial
// photos of the area, served by this app, draped on the relief and lightly shaded; or, at the
// visitor's choice and wherever there are no photos, the same tiles tinted by altitude over the
// course's own range and shaded from three directions. On either, the route colored by grade on a
// dark casing, its segment cuts and the cursor.

export type MapStyle = Exclude<NonNullable<MapOptions['style']>, string>

export const EXAGGERATION = 1.3
// The photos' shading: the slopes away from the sun darkened by a third at most. Enough for the
// couloirs and ridges to read at Chamonix; at half, the photo lost an eighth of its brightness
const PHOTO_SHADOW = 'rgba(0, 0, 0, 0.35)'
// The tint and the shading read tiles up to z14: finer LiDAR only adds speckle
const RELIEF_MAXZOOM = 14
// The layers of the photos, hidden on the relief
export const PHOTO_LAYERS = ['photos', 'photo-shade'] as const

// The page's colors the map draws with (MapLibre takes colors, not CSS variables)
export interface Palette {
  readonly accent: string
  readonly page: string
  readonly grid: string
  // The route by grade: down, flat, up, steep
  readonly down: string
  readonly flat: string
  readonly up: string
  readonly steep: string
  // The ground, low to high, and its shading
  readonly relief: ReadonlyArray<string>
  readonly shade: string
  readonly light: string
}

// Each color from its CSS token, as `read` finds it on the page (or its fallback)
export const paletteOf = (read: (name: string, fallback: string) => string): Palette => ({
  accent: read('--accent', '#0a0a0a'),
  page: read('--page', '#f5f5f3'),
  grid: read('--grid', '#e2e2de'),
  down: read('--series-1', '#0f6b67'),
  flat: read('--series-3', '#a3307f'),
  up: read('--warning-ink', '#8a5a00'),
  steep: read('--critical', '#b5370b'),
  relief: Arr.map(RELIEF, ([name, hex]) => read(name, hex)),
  shade: read(...SHADING.shade),
  light: read(...SHADING.light),
})

export const visibility = (ground: Ground): 'visible' | 'none' =>
  ground === 'satellite' ? 'visible' : 'none'

// A tile URL as MapLibre's worker takes it: absolute
export const absolute = (tiles: string, origin: string) =>
  Str.startsWith(tiles, '/') ? `${origin}${tiles}` : tiles

type Layer = MapStyle['layers'][number]
type Tint = NonNullable<
  NonNullable<Extract<Layer, { readonly type: 'color-relief' }>['paint']>['color-relief-color']
>

// The ground's color by altitude, over the course's own range
export const tintOf = (track: ReadonlyArray<TrackPoint>, palette: Palette): Tint => [
  'interpolate',
  ['linear'],
  ['elevation'],
  ...reliefStops(
    Arr.map(track, (point) => point[2]),
    palette.relief
  ),
]

// An area's box as a source takes it: a tuple of its own
const boxOf = (bounds: Bounds): [number, number, number, number] => [...bounds]

export const styleOf = (
  course: {
    readonly track: ReadonlyArray<TrackPoint>
    // The course points where a segment starts
    readonly cuts: ReadonlyArray<number>
    readonly dem: Dem
    // The area's aerial photos, none outside every area of data/ortho
    readonly ortho: Ortho | null
  },
  page: { readonly palette: Palette; readonly ground: Ground; readonly origin: string }
): MapStyle => {
  const { track, cuts, dem, ortho } = course
  const { palette, ground, origin } = page
  const source = {
    type: 'raster-dem' as const,
    tiles: [absolute(dem.tiles, origin)],
    tileSize: 256,
    encoding: 'terrarium' as const,
    minzoom: dem.minzoom,
    maxzoom: dem.maxzoom,
    attribution: dem.attribution,
    ...(dem.bounds === null ? {} : { bounds: boxOf(dem.bounds) }),
  }
  return {
    version: 8,
    sources: {
      dem: source,
      relief: { ...source, maxzoom: Math.min(dem.maxzoom, RELIEF_MAXZOOM) },
      ...(ortho === null
        ? {}
        : {
            photos: {
              type: 'raster' as const,
              tiles: [absolute(ortho.tiles, origin)],
              tileSize: 256,
              minzoom: ortho.minzoom,
              maxzoom: ortho.maxzoom,
              bounds: boxOf(ortho.bounds),
              attribution: ortho.attribution,
            },
          }),
      route: { type: 'geojson', data: routeOf(track) },
      cuts: { type: 'geojson', data: pointsOf(track, cuts) },
      cursor: { type: 'geojson', data: pointsOf(track, []) },
    },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': palette.page } },
      {
        id: 'tint',
        type: 'color-relief',
        source: 'relief',
        paint: { 'color-relief-color': tintOf(track, palette) },
      },
      {
        id: 'relief',
        type: 'hillshade',
        source: 'relief',
        paint: {
          // Three suns fixed on the map, north-west the strongest: no relief inverted when it turns
          'hillshade-method': 'multidirectional',
          'hillshade-illumination-anchor': 'map',
          'hillshade-illumination-direction': [270, 315, 0],
          'hillshade-illumination-altitude': [35, 45, 35],
          'hillshade-shadow-color': [palette.shade, palette.shade, palette.shade],
          'hillshade-highlight-color': [palette.light, palette.light, palette.light],
          'hillshade-exaggeration': 0.3,
        },
      },
      // The photos over the tint: past their bounds, and in a tile IGN has no photo of (the
      // Swiss corner of tar), the relief shows through
      ...(ortho === null
        ? []
        : [
            {
              id: 'photos',
              type: 'raster' as const,
              source: 'photos',
              layout: { visibility: visibility(ground) },
              paint: { 'raster-fade-duration': 150 },
            },
            {
              // A light shading on the photos, from the north-west only, its highlights none:
              // the slopes read without the photo going grey
              id: 'photo-shade',
              type: 'hillshade' as const,
              source: 'relief',
              layout: { visibility: visibility(ground) },
              paint: {
                'hillshade-illumination-anchor': 'map' as const,
                'hillshade-illumination-direction': 315,
                'hillshade-shadow-color': PHOTO_SHADOW,
                'hillshade-highlight-color': 'rgba(255, 255, 255, 0)',
                'hillshade-accent-color': 'rgba(0, 0, 0, 0)',
                'hillshade-exaggeration': 0.35,
              },
            },
          ]),
      {
        id: 'route-glow',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': palette.accent,
          'line-width': 12,
          'line-blur': 8,
          'line-opacity': 0.12,
        },
      },
      {
        // The page's paper under every mark, so the halo and the ground never touch the grade
        // colors. On the relief, the stylesheets' test checks each mark at 3:1 on every ground
        // color; the photos have no palette to check, any color under the sun, so there this
        // casing is the whole contrast: 1.5 px of --page each side of the line, at least 3:1
        // against every grade color whatever the photo underneath
        id: 'route-casing',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': palette.page, 'line-width': 7 },
      },
      {
        id: 'route',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-width': 4,
          // Down teal, flat plum, up ochre, steep orange: the theme's series and status tokens
          'line-color': [
            'interpolate',
            ['linear'],
            ['get', 'grade'],
            -12,
            palette.down,
            -3,
            palette.flat,
            3,
            palette.flat,
            10,
            palette.up,
            20,
            palette.steep,
          ],
        },
      },
      {
        id: 'cuts',
        type: 'circle',
        source: 'cuts',
        paint: {
          'circle-radius': 4,
          'circle-color': palette.page,
          'circle-stroke-color': palette.accent,
          'circle-stroke-width': 2,
        },
      },
      {
        id: 'cursor',
        type: 'circle',
        source: 'cursor',
        paint: {
          'circle-radius': 7,
          'circle-color': palette.accent,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      },
    ],
    terrain: { source: 'dem', exaggeration: EXAGGERATION },
    sky: {
      'sky-color': palette.page,
      'horizon-color': palette.grid,
      'fog-color': palette.page,
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.7,
      'fog-ground-blend': 0.75,
      'atmosphere-blend': 0.6,
    },
  }
}
