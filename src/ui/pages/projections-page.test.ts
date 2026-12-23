// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { ProjectionsView } from '../../api/views.ts'
import { addDays } from '../../days.ts'
import type { Feature } from '../../features.ts'
import type { Slug } from '../../races/slug.ts'
import type { Projection } from '../../vision/trend.ts'
import { apiOf } from '../testing.ts'

import { ProjectionsPage } from './projections-page.ts'

// The /projections page on a test host, over made-up trends: the race's parts only while the races
// part is on, the weight only while the nutrition part is

const TODAY = '2026-12-05'
const RACE = {
  slug: 'marathon-de-paris-2027' as Slug,
  name: 'Marathon de Paris',
  date: addDays(TODAY, 14),
  km: 42.195,
  km_effort: 42.6,
  predicted_s: 12_900,
}

// Twelve weeks from `start`, `step` a week, then two weeks ahead to the race in a band of two steps
// each side
const ahead = (day: string, value: number, step: number) => ({
  day,
  value,
  low: value - 2 * Math.abs(step),
  high: value + 2 * Math.abs(step),
})
const trend = (
  start: number,
  step: number,
  slope: number
): Extract<Projection, { readonly kind: 'trend' }> => ({
  kind: 'trend',
  weeks: Array.from({ length: 12 }, (_, index) => ({
    day: addDays(TODAY, -7 * (11 - index)),
    value: start + step * index,
  })),
  slope,
  slope_low: slope - 1,
  slope_high: slope + 1,
  ahead: [
    ahead(addDays(TODAY, 7), start + step * 12, step),
    ahead(RACE.date, start + step * 13, step),
  ],
})

const viewOf = (over: Partial<ProjectionsView> = {}): ProjectionsView => ({
  today: TODAY,
  race: RACE,
  time: {
    label: 'marathon',
    last: { day: TODAY, value: 13_020 },
    projection: trend(13_500, -40, -45),
  },
  weight: { last: { day: addDays(TODAY, -1), value: 72.4 }, projection: trend(74, -0.2, -0.2) },
  load: {
    points: [
      { day: addDays(TODAY, -1), acute: 400, chronic: 380, ratio: 400 / 380, projected: false },
      { day: TODAY, acute: 420, chronic: 400, ratio: 1.05, projected: false },
      { day: addDays(TODAY, 1), acute: 560, chronic: 410, ratio: 1.6, projected: true },
    ],
    planned: [
      { day: addDays(TODAY, 1), name: 'Sortie longue', sport: 'running', load: 140 },
      { day: addDays(TODAY, 2), name: 'Natation', sport: 'lap_swimming', load: null },
    ],
  },
  ...over,
})

const projections = (
  features: ReadonlyArray<Feature>,
  options: { readonly view?: ProjectionsView; readonly calls?: Parameters<typeof apiOf>[0] } = {}
) =>
  apiOf({
    Settings: () => Effect.succeed({ theme: 'classic' as const, features }),
    Projections: () => Effect.succeed(options.view ?? viewOf()),
    ...options.calls,
  }).pipe(Layer.provideMerge(TestHost.layer()))

// A card's facts, each label, value and note apart
const PART = Locator.make('a fact’s label, value or note', (root) => {
  const parts = new Set(
    Arr.flatMap(['label', 'value', 'note'], (name) => Locator.all(root, Locator.className(name)))
  )
  return Arr.filter(Locator.elements(root), (node) => parts.has(node))
})
const partsOf = (node: Locator.Node | undefined) =>
  node === undefined ? [] : Arr.map(Locator.all(node, PART), (part) => Locator.textOf(part))
const chart = (name: string) =>
  HtmlLocator.role('img', { name: `${name} : flèches gauche et droite pour lire les valeurs` })

describe('ProjectionsPage', () => {
  test.effect('shows the loading line until the projections arrive', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      assert.strictEqual(play.root.head().title, 'Projections')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Projections', level: 1 })).toExist()
      yield* play.expect(Locator.text('Chargement…')).toExist()
    }).pipe(over(projections([], { calls: { Projections: () => Effect.never } })))
  )

  test.effect('says so when they do not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Les projections ne se chargent pas.')
    }).pipe(
      over(
        projections([], {
          calls: { Projections: () => Effect.fail(new Refused({ status: 500, message: 'boom' })) },
        })
      )
    )
  )

  test.effect('carries the time and the weight to the race, and the load over the plan', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      yield* play
        .expect(Locator.text('Où mènent les 12 dernières semaines', { exact: false }))
        .toHaveText(
          'Où mènent les 12 dernières semaines si rien ne change, jusqu’au Marathon de Paris le samedi 19 décembre. Une tendance, pas une promesse.'
        )
      const headings = play.root.all(HtmlLocator.role('heading', { level: 2 }))
      assert.deepStrictEqual(
        Arr.map(headings, (node) => Locator.textOf(node)),
        ['Temps prédit, marathon', 'Poids', 'Charge et forme']
      )

      // The facts of each card, in the page's order
      const [time, weight, load] = play.root.all(Locator.className('facts'))
      // The time: Garmin's today, on race day if it goes on, the slope, the course's own
      assert.deepStrictEqual(partsOf(time), [
        'Garmin aujourd’hui',
        '3 h 37',
        'sam. 5 déc.',
        'Le 19 déc., si ça continue',
        '3 h 36',
        'entre 3 h 35 et 3 h 38',
        'Tendance',
        '−45 s / sem.',
        'sur 12 semaines',
        'Sur le parcours',
        '3 h 35',
        'prévision de la course',
      ])
      yield* play
        .expect(HtmlLocator.role('link', { name: 'prévision de la course' }))
        .toHaveAttribute('href', '/races/marathon-de-paris-2027')
      yield* play.expect(chart('Prédiction Garmin')).toExist()
      assert.deepStrictEqual(
        Arr.map(
          play.root.all(Locator.tag('span').pipe(Locator.inside(Locator.className('legend')))),
          (node) => Locator.textOf(node)
        ),
        [
          'Prédiction Garmin',
          'si la tendance continue',
          'fourchette à 80 %',
          'Poids',
          'si la tendance continue',
          'fourchette à 80 %',
          'Ratio aiguë / chronique',
          'avec les séances prévues',
          'zone 0,8–1,3',
        ]
      )

      // The weight
      assert.deepStrictEqual(partsOf(weight), [
        'Dernière pesée',
        '72,4 kg',
        'ven. 4 déc.',
        'Le 19 déc., si ça continue',
        '71,4 kg',
        'entre 71 kg et 71,8 kg',
        'Tendance',
        '−0,2 kg / sem.',
        'sur 12 semaines',
      ])

      // The load: today's ratio, where the plan takes it, the sessions planned
      assert.deepStrictEqual(partsOf(load), [
        'Aiguë, 7 jours',
        '420',
        'Chronique, par semaine',
        '400',
        'Ratio aujourd’hui',
        '1,05',
        'dans la zone',
        'Le 6 déc., avec le prévu',
        '1,6',
        'un pic : à éviter',
      ])
      yield* play.expect(chart('Ratio aiguë / chronique')).toExist()
      assert.deepStrictEqual(
        Arr.map(
          play.root.all(
            HtmlLocator.role('listitem').pipe(
              Locator.inside(HtmlLocator.role('list', { name: 'Séances prévues' }))
            )
          ),
          (node) => Locator.textOf(node)
        ),
        [
          'dim. 6 déc. · Sortie longue · charge 140 estimée',
          'lun. 7 déc. · Natation · non estimée, pas de séance récente de Natation',
        ]
      )
    }).pipe(over(projections(['races', 'nutrition'])))
  )

  test.effect('leaves the race and the weight out while their parts are off', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      const headings = play.root.all(HtmlLocator.role('heading', { level: 2 }))
      assert.deepStrictEqual(
        Arr.map(headings, (node) => Locator.textOf(node)),
        ['Temps prédit, marathon', 'Charge et forme']
      )
      yield* play
        .expect(Locator.text('Où mènent les 12 dernières semaines', { exact: false }))
        .toHaveText(
          'Où mènent les 12 dernières semaines si rien ne change. Une tendance, pas une promesse.'
        )
      // Carried nowhere, and no word of a race to add
      yield* play.expect(Locator.text('si ça continue', { exact: false })).toBeAbsent()
      yield* play.expect(Locator.text('Aucune course à venir', { exact: false })).toBeAbsent()
    }).pipe(
      over(
        projections([], {
          view: viewOf({
            race: null,
            time: {
              label: 'marathon',
              last: { day: TODAY, value: 13_020 },
              projection: { ...trend(13_500, -40, -45), ahead: [] },
            },
          }),
        })
      )
    )
  )

  test.effect('says why a trend goes nowhere, too few weeks, a trail, an empty plan', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      yield* play
        .expect(Locator.text('est un trail', { exact: false }))
        .toHaveText(
          'Marathon de Paris est un trail : les prédictions de Garmin, sur route, ne s’y appliquent pas. La prévision du parcours est sur sa page.'
        )
      yield* play
        .expect(HtmlLocator.role('link', { name: 'page' }))
        .toHaveAttribute('href', '/races/marathon-de-paris-2027')
      yield* play
        .expect(Locator.text('Pas encore assez de recul', { exact: false }))
        .toHaveText('Pas encore assez de recul : 4 semaines sur les 6 qu’il faut, avec une pesée.')
      yield* play.expect(Locator.text('Pas encore 28 jours de séances', { exact: false })).toExist()
      yield* play
        .expect(Locator.text('Rien de prévu au calendrier Garmin', { exact: false }))
        .toExist()
    }).pipe(
      over(
        projections(['races', 'nutrition'], {
          view: viewOf({
            time: null,
            weight: { last: null, projection: { kind: 'too-few', weeks: 4 } },
            load: { points: [], planned: [] },
          }),
        })
      )
    )
  )

  test.effect('gives a slope that reads zero no sign', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      const [, weight] = play.root.all(Locator.className('facts'))
      assert.include(partsOf(weight), '0 kg / sem.')
    }).pipe(
      over(
        projections(['races', 'nutrition'], {
          view: viewOf({
            weight: { last: { day: TODAY, value: 70.6 }, projection: trend(70.6, -0.03, -0.03) },
          }),
        })
      )
    )
  )

  test.effect('says a race is too far for the weeks read', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ProjectionsPage, {})
      yield* play
        .expect(
          Locator.text(
            'Marathon de Paris est à plus de 24 semaines : trop loin pour y prolonger 12 semaines.'
          )
        )
        .toHaveCount(2)
    }).pipe(
      over(
        projections(['races', 'nutrition'], {
          view: viewOf({
            race: { ...RACE, date: addDays(TODAY, 200) },
            time: {
              label: 'marathon',
              last: { day: TODAY, value: 13_020 },
              projection: { ...trend(13_500, -40, -45), ahead: [] },
            },
            weight: {
              last: { day: TODAY, value: 72 },
              projection: { ...trend(74, -0.2, -0.2), ahead: [] },
            },
          }),
        })
      )
    )
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(ProjectionsPage, {})
      assert.include(result.html, 'Charge et forme')
      assert.include(result.adopted, '/ProjectionsPage/LineChart[load]')
    }).pipe(over(projections(['races'])))
  )
})
