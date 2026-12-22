import 'maplibre-gl/dist/maplibre-gl.css'

import { Array as Arr, String as Str } from 'effect'
import {
  FullscreenControl,
  MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
  TerrainControl,
} from 'maplibre-gl'
import type {
  GeoJSONSource,
  MapMovementEvent,
  MapTouchEvent,
  MapWheelEvent,
  Subscription,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'

import type { Bounds } from '../../races/terrarium.ts'

import type { MapScene } from './race-map.ts'
import { followCamera, middle, orbitCamera, touchMovesMap, wheelMovesMap } from './race-scene.ts'
import type { Mode, Motion } from './race-scene.ts'
import { EXAGGERATION, paletteOf, PHOTO_LAYERS, styleOf, tintOf, visibility } from './style.ts'
import { flightMs, nearest, pointAt, pointsOf, routeOf, sameTrack } from './track.ts'
import type { MapMark, TrackPoint } from './track.ts'

// The race map itself (MapLibre GL): a course in 3D on its elevation tiles, its marks, a cursor,
// a flight along it, an orbit around it and turns. In the browser only, and in a chunk of its
// own with MapLibre and its stylesheet: race-map.ts loads this module once its element nears the
// screen, the server never does. The map is made once and follows its scene from there: each
// update changes what differs, nothing is rebuilt.

setWorkerUrl(workerUrl)

// An Orbite press under reduced motion (°)
const ORBIT_STEP = 45
// MapLibre's words in French: its buttons' titles, and the gestures' help (on a touch screen one
// finger scrolls the page over the map and two move it)
const MAP_FR = {
  'AttributionControl.ToggleAttribution': 'Afficher ou masquer les crédits',
  'AttributionControl.MapFeedback': 'Signaler une erreur sur la carte',
  'FullscreenControl.Enter': 'Plein écran',
  'FullscreenControl.Exit': 'Quitter le plein écran',
  'Map.Title': 'Carte',
  'Marker.Title': 'Repère',
  'NavigationControl.ResetBearing': 'Remettre le nord en haut',
  'NavigationControl.ZoomIn': 'Zoomer',
  'NavigationControl.ZoomOut': 'Dézoomer',
  'TerrainControl.Enable': 'Afficher le relief',
  'TerrainControl.Disable': 'Masquer le relief',
  'CooperativeGesturesHandler.WindowsHelpText': 'Ctrl + molette pour zoomer la carte',
  'CooperativeGesturesHandler.MacHelpText': '⌘ + molette pour zoomer la carte',
  'CooperativeGesturesHandler.MobileHelpText': 'Deux doigts pour déplacer la carte',
}
const PADDING = 48

// What the map tells its page
export interface MapEvents {
  // The style and its first tiles are there
  readonly loaded: () => void
  // The course point under the pointer or the flight, none once the pointer leaves the route
  readonly hovered: (index: number | null) => void
  // A flight or an orbit ended: at the finish, or by the visitor's hand on the map
  readonly stopped: () => void
}

export interface RaceMapView {
  // The scene to draw from now on
  readonly update: (scene: MapScene) => void
  readonly remove: () => void
}

// A CSS token's value on the page
const token = (element: Element, name: string, fallback: string) => {
  const value = Str.trim(getComputedStyle(element).getPropertyValue(name))
  return value === '' ? fallback : value
}

const boxOf = (bounds: Bounds): [[number, number], [number, number]] => [
  [bounds[0], bounds[1]],
  [bounds[2], bounds[3]],
]

const same = <A>(a: ReadonlyArray<A>, b: ReadonlyArray<A>, equal: (x: A, y: A) => boolean) =>
  a === b ||
  (a.length === b.length &&
    Arr.every(a, (x, i) => {
      const y = b[i]
      return y !== undefined && equal(x, y)
    }))
const sameNumber = (x: number, y: number) => x === y
const sameMark = (x: MapMark, y: MapMark) =>
  x.km === y.km && x.label === y.label && x.kind === y.kind

// The map in `element`, drawing `scene`. Throws where WebGL is not to be had.
export const openMap = (element: HTMLElement, scene: MapScene, events: MapEvents): RaceMapView => {
  const palette = paletteOf((name, fallback) => token(element, name, fallback))
  const map = new MapLibreMap({
    container: element,
    maxPitch: 85,
    pitch: 62,
    bearing: -20,
    bounds: boxOf(scene.bounds),
    fitBoundsOptions: { padding: PADDING },
    attributionControl: { compact: true },
    cooperativeGestures: window.matchMedia('(pointer: coarse)').matches,
    locale: MAP_FR,
    style: styleOf(scene, { palette, ground: scene.ground, origin: window.location.origin }),
  })
  map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right')
  map.addControl(new TerrainControl({ source: 'dem', exaggeration: EXAGGERATION }), 'top-right')
  map.addControl(new FullscreenControl(), 'top-right')

  // What the map draws, and what it is asked to: the same once loaded
  let shown: MapScene = { ...scene, hover: null, motion: 'still' }
  let wanted = scene
  let loaded = false
  let markers: ReadonlyArray<Marker> = []
  // The running flight or orbit's end, without a word to the page
  let stop: (() => void) | undefined

  const warn = (error: unknown) => console.warn('race map', error)

  const setData = (
    id: 'route' | 'cuts' | 'cursor',
    data: ReturnType<typeof routeOf | typeof pointsOf>
  ) => {
    map.getSource<GeoJSONSource>(id)?.setData(data).catch(warn)
  }

  const place = (track: ReadonlyArray<TrackPoint>, marks: ReadonlyArray<MapMark>) => {
    for (const marker of markers) {
      marker.remove()
    }
    markers = Arr.flatMap(marks, (mark) => {
      const point = track[pointAt(track, mark.km)]
      if (point === undefined) {
        return []
      }
      const label = document.createElement('div')
      label.className = `race-marker ${mark.kind}`
      label.textContent = mark.label
      return [
        new Marker({ element: label, anchor: 'bottom' }).setLngLat([point[0], point[1]]).addTo(map),
      ]
    })
  }

  // Point i of the course on the map: the camera there, the page's cursor on it
  const follow = (track: ReadonlyArray<TrackPoint>, i: number) => {
    const camera = followCamera(track, i)
    if (camera === null) {
      return
    }
    map.jumpTo(camera)
    events.hovered(i)
  }

  // A frame of the orbit `elapsed` ms in: around the course's centre, never finished
  const orbitFrames = ({ bounds }: MapScene) => {
    const from = map.getCenter().toArray()
    const to = middle(bounds)
    const start = map.getBearing()
    return (elapsed: number) => {
      map.jumpTo(orbitCamera(from, to, start, elapsed))
      return false
    }
  }

  // A frame of the flight `elapsed` ms in: along the course behind the runner, finished at the end
  const flightFrames = ({ track }: MapScene) => {
    const duration = flightMs((track.at(-1)?.[3] ?? 0) / 1000)
    return (elapsed: number) => {
      const progress = Math.min(1, elapsed / duration)
      follow(track, Math.round(progress * (track.length - 1)))
      return progress === 1
    }
  }

  // The flight or the orbit: one frame loop, stopped at once by the visitor's own hand
  const start = (mode: Mode, of: MapScene) => {
    const advance = mode === 'orbit' ? orbitFrames(of) : flightFrames(of)
    let frame = 0
    let listeners: ReadonlyArray<Subscription> = []
    const end = () => {
      cancelAnimationFrame(frame)
      for (const listener of listeners) {
        listener.unsubscribe()
      }
      stop = undefined
    }
    const halt = () => {
      end()
      events.stopped()
    }
    // From the first frame's own timestamp, so never negative
    let started: number | undefined
    const tick = (now: number) => {
      started ??= now
      if (advance(now - started)) {
        halt()
      } else {
        frame = requestAnimationFrame(tick)
      }
    }
    // A click, or a gesture MapLibre acts on, stops the flight or the orbit; a one-finger scroll
    // (or a plain wheel) under cooperative gestures does not
    const cooperative = () => map.cooperativeGestures.isEnabled()
    const grab = (event: MapTouchEvent) => {
      if (touchMovesMap(cooperative(), event.originalEvent.touches.length)) {
        halt()
      }
    }
    const spin = ({ originalEvent: wheel }: MapWheelEvent) => {
      const bypassed = map.cooperativeGestures.isBypassed(wheel)
      if (wheelMovesMap(cooperative(), wheel.ctrlKey, bypassed)) {
        halt()
      }
    }
    // Keys, the compass and the zoom buttons move the map with their event; our own frames without
    const interrupt = (event: MapMovementEvent) => {
      if (event.originalEvent !== undefined) {
        halt()
      }
    }
    listeners = [
      map.on('mousedown', halt),
      map.on('touchstart', grab),
      map.on('wheel', spin),
      map.on('movestart', interrupt),
    ]
    stop = end
    frame = requestAnimationFrame(tick)
  }

  const move = (motion: Motion, of: MapScene) => {
    stop?.()
    if (motion !== 'still') {
      start(motion, of)
    }
  }

  // The map brought from what it draws to what it is asked: only what differs is touched
  const sync = () => {
    if (!loaded) {
      return
    }
    const from = shown
    const to = wanted
    shown = to
    const moved = !sameTrack(from.track, to.track)
    const cut = moved || !same(from.cuts, to.cuts, sameNumber)
    if (moved) {
      setData('route', routeOf(to.track))
      map.setPaintProperty('tint', 'color-relief-color', tintOf(to.track, palette))
    }
    if (cut) {
      setData('cuts', pointsOf(to.track, to.cuts))
    }
    if (moved || !same(from.marks, to.marks, sameMark)) {
      place(to.track, to.marks)
    }
    if (!same(from.bounds, to.bounds, sameNumber)) {
      map.fitBounds(boxOf(to.bounds), { padding: PADDING })
    }
    if (from.ground !== to.ground) {
      for (const id of PHOTO_LAYERS) {
        if (map.getLayer(id) !== undefined) {
          map.setLayoutProperty(id, 'visibility', visibility(to.ground))
        }
      }
    }
    if (moved || from.hover !== to.hover) {
      setData('cursor', pointsOf(to.track, to.hover === null ? [] : [to.hover]))
    }
    if (from.motion !== to.motion) {
      move(to.motion, to)
    }
    // The presses the map has not done yet: a turn, and under reduced motion the flight's next
    // segment cut or the orbit's next 45°
    if (to.turned !== from.turned) {
      map.easeTo({ bearing: map.getBearing() + to.turned - from.turned })
    }
    if (to.flightSteps > from.flightSteps) {
      follow(to.track, to.cuts[(to.flightSteps - 1) % Math.max(1, to.cuts.length)] ?? 0)
    }
    if (to.orbitSteps > from.orbitSteps) {
      map.easeTo({
        center: [...middle(to.bounds)],
        bearing: map.getBearing() + ORBIT_STEP * (to.orbitSteps - from.orbitSteps),
      })
    }
  }

  place(scene.track, scene.marks)
  map.on('mousemove', 'route', (event) => {
    events.hovered(nearest(wanted.track, event.lngLat.lng, event.lngLat.lat))
  })
  map.on('mouseleave', 'route', () => events.hovered(null))
  map.on('load', () => {
    loaded = true
    events.loaded()
    sync()
  })
  map.on('error', (event) => warn(event.error))

  return {
    update: (next) => {
      wanted = next
      // A change the map refuses is not the page's end: the next one is tried again
      try {
        sync()
      } catch (error) {
        warn(error)
      }
    },
    remove: () => {
      stop?.()
      for (const marker of markers) {
        marker.remove()
      }
      map.remove()
    },
  }
}
