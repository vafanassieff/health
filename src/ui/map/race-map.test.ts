import { describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { Component } from 'effect/ui'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { MapReport, RaceMap, RaceMapEvents, ShowRaceMap, StoreGround } from './race-map.ts'
import type { MapScene, RaceMapProps } from './race-map.ts'

// The 3D map's component without its map: no mount runs in a test, the test reports for it and
// reads the scene the map would be given

const course: typeof RaceMapProps.Type = {
  track: [
    [6.1, 45.5, 1000, 0, 0],
    [6.1003, 45.5, 1005, 25, 12],
    [6.1006, 45.5, 1005, 50, 20],
    [6.1009, 45.5, 1000, 75, 26],
  ],
  bounds: [6.1, 45.5, 6.1009, 45.5],
  cuts: [2],
  marks: [{ km: 0.05, label: 'Refuge', kind: 'aid' }],
  dem: {
    area: 'tar',
    tiles: '/terrain/tar/{z}/{x}/{y}.png',
    minzoom: 8,
    maxzoom: 16,
    attribution: '© IGN',
    bounds: [6, 45, 7, 46],
  },
  ortho: {
    area: 'tar',
    tiles: '/ortho/tar/{z}/{x}/{y}.jpg',
    minzoom: 10,
    maxzoom: 17,
    attribution: '© IGN',
    bounds: [6, 45, 7, 46],
  },
  hover: null,
}

// The scene a map just opened is given, but for `changes`
const scene = (changes: Partial<MapScene> = {}): MapScene => ({
  ...course,
  ground: 'satellite',
  motion: 'still',
  turned: 0,
  flightSteps: 0,
  orbitSteps: 0,
  ...changes,
})

const REDUCED = '(prefers-reduced-motion: reduce)'

const button = (name: string) => HtmlLocator.role('button', { name })
const fly = button('▶ Survoler le parcours')
const orbit = button('◎ Orbite')
const left = button('Pivoter de 22,5° à gauche')
const right = button('Pivoter de 22,5° à droite')
const grounds = HtmlLocator.role('group', { name: 'Fond de carte' })
const ground = (name: string) => button(name).pipe(Locator.inside(grounds))
const failure = Locator.text(
  "La carte 3D n'a pas pu s'afficher (WebGL indisponible ?). Le profil et le plan restent là."
)

describe('RaceMap', () => {
  test.effect('hands the course to the map, its buttons idle until the map has loaded', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.expectMount(Locator.className('race-map-canvas'), ShowRaceMap(scene()))
        .expect(HtmlLocator.role('region', { name: /^Carte 3D du parcours : glisser/u }))
        .toExist()
        .expect(HtmlLocator.role('button'))
        .toHaveCount(6)
        .expect(fly)
        .toBeDisabled()
        .expect(left)
        .toBeDisabled()
        .expect(orbit)
        .toBeDisabled()
        .expect(ground('Relief'))
        .toBeDisabled()
        .expect(Locator.className('hud-legend'))
        .toHaveText('descente plat montée raide')
        .mounted(ShowRaceMap, MapReport.Loaded())
        .expect(fly)
        .toBeDisabled(false)
        .expect(right)
        .toBeDisabled(false)
        .expect(orbit)
        .toBeDisabled(false)
        .expect(ground('Satellite'))
        .toBeDisabled(false)
        .expect(failure)
        .toBeAbsent()
    })
  )

  test.effect('takes the ground the visitor chose last from the map', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.expect(ground('Satellite'))
        .toHaveAttribute('aria-pressed', 'true')
        .mounted(ShowRaceMap, MapReport.Started({ ground: 'relief' }))
        .expectMount(ShowRaceMap(scene({ ground: 'relief' })))
        .expect(ground('Relief'))
        .toHaveAttribute('aria-pressed', 'true')
        .expect(ground('Satellite'))
        .toHaveAttribute('aria-pressed', 'false')
    })
  )

  test.effect('flies along the course or orbits it, until stopped', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.mounted(ShowRaceMap, MapReport.Loaded())
        .click(fly)
        .expectMount(ShowRaceMap(scene({ motion: 'flight' })))
        .expect(fly)
        .toBeAbsent()
        // The flight reached the finish, or the visitor took the map in hand
        .mounted(ShowRaceMap, MapReport.Stopped())
        .expectMount(ShowRaceMap(scene()))
        .click(fly)
        .click(button('■ Stop'))
        .expectMount(ShowRaceMap(scene()))
        .click(orbit)
        .expectMount(ShowRaceMap(scene({ motion: 'orbit' })))
        .expect(button('■ Arrêter l’orbite'))
        .toExist()
        // One motion at a time
        .click(fly)
        .expectMount(ShowRaceMap(scene({ motion: 'flight' })))
        .expect(orbit)
        .toExist()
    })
  )

  test.effect('turns by 22.5° a press, which stops what flies', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.mounted(ShowRaceMap, MapReport.Loaded())
        .click(fly)
        .click(right)
        .expectMount(ShowRaceMap(scene({ turned: 22.5 })))
        .click(right)
        .click(left)
        .click(left)
        .click(left)
        .expectMount(ShowRaceMap(scene({ turned: -22.5 })))
    })
  )

  test.effect('steps instead of moving when the visitor asks for less motion', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.mounted(ShowRaceMap, MapReport.Loaded())
        .click(orbit)
        // The orbit running when the setting changes: its button stops it first
        .mediaQuery(REDUCED, true)
        .click(fly)
        .expectMount(ShowRaceMap(scene()))
        .click(fly)
        .click(fly)
        .expectMount(ShowRaceMap(scene({ flightSteps: 2 })))
        .expect(fly)
        .toExist()
        .click(orbit)
        .expectMount(ShowRaceMap(scene({ flightSteps: 2, orbitSteps: 1 })))
        .mediaQuery(REDUCED, false)
        .click(orbit)
        .expectMount(ShowRaceMap(scene({ motion: 'orbit', flightSteps: 2, orbitSteps: 1 })))
    })
  )

  test.effect('changes the ground and remembers the choice', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.mounted(ShowRaceMap, MapReport.Loaded())
        .click(ground('Relief'))
        .expectExact(StoreGround.make({ ground: 'relief' }))
        .resolve(StoreGround, Component.noop)
        .expectMount(ShowRaceMap(scene({ ground: 'relief' })))
        .expect(ground('Relief'))
        .toHaveAttribute('aria-pressed', 'true')
        .click(ground('Satellite'))
        .expectExact(StoreGround.make({ ground: 'satellite' }))
        .resolve(StoreGround, Component.noop)
        .expectMount(ShowRaceMap(scene()))
    })
  )

  test.effect('stands on the relief, without a choice, where there are no photos', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, { ...course, ortho: null })
      s.expectMount(ShowRaceMap(scene({ ortho: null, ground: 'relief' })))
        .expect(grounds)
        .toBeAbsent()
        .expect(HtmlLocator.role('button'))
        .toHaveCount(4)
    })
  )

  test.effect('has nothing to fly along on a course of one point', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, { ...course, track: course.track.slice(0, 1) })
      s.mounted(ShowRaceMap, MapReport.Loaded())
        .expect(fly)
        .toBeDisabled()
        .expect(orbit)
        .toBeDisabled(false)
    })
  )

  test.effect('gives the map the page’s cursor, and the page the point hovered on the map', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.props({ ...course, hover: 3 })
        .expectMount(ShowRaceMap(scene({ hover: 3 })))
        .mounted(ShowRaceMap, MapReport.Hovered({ index: 2 }))
        .emitted(RaceMapEvents.Hovered({ index: 2 }))
        .mounted(ShowRaceMap, MapReport.Hovered({ index: null }))
        .emitted(RaceMapEvents.Hovered({ index: null }))
    })
  )

  test.effect('says so when the map cannot show, its buttons left idle', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, course)
      s.mounted(ShowRaceMap, MapReport.Failed())
        .expect(failure)
        .toExist()
        .expect(fly)
        .toBeDisabled()
        .expect(ground('Relief'))
        .toBeDisabled()
    })
  )

  test.effect('makes another map when the tiles change', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RaceMap, { ...course, ortho: null })
      const aws = {
        ...course.dem,
        area: null,
        tiles: 'https://tiles.test/{z}/{x}/{y}.png',
        bounds: null,
      }
      s.expectMount(ShowRaceMap(scene({ ortho: null, ground: 'relief' })))
        .mounted(ShowRaceMap, MapReport.Loaded())
        .click(fly)
        // The area's download ended: the page gives its tiles and its photos
        .props({ ...course, dem: aws, ortho: null })
        .expectMount(ShowRaceMap(scene({ dem: aws, ortho: null, ground: 'relief' })))
        .expect(fly)
        .toBeDisabled()
        .props(course)
        .expectMount(ShowRaceMap(scene()))
        .expect(ground('Satellite'))
        .toHaveAttribute('aria-pressed', 'true')
        .mounted(ShowRaceMap, MapReport.Loaded())
        .expect(fly)
        .toBeDisabled(false)
    })
  )
})
