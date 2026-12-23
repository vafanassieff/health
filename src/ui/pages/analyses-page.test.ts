// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import type { ANALYSIS_PERIODS } from '../../api/periods.ts'
import { Refused } from '../../api/rpcs.ts'
import type { AnalysesView } from '../../api/views.ts'
import type { Feature } from '../../features.ts'
import { App } from '../app.ts'
import { AppRoute } from '../routes.ts'
import { insightsOf, mealOf, TODAY } from '../sleep/testing.ts'
import { apiOf } from '../testing.ts'

import { AnalysesPage } from './analyses-page.ts'

// The /analyses page on a test host: what the nights say over the period asked, its café section
// only while the caffeine part is on

type Period = (typeof ANALYSIS_PERIODS)[number]

const few = { kind: 'few', n: 2 } as const
const score = { kind: 'measured', n: 9, mean: 80, ci95: 2 } as const
const recovery = { score, hrv: few, resting_hr: few, body_battery: few, readiness: few }

const TOO_FEW: AnalysesView['caffeine'] = { kind: 'too-few', high: 3, low: 6, needed: 10 }

const viewOf = (over: Partial<AnalysesView> = {}): AnalysesView => ({
  sleep: insightsOf({
    load: [
      { label: 'aucune', nights: 4, median_s: 26_000, from: null, to: 1, recovery },
      { label: 'moins de 100', nights: 9, median_s: 26_500, from: 1, to: 100, recovery },
    ],
  }),
  caffeine: TOO_FEW,
  ...over,
})

// The page's calls: the periods asked, in order
const analyses = (
  features: ReadonlyArray<Feature>,
  options: { readonly view?: AnalysesView; readonly calls?: Parameters<typeof apiOf>[0] } = {}
) => {
  const asked: Array<Period> = []
  const calls = {
    Settings: () => Effect.succeed({ theme: 'classic' as const, features }),
    Analyses: ({ days }) =>
      Effect.sync(() => {
        asked.push(days)
        return options.view ?? viewOf()
      }),
    ...options.calls,
  } satisfies Parameters<typeof apiOf>[0]
  return { asked, calls, layer: apiOf(calls).pipe(Layer.provideMerge(TestHost.layer())) }
}

const period = HtmlLocator.role('navigation', { name: 'Période' })
const periodLink = (name: string) => HtmlLocator.role('link', { name }).pipe(Locator.inside(period))
const heading = (name: string | RegExp) => HtmlLocator.role('heading', { name, level: 2 })
const chart = (name: RegExp) => HtmlLocator.role('img', { name })

const SECTIONS = [
  "Score selon l'heure d'endormissement",
  'Score selon la durée de sommeil',
  'Régularité',
  'Charge de la veille et nuit',
  'Dîner et sommeil',
  'Nuits notées',
]

describe('AnalysesPage', () => {
  test.effect('shows the loading line until the analysis arrives', () => {
    const { layer } = analyses(['sleep'], { calls: { Analyses: () => Effect.never } })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AnalysesPage, { route: AppRoute.Analyses() })
      assert.strictEqual(play.root.head().title, 'Analyses')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Analyses', level: 1 })).toExist()
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(Locator.text('Des associations, jamais des causes')).toExist()
      yield* play.expect(periodLink('90 jours')).toHaveAttribute('aria-current', 'page')
    }).pipe(over(layer))
  })

  test.effect('says so when the analysis does not load', () => {
    const { layer } = analyses(['sleep'], {
      calls: { Analyses: () => Effect.fail(new Refused({ status: 500, message: 'boom' })) },
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AnalysesPage, { route: AppRoute.Analyses() })
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Les analyses ne se chargent pas.')
    }).pipe(over(layer))
  })

  test.effect('shows what the nights say, without the café while its part is off', () => {
    const { layer, asked } = analyses(['sleep'])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AnalysesPage, { route: AppRoute.Analyses() })
      assert.deepStrictEqual(asked, [90])
      const headings = play.root.all(HtmlLocator.role('heading', { level: 2 }))
      assert.deepStrictEqual(
        Arr.map(headings, (node) => Locator.textOf(node)),
        SECTIONS
      )
      yield* play
        .expect(
          Locator.text(
            'Sur les 23 nuits mesurées depuis le 11/12/2025 · des associations, jamais des causes'
          )
        )
        .toExist()

      // The measured bedtime bucket is charted, the one with too few nights only tabled
      yield* play
        .expect(
          chart(
            /^Score de sommeil moyen selon l'heure d'endormissement : avant 23:30 82,4 \(9 nuits\) ; trop peu de nuits 23:30–00:30/u
          )
        )
        .toExist()
      const bedtime = HtmlLocator.role('table', {
        name: "Récupération selon l'heure d'endormissement",
      })
      yield* play
        .expect(HtmlLocator.role('row', { name: /^avant 23:30/u }).pipe(Locator.inside(bedtime)))
        .toHaveText(/^avant 23:30982,4 ± 3,1–/u)
      yield* play
        .expect(HtmlLocator.role('row', { name: /^23:30–00:30/u }).pipe(Locator.inside(bedtime)))
        .toHaveText(/^23:30–00:303 trop peu–/u)
      // The plateau's row is flagged
      yield* play.expect(Locator.text('7 h–7 h 30 · plateau')).toExist()
      yield* play.expect(Locator.text('± 42 min')).toExist()
      yield* play.expect(Locator.text('3 nuits, trop peu')).toExist()
      yield* play.expect(Locator.text('+0 h 48')).toExist()
      yield* play
        .expect(HtmlLocator.role('table', { name: 'Nuits par soir de la semaine' }))
        .toExist()

      // The nights by the load of the day before
      const load = HtmlLocator.role('table', {
        name: 'Récupération selon la charge d’entraînement de la veille',
      })
      yield* play
        .expect(HtmlLocator.role('columnheader', { name: 'Charge de la veille' }))
        .toExist()
      yield* play
        .expect(HtmlLocator.role('row', { name: /^moins de 100/u }).pipe(Locator.inside(load)))
        .toHaveText(/^moins de 100980 ± 2––––$/u)

      yield* play.expect(Locator.text('Aucun dîner noté', { exact: false })).toExist()
      yield* play.expect(Locator.text('Aucune note de compléments', { exact: false })).toExist()
      // Tonight's advice stays on the sleep page
      yield* play.expect(Locator.text('Fenêtre conseillée')).toBeAbsent()
      yield* play.expect(heading('Caféine et sommeil')).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('compares the nights by the caffeine left while that part is on', () => {
    const { layer } = analyses(['sleep', 'caffeine'], {
      view: viewOf({
        caffeine: {
          kind: 'compared',
          high: 12,
          low: 15,
          metrics: [
            {
              kind: 'compared',
              key: 'sleep_score',
              high: { n: 12, mean: 71.4 },
              low: { n: 15, mean: 78 },
              diff: -6.6,
            },
            { kind: 'too-few', key: 'hrv', high_n: 4, low_n: 15 },
          ],
        },
      }),
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AnalysesPage, { route: AppRoute.Analyses() })
      // Between the dinners and the tagged nights
      const headings = play.root.all(HtmlLocator.role('heading', { level: 2 }))
      assert.deepStrictEqual(
        Arr.map(headings.slice(4), (node) => Locator.textOf(node)),
        ['Dîner et sommeil', 'Caféine et sommeil', 'Nuits notées']
      )
      yield* play
        .expect(
          HtmlLocator.role('table', {
            name: "Plus de 50 mg à l'endormissement est associé à : Score de sommeil −6,6",
          })
        )
        .toExist()
      yield* play
        .expect(HtmlLocator.role('row', { name: /^Score de sommeil/u }))
        .toHaveText(/71,4 n=1278 n=15−6,6/u)
    }).pipe(over(layer))
  })

  test.effect(
    'tables the dinners, the tagged nights and the supplements once there are some',
    () => {
      const side = { nights: 9, score, hrv: few, resting_hr: few }
      const { layer } = analyses(['sleep'], {
        view: viewOf({
          sleep: insightsOf({
            dinner: {
              gap: [
                {
                  label: 'moins de 2 h',
                  nights: 9,
                  median_s: 26_000,
                  from_s: null,
                  to_s: 7200,
                  recovery,
                },
              ],
              nights: [
                {
                  night: TODAY,
                  dinner: mealOf('20:00', 'dinner', '2026-03-09').time,
                  gap_s: 6000,
                  fast_s: null,
                  sleep_score: 82,
                  hrv: 61,
                  resting_hr: 47,
                },
              ],
            },
            tags: {
              nights: [
                {
                  source: 'journal',
                  time: '2026-03-08T19:00:00.000Z',
                  text: 'deux bières',
                  tags: ['alcohol'],
                  day: '2026-03-08',
                  night: '2026-03-09',
                  started: [],
                  sleep_score: 71,
                  hrv: 48,
                  resting_hr: 52,
                },
                {
                  source: 'supplements',
                  tags: ['supplements'],
                  day: '2026-03-01',
                  night: '2026-03-02',
                  started: ['magnésium'],
                  sleep_score: null,
                  hrv: null,
                  resting_hr: null,
                },
              ],
              supplements: {
                kind: 'compared',
                first_night: '2026-03-02',
                before: side,
                after: side,
              },
            },
          }),
        }),
      })
      return Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AnalysesPage, { route: AppRoute.Analyses() })
        yield* play
          .expect(
            HtmlLocator.role('table', {
              name: 'Récupération selon le temps entre le dîner et le sommeil',
            })
          )
          .toHaveText(/moins de 2 h980 ± 2/u)
        const tagged = HtmlLocator.role('table', { name: 'Nuits notées : journal et compléments' })
        yield* play.expect(tagged).toHaveText(/09\/03\/2026alcool · deux bières714852/u)
        yield* play.expect(tagged).toHaveText(/02\/03\/2026compléments · début : magnésium–––/u)
        yield* play
          .expect(
            HtmlLocator.role('table', {
              name: "Compléments : les nuits depuis le 02/03/2026 contre les 28 jours d'avant",
            })
          )
          .toHaveText(/28 jours avant980 ± 2––depuis le 02\/03\/2026980 ± 2––/u)
      }).pipe(over(layer))
    }
  )

  test.effect('marks the period asked and links to the others', () => {
    const { layer, asked } = analyses(['sleep'])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AnalysesPage, {
        route: AppRoute.Analyses({ search: { days: 'all' } }),
      })
      assert.deepStrictEqual(asked, ['all'])
      yield* play.expect(periodLink('Tout')).toHaveAttributes({
        href: '/analyses?days=all',
        class: 'on',
        'aria-current': 'page',
      })
      yield* play.expect(periodLink('90 jours')).toHaveAttributes({
        href: '/analyses',
        class: false,
        'aria-current': false,
      })
      yield* play.expect(periodLink('1 an')).toHaveAttribute('href', '/analyses?days=365')
    }).pipe(over(layer))
  })

  test.effect('is not found while the sleep part is off', () => {
    const { calls, asked } = analyses([])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.expect(HtmlLocator.role('heading', { name: 'Page introuvable' })).toExist()
      assert.deepStrictEqual(asked, [])
    }).pipe(
      over(
        Layer.mergeAll(Router.memory({ routes: AppRoute, url: '/analyses' }), apiOf(calls)).pipe(
          Layer.provideMerge(TestHost.layer())
        )
      )
    )
  })

  test.effect('hydrates what the server rendered', () => {
    const { layer } = analyses(['sleep'])
    return Effect.gen(function* () {
      const result = yield* ssr(AnalysesPage, { route: AppRoute.Analyses() })
      assert.include(result.html, 'Charge de la veille et nuit')
      assert.include(result.adopted, '/AnalysesPage/StackedColumns[bedtime]')
    }).pipe(over(layer))
  })
})
