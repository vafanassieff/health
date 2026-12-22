// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { RunRow, RunsSpan, RunsView } from '../../stats.ts'
import { App } from '../app.ts'
import { AppRoute } from '../routes.ts'
import { apiOf } from '../testing.ts'

import { RunsPage } from './runs-page.ts'

// The runs page on a test host: its states, the period it asks, its links

const run = (id: number, day: string, name: string | null): RunRow => ({
  id,
  day,
  start_local: `${day}T08:47:00`,
  name,
  sport: 'trail_running',
  distance_km: 12.34,
  moving_s: 4000,
  pace_s: 324,
  avg_hr: 148,
  ascent_m: 310,
  training_load: 95,
  aerobic_te: 3.1,
})

const runsView = (span: RunsSpan, runs: ReadonlyArray<RunRow>): RunsView => ({
  today: '2026-03-10',
  span,
  year: { runs: 21, distance_km: 240, moving_h: 26, ascent_m: 5100, pace_s: 330, avg_hr: 150 },
  last28: { runs: 9, distance_km: 101.5, moving_h: 10, ascent_m: 2000, pace_s: 320, avg_hr: 149 },
  previous28: {
    runs: 7,
    distance_km: 90,
    moving_h: 9,
    ascent_m: 1500,
    pace_s: 335,
    avg_hr: 149,
  },
  longest: runs[0] ?? null,
  vo2max: { day: '2026-03-08', value: 54.2 },
  predictions: {
    day: '2026-03-09',
    race_5k_s: 1230,
    race_10k_s: 2580,
    race_half_s: 5700,
    race_marathon_s: 12_000,
  },
  weeks: [
    { week: '2026-02-23', distance_km: 31, runs: 3 },
    { week: '2026-03-02', distance_km: 42.5, runs: 4 },
  ],
  zones: { z1_s: 600, z2_s: 7200, z3_s: 1800, z4_s: 900, z5_s: 120 },
  runs,
})

const RUNS = [run(12, '2026-03-08', 'Sortie longue'), run(11, '2026-03-05', null)]

// The spans the page asked, in order, beside the answers
const hostOf = (
  answer: (span: RunsSpan) => Effect.Effect<RunsView, Refused>,
  asked: Array<RunsSpan> = []
) =>
  apiOf({
    Runs: ({ span }) => {
      asked.push(span)
      return answer(span)
    },
  }).pipe(Layer.provideMerge(TestHost.layer()))

const period = HtmlLocator.role('navigation', { name: 'Période' })
const periodLink = (name: string) => HtmlLocator.role('link', { name }).pipe(Locator.inside(period))

describe('RunsPage', () => {
  test.effect('shows the loading line until the runs arrive', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RunsPage, { route: AppRoute.Runs() })
      assert.strictEqual(play.root.head().title, 'Sorties')
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(HtmlLocator.role('heading', { name: 'Sorties' })).toExist()
      // The period switch does not wait for the data
      yield* play.expect(periodLink('26 semaines')).toHaveAttribute('aria-current', 'page')
    }).pipe(over(hostOf(() => Effect.never)))
  )

  test.effect('says so when the runs do not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RunsPage, { route: AppRoute.Runs() })
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Les sorties ne se chargent pas.')
    }).pipe(over(hostOf(() => Effect.fail(new Refused({ status: 500, message: 'boom' })))))
  )

  test.effect('shows a period without a run', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RunsPage, { route: AppRoute.Runs() })
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Toutes les séances →' }))
        .toHaveAttribute('href', '/activities')
      yield* play.expect(HtmlLocator.role('table')).toBeAbsent()
      yield* play.expect(Locator.className('facts')).toHaveText(/Plus longue sortie\s*–/u)
    }).pipe(over(hostOf((span) => Effect.succeed(runsView(span, [])))))
  )

  test.effect('shows the runs of the span asked', () => {
    const asked: Array<RunsSpan> = []
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RunsPage, {
        route: AppRoute.Runs({ search: { span: 52 } }),
      })
      assert.deepStrictEqual(asked, [52])
      yield* play.expect(periodLink('1 an')).toHaveAttributes({
        href: '/runs?span=52',
        class: 'on',
        'aria-current': 'page',
      })
      yield* play.expect(periodLink('26 semaines')).toHaveAttributes({
        href: '/runs',
        class: false,
        'aria-current': false,
      })
      yield* play.expect(periodLink('Tout')).toHaveAttribute('href', '/runs?span=all')
      yield* play
        .expect(Locator.className('sub').pipe(Locator.inside(Locator.className('heading'))))
        .toHaveText('21 sorties depuis le 1er janvier · 240 km · 26 h · 5 100 m de D+')
      yield* play.expect(Locator.text('52 dernières semaines')).toExist()
      // Against the 4 weeks before: more distance, a faster pace, the same heart rate
      yield* play.expect(Locator.text("▲ 11,5 km  vs les 4 semaines d'avant")).toExist()
      yield* play.expect(Locator.text("▼ 0:15 /km plus rapide vs les 4 semaines d'avant")).toExist()
      yield* play.expect(Locator.text("= les 4 semaines d'avant")).toExist()
      // The runs one by one are in Séances, the longest links to its activity
      yield* play
        .expect(
          HtmlLocator.role('link', {
            name: 'Les 2 sorties de la période, une à une, sont dans Séances →',
          })
        )
        .toHaveAttribute('href', '/activities')
      yield* play
        .expect(HtmlLocator.role('link', { name: '12,3 km' }))
        .toHaveAttribute('href', '/activities/12')
      yield* play.expect(Locator.text('Prédictions Garmin du lun. 9 mars')).toExist()
      yield* play.expect(HtmlLocator.role('link', { name: 'Sortie longue' })).toBeAbsent()
    }).pipe(over(hostOf((span) => Effect.succeed(runsView(span, RUNS)), asked)))
  })

  test.effect('reads the runs again when a period link is followed', () => {
    const asked: Array<RunsSpan> = []
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.expect(Locator.text('26 dernières semaines')).toExist()
      const href = AppRoute.Runs.href({ search: { span: 'all' } })
      yield* play.expect(periodLink('Tout')).toHaveAttribute('href', href)
      const router = yield* Router.Router
      yield* router.navigate(href)
      yield* play.expect(Locator.text('depuis la première sortie')).toExist()
      yield* play.expect(periodLink('Tout')).toHaveAttribute('aria-current', 'page')
      assert.deepStrictEqual(asked, [26, 'all'])
    }).pipe(
      over(
        Layer.mergeAll(
          Router.memory({ routes: AppRoute, url: '/runs' }),
          apiOf({
            Settings: () => Effect.succeed({ theme: 'classic' as const, features: [] }),
            Runs: ({ span }) => {
              asked.push(span)
              return Effect.succeed(runsView(span, RUNS))
            },
          })
        ).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  })

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(RunsPage, { route: AppRoute.Runs() })
      assert.include(result.html, 'Sortie longue')
      assert.include(result.html, 'Kilomètres courus par semaine')
    }).pipe(over(hostOf((span) => Effect.succeed(runsView(span, RUNS)))))
  )
})
