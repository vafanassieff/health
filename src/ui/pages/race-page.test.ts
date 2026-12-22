// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { RaceView } from '../../api/views.ts'
import type { AreaProgress } from '../../races/areas.ts'
import { HHMMSchema } from '../../races/race.ts'
import { SlugSchema } from '../../races/slug.ts'
import { MapReport, ShowRaceMap } from '../map/race-map.ts'
import type { MapScene } from '../map/race-map.ts'
import { AppRoute } from '../routes.ts'
import { apiOf } from '../testing.ts'

import { profileOf, RacePage } from './race-page.ts'

// A race's page on a test host: its states, its plan, the cursor its map and its profile share,
// and the download of its map area. The map itself never runs: the test reports for it.

type Race = NonNullable<RaceView>

const slug = SlugSchema.make('trail-des-cretes-2027')
const route = AppRoute.Race({ params: { slug } })

// A made-up course: ten points 1 050 m apart, up to 1 400 m then down, 8 min a point
const ALTITUDES = [1000, 1100, 1200, 1300, 1400, 1300, 1200, 1100, 1000, 950]
const track: Race['track'] = Arr.map(
  ALTITUDES,
  (altitude, i) => [6.1 + i * 0.01, 45.5, altitude, i * 1050, i * 480] as const
)

const AWS: Race['dem'] = {
  area: null,
  tiles: 'https://tiles.test/{z}/{x}/{y}.png',
  minzoom: 0,
  maxzoom: 12,
  attribution: 'AWS',
  bounds: null,
}

const IGN: Race['dem'] = {
  area: 'trail-des-cretes-2027',
  tiles: '/terrain/trail-des-cretes-2027/{z}/{x}/{y}.png',
  minzoom: 8,
  maxzoom: 16,
  attribution: '© IGN',
  bounds: [6, 45, 7, 46],
}

const PHOTOS: NonNullable<Race['ortho']> = {
  area: 'trail-des-cretes-2027',
  tiles: '/ortho/trail-des-cretes-2027/{z}/{x}/{y}.jpg',
  minzoom: 10,
  maxzoom: 17,
  attribution: '© IGN',
  bounds: [6, 45, 7, 46],
}

const view: Race['view'] = {
  slug,
  name: 'Trail des Crêtes',
  date: '2027-03-21',
  km: 9.5,
  d_plus: 400,
  d_minus: 450,
  km_effort: 13.4,
  planned: true,
  facts: {
    name: 'Trail des Crêtes',
    date: '2027-03-21',
    start_time: HHMMSchema.make('08:00'),
    aid_stations: [{ km: 4.2, name: 'Refuge', offers: 'eau, coca' }],
    cutoffs: [
      { km: 4.2, time: HHMMSchema.make('09:30') },
      { km: 8.4, time: HHMMSchema.make('09:15'), name: 'Col' },
    ],
    elevation: { source: 'gpx' },
  },
  ele_min: 950,
  ele_max: 1400,
  segments: [
    {
      index: 1,
      kind: 'climb',
      from_km: 0,
      to_km: 4.2,
      km: 4.2,
      d_plus: 400,
      d_minus: 0,
      grade_pct: 9.5,
      km_effort: 8.2,
      equivalent_km: 7.1,
      plan: {
        segment: 1,
        from_km: 0,
        to_km: 4.2,
        pace_s: 480,
        hr: { low: 150, high: 160 },
        fuel: 'un gel au sommet',
        notes: 'marcher les raidillons',
      },
    },
    {
      index: 2,
      kind: 'descent',
      from_km: 4.2,
      to_km: 9.5,
      km: 5.3,
      d_plus: 0,
      d_minus: 450,
      grade_pct: -8.7,
      km_effort: 5.2,
      equivalent_km: 4.6,
      plan: null,
    },
  ],
  fuel: { carbs_g_per_h: 60, gel_carbs_g: 25, water_ml_per_h: 500 },
  gel_every_s: 1500,
  notes: 'Partir prudemment.',
  warnings: ['Plan du segment 3 (km 9–12) : le parcours a changé, non appliqué.'],
  prediction: {
    total_s: 4320,
    reference: {
      id: 12,
      day: '2027-02-14',
      name: 'Sortie longue',
      distance_m: 21_100,
      moving_s: 6300,
      equivalent_m: 23_400,
    },
    segments: [
      {
        index: 1,
        time_s: 1920,
        start_s: 0,
        end_s: 1920,
        clock: { start: '08:00', end: '08:32' },
        gels: 1,
        water_ml: 267,
      },
      { index: 2, time_s: 2400, start_s: 1920, end_s: 4320, clock: null, gels: 2, water_ml: 333 },
    ],
    passings: [
      { kind: 'aid', km: 4.2, name: 'Refuge', offers: 'eau, coca', at_s: 1920, clock: '08:32' },
      {
        kind: 'cutoff',
        km: 4.2,
        name: null,
        at_s: 1920,
        cutoff: HHMMSchema.make('09:30'),
        timing: { clock: '08:32', margin_s: 3480 },
      },
      {
        kind: 'cutoff',
        km: 8.4,
        name: 'Col',
        at_s: 3840,
        cutoff: HHMMSchema.make('09:15'),
        timing: { clock: '09:04', margin_s: 660 },
      },
      {
        kind: 'cutoff',
        km: 9,
        name: 'Arrivée',
        at_s: 4100,
        cutoff: HHMMSchema.make('09:06'),
        timing: { clock: '09:08', margin_s: -120 },
      },
    ],
    gels: [
      { at_s: 1500, km: 3.3 },
      { at_s: 3000, km: 6.6 },
    ],
  },
}

const race: Race = { view, track, dem: IGN, ortho: PHOTOS, bounds: [6.1, 45.5, 6.19, 45.5] }

// The scene the page's map is given, but for `changes`
const scene = (changes: Partial<MapScene> = {}): MapScene => ({
  track,
  bounds: race.bounds,
  cuts: [4],
  marks: [
    { km: 4.2, label: 'Refuge ⏱ 09:30', kind: 'cutoff' },
    { km: 8.4, label: '⏱ 09:15', kind: 'cutoff' },
  ],
  dem: IGN,
  ortho: PHOTOS,
  hover: null,
  ground: 'satellite',
  motion: 'still',
  turned: 0,
  flightSteps: 0,
  orbitSteps: 0,
  ...changes,
})

// No Area call is answered: a race on its own area asks for none
const hostOf = (answer: Effect.Effect<RaceView, Refused>) =>
  apiOf({
    Race: (payload) => {
      assert.deepStrictEqual(payload, { slug })
      return answer
    },
  }).pipe(Layer.provideMerge(TestHost.layer()))

const found = hostOf(Effect.succeed(race))

const row = (name: RegExp) => HtmlLocator.role('row', { name })
const readout = Locator.className('hud-readout')
const profile = HtmlLocator.role('img', {
  name: 'Altitude : flèches gauche et droite pour lire les valeurs',
})
const download = HtmlLocator.role('button', { name: 'Télécharger le relief et les photos IGN' })

describe('profileOf', () => {
  test.effect('keeps one point in four and the finish, once per course', () =>
    Effect.sync(() => {
      const points = profileOf(track)
      assert.deepStrictEqual(
        Arr.map(points, (point) => [point.key, point.label, point.value]),
        [
          ['0', 'km 0', 1000],
          ['4200', 'km 4,2', 1400],
          ['8400', 'km 8,4', 1000],
          ['9450', `km ${(9.45).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}`, 950],
        ]
      )
      assert.strictEqual(profileOf(track), points)
      assert.deepStrictEqual(profileOf([]), [])
    })
  )
})

describe('RacePage', () => {
  test.effect('shows the loading line until the race arrives', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      assert.strictEqual(play.root.head().title, 'Objectif')
      yield* play.expect(Locator.text('Chargement…')).toHaveAttribute('class', 'muted')
      yield* play.expect(Locator.tag('main')).toHaveAttribute('class', 'hud')
    }).pipe(over(hostOf(Effect.never)))
  )

  test.effect('says so when the race does not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('L’objectif ne se charge pas.')
    }).pipe(over(hostOf(Effect.fail(new Refused({ status: 500, message: 'boom' })))))
  )

  test.effect('says so when there is no race of that slug', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play.expect(HtmlLocator.role('heading', { name: 'Objectif introuvable' })).toExist()
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Retour aux objectifs' }))
        .toHaveAttribute('href', '/races')
      assert.strictEqual(play.root.head().title, 'Objectif')
    }).pipe(over(hostOf(Effect.succeed(null))))
  )

  test.effect('asks nothing for an address that cannot be a race', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, {
        route: AppRoute.Race({ params: { slug: 'Pas Un Slug' } }),
      })
      yield* play.expect(HtmlLocator.role('heading', { name: 'Objectif introuvable' })).toExist()
      // Any call would be a defect: the test answers none
    }).pipe(over(apiOf({}).pipe(Layer.provideMerge(TestHost.layer()))))
  )

  test.effect('shows the race’s numbers', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      assert.strictEqual(play.root.head().title, 'Trail des Crêtes')
      yield* play
        .expect(HtmlLocator.role('link', { name: '← Objectifs' }))
        .toHaveAttribute('href', '/races')
      yield* play
        .expect(Locator.className('hud-kicker'))
        .toHaveText('Objectif · dimanche 21 mars 2027')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Trail des Crêtes' })).toExist()
      yield* play.expect(Locator.className('hud-fact')).toHaveCount(6)
      yield* play
        .expect(Locator.className('hud-facts'))
        .toHaveText(
          'Distance9,5 kmD+ / D−400 / 450 mkm-effort13,4Altitude950–1 400 mDépart08:00Prévision1:12:00'
        )
    }).pipe(over(found))
  )

  test.effect('shows the plan segment by segment, with the predicted times', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play
        .expect(Locator.text('Prévision d’après « Sortie longue » du dimanche 14 février'))
        .toHaveText(
          /: 21,1 km en 1:45:00 \(23,4 km à plat équivalents\), étendue à la distance de l’objectif \(Riegel 1,06\)/u
        )
      yield* play
        .expect(row(/^# Type km Dist\./u))
        .toHaveText('#TypekmDist.D+ / D−Pentekm-effortCibleTempsPassageGelsEauNotes')
      const climb = row(/^1 Montée/u)
      yield* play.expect(climb).toHaveAttribute('class', 'seg-climb')
      yield* play
        .expect(climb)
        .toHaveText(
          '1Montée0–4,24,2+400 / −09,5 %8,28:00/km · FC 150–16032:0008:321267 mlun gel au sommet — marcher les raidillons'
        )
      yield* play
        .expect(Locator.text('Montée').pipe(Locator.inside(climb)))
        .toHaveAttribute('class', 'hud-kind climb')
      // No plan for the descent, and no clock: its passage as a time from the start
      const descent = row(/^2 Descente/u)
      yield* play.expect(descent).toHaveAttribute('class', 'seg-descent')
      yield* play
        .expect(descent)
        .toHaveText('2Descente4,2–9,55,3+0 / −450-8,7 %5,2–40:001:12:002333 ml–')
      yield* play.expect(Locator.tag('td').pipe(Locator.inside(descent))).toHaveCount(13)
      yield* play.expect(Locator.text('Partir prudemment.')).toHaveAttribute('class', 'note')
      yield* play
        .expect(Locator.className('hud-warnings'))
        .toHaveText('Plan du segment 3 (km 9–12) : le parcours a changé, non appliqué.')
    }).pipe(over(found))
  )

  test.effect('shows the aid stations, the cutoffs with their margin, and the fuelling', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play.expect(row(/^km Point Passage/u)).toHaveText('kmPointPassageBarrièreMarge')
      yield* play.expect(row(/Refuge \(eau, coca\)/u)).toHaveText('4,2Refuge (eau, coca)08:32')
      yield* play.expect(row(/^4,2 Barrière 08:32/u)).toHaveText('4,2Barrière08:3209:3058:00')
      yield* play.expect(Locator.text('58:00')).toHaveAttribute('class', 'status good')
      // Under half an hour of margin, and past the cutoff
      yield* play.expect(row(/Barrière · Col/u)).toHaveText('8,4Barrière · Col09:0409:1511:00')
      yield* play.expect(Locator.text('11:00')).toHaveAttribute('class', 'status bad')
      yield* play
        .expect(row(/Barrière · Arrivée/u))
        .toHaveText('9Barrière · Arrivée09:0809:06−2:00')
      yield* play.expect(Locator.text('−2:00')).toHaveAttribute('class', 'status bad')
      yield* play
        .expect(
          Locator.text(
            '60 g de glucides par heure, gels de 25 g : un toutes les 25 min · 500 ml d’eau par heure.'
          )
        )
        .toExist()
      yield* play.expect(Locator.className('hud-gels')).toHaveText('25:00 · km 3,350:00 · km 6,6')
      yield* play.expect(Locator.tag('li').pipe(Locator.inside(Locator.tag('ol')))).toHaveCount(2)
    }).pipe(over(found))
  )

  test.effect('keeps the plan readable without a run to predict from', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play
        .expect(
          Locator.text(
            'Pas de sortie de 3 km ou plus sur l’année : pas de prévision, le plan reste lisible.'
          )
        )
        .toHaveAttribute('class', 'note')
      yield* play.expect(Locator.className('hud-facts')).toHaveText(/Départ–Prévision–$/u)
      yield* play.expect(row(/^1 Montée/u)).toHaveText('1Montée0–4,24,2+400 / −09,5 %8,2––––––')
      yield* play.expect(Locator.text('Ravitos et barrières')).toBeAbsent()
      yield* play.expect(Locator.text('Ravitaillement')).toBeAbsent()
      yield* play.expect(Locator.className('hud-warnings')).toBeAbsent()
      // No stations nor cutoffs to mark on the map
      yield* play.expectMount(ShowRaceMap(scene({ marks: [] })))
    }).pipe(
      over(
        hostOf(
          Effect.succeed({
            ...race,
            view: {
              ...view,
              facts: { name: view.name, date: view.date, elevation: { source: 'gpx' } },
              segments: Arr.map(view.segments, (segment) => ({ ...segment, plan: null })),
              notes: null,
              warnings: [],
              prediction: null,
            },
          })
        )
      )
    )
  )

  test.effect('gives the course to the 3D map, with its segment cuts and its marks', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play.expectMount(Locator.className('race-map-canvas'), ShowRaceMap(scene()))
      yield* play
        .expect(Locator.className('race-map').pipe(Locator.inside(Locator.className('hud-map'))))
        .toExist()
      yield* play
        .expect(Locator.className('race-map-hint'))
        .toHaveText(
          'Clic droit + glisser (ou Ctrl + glisser) : pivoter et incliner · Maj + ← → sur la carte sélectionnéeDeux doigts : déplacer, zoomer, pivoter · trois doigts : incliner · la boussole remet le nord et à plat'
        )
      // On its own area already: no download to offer
      yield* play.expect(download).toBeAbsent()
      yield* play.expect(Locator.className('race-area')).toBeAbsent()
    }).pipe(over(found))
  )

  test.effect('shares one cursor between the map and the profile', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play.expect(readout).toHaveText('Survole le profil ou le tracé')
      yield* play.expect(readout).toHaveAttribute('aria-live', 'polite')
      yield* play.expect(profile).toHaveAttribute('viewBox', /^0 0 \d+ 160$/u)
      yield* play.expect(Locator.className('crosshair')).toBeAbsent()

      // The map's pointer on the course: the readout and the profile's crosshair follow
      yield* play.mounted(ShowRaceMap, MapReport.Hovered({ index: 6 }))
      yield* play
        .expect(readout)
        .toHaveText('km 6,3 · 1 200 m · segment 2 (descente) · passage 48:00')
      yield* play.expect(Locator.className('crosshair')).toExist()
      yield* play.expect(Locator.className('tooltip')).toHaveText(/^km 8,4/u)
      yield* play.expectMount(ShowRaceMap(scene({ hover: 6 })))

      yield* play.mounted(ShowRaceMap, MapReport.Hovered({ index: 2 }))
      yield* play
        .expect(readout)
        .toHaveText('km 2,1 · 1 200 m · segment 1 (montée) · passage 16:00')

      // The profile read with the keys: the map's cursor goes to its point of the course
      yield* play.focus(profile)
      yield* play.press('Home')
      yield* play.expect(readout).toHaveText('km 0 · 1 000 m · segment 1 (montée) · passage 0:00')
      yield* play.expectMount(ShowRaceMap(scene({ hover: 0 })))
      yield* play.press('ArrowRight')
      yield* play.expectMount(ShowRaceMap(scene({ hover: 4 })))
      // The profile's last point is the finish, not a fourth point further
      yield* play.press('End')
      yield* play.expectMount(ShowRaceMap(scene({ hover: 9 })))
      yield* play
        .expect(readout)
        .toHaveText('km 9,45 · 950 m · segment 2 (descente) · passage 1:12:00')

      yield* play.blur(profile)
      yield* play.expect(readout).toHaveText('Survole le profil ou le tracé')
      yield* play.expectMount(ShowRaceMap(scene()))
    }).pipe(over(found))
  )

  test.effect('downloads the course’s area, then stands the map on it', () => {
    const server: { race: Race; area: AreaProgress | null; races: number; builds: number } = {
      race: { ...race, dem: AWS, ortho: null },
      area: null,
      races: 0,
      builds: 0,
    }
    const progress = (phase: AreaProgress['phase'], done: number, total: number) => ({
      area: 'trail-des-cretes-2027',
      phase,
      done,
      total,
      error: null,
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacePage, { route })
      yield* play.expectMount(ShowRaceMap(scene({ dem: AWS, ortho: null, ground: 'relief' })))
      yield* play.expect(download).toHaveAttributes({ type: 'button', class: 'secondary' })
      yield* play
        .expect(Locator.className('note').pipe(Locator.inside(Locator.className('race-area'))))
        .toHaveText(
          'Le relief vient pour l’instant des tuiles d’AWS, à 30 m. IGN donne le relief au mètre et les photos aériennes autour du parcours : téléchargés une fois sur ce serveur.'
        )
      assert.strictEqual(server.races, 1)

      yield* play.click(download)
      assert.strictEqual(server.builds, 1)
      yield* play.expect(download).toBeDisabled()
      yield* play
        .expect(
          Locator.attr('aria-live', 'polite').pipe(Locator.inside(Locator.className('race-area')))
        )
        .toHaveText('En attente d’un autre téléchargement…')

      server.area = progress('photos', 30, 120)
      yield* TestClock.adjust('2 seconds')
      yield* play
        .expect(
          Locator.attr('aria-live', 'polite').pipe(Locator.inside(Locator.className('race-area')))
        )
        .toHaveText('Photos IGN · 30 / 120 tuiles')

      // Done: the race is read again, with its own area's tiles and photos
      server.area = progress('done', 120, 120)
      server.race = race
      yield* TestClock.adjust('2 seconds')
      yield* play.expect(download).toBeAbsent()
      yield* play.expect(Locator.className('race-area')).toBeAbsent()
      yield* play.expectMount(ShowRaceMap(scene()))
      assert.isAtLeast(server.races, 2)
    }).pipe(
      over(
        apiOf({
          Race: () => {
            server.races += 1
            return Effect.succeed(server.race)
          },
          Area: (payload) => {
            assert.deepStrictEqual(payload, { target: { race: slug } })
            return Effect.succeed(server.area)
          },
          BuildArea: () => {
            server.builds += 1
            server.area = progress('queued', 0, 0)
            return Effect.succeed(server.area)
          },
        }).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  })

  test.effect('renders on the server while its area downloads, without waiting for the end', () =>
    Effect.gen(function* () {
      const result = yield* ssr(RacePage, { route })
      assert.include(result.html, 'Relief IGN · 8 / 32 tuiles')
      assert.include(result.html, 'class="race-area-bar"')
      assert.include(result.html, 'class="race-map-canvas"')
    }).pipe(
      over(
        apiOf({
          Race: () => Effect.succeed({ ...race, dem: AWS, ortho: null }),
          Area: () =>
            Effect.succeed({
              area: 'trail-des-cretes-2027',
              phase: 'relief' as const,
              done: 8,
              total: 32,
              error: null,
            }),
        }).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  )

  test.effect('renders on the server, the map’s place and the plan included', () =>
    Effect.gen(function* () {
      const result = yield* ssr(RacePage, { route })
      assert.include(result.html, 'Trail des Crêtes')
      assert.include(result.html, 'class="race-map-canvas"')
      assert.include(result.html, 'Plan par segment')
      assert.include(result.html, 'Ravitos et barrières')
    }).pipe(over(found))
  )
})
