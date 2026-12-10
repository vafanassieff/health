// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { Feature } from '../../features.ts'
import type { SleepSpan, SleepView } from '../../stats.ts'
import { App } from '../app.ts'
import { AppRoute } from '../routes.ts'
import { insightsOf, mealOf, sleepViewOf, TODAY, trackerOf } from '../sleep/testing.ts'
import { apiOf } from '../testing.ts'

import { SleepPage } from './sleep-page.ts'

// The sleep page on a test host: its states, the period it asks, and the analysis with its meal
// card, there only while the sleep part is on

// The page's calls over a tracker of today's meals: the periods asked, in order
const sleep = (
  features: ReadonlyArray<Feature>,
  options: {
    readonly meals?: Parameters<typeof trackerOf>[0]
    readonly over?: Partial<SleepView>
    readonly calls?: Parameters<typeof apiOf>[0]
  } = {}
) => {
  const tracker = trackerOf(options.meals ?? [])
  const asked: Array<SleepSpan> = []
  const calls = {
    Settings: () => Effect.succeed({ theme: 'classic' as const, features }),
    Sleep: ({ days }) =>
      Effect.sync(() => {
        asked.push(days)
        return sleepViewOf(days, { meals: tracker.meals(), ...options.over })
      }),
    ...tracker.calls,
    ...options.calls,
  } satisfies Parameters<typeof apiOf>[0]
  return {
    tracker,
    asked,
    calls,
    layer: apiOf(calls).pipe(Layer.provideMerge(TestHost.layer())),
  }
}

const period = HtmlLocator.role('navigation', { name: 'Période' })
const periodLink = (name: string) => HtmlLocator.role('link', { name }).pipe(Locator.inside(period))
const heading = (name: string | RegExp) => HtmlLocator.role('heading', { name, level: 2 })
// A chart by the start of its label: its title, before the chart's own reading hint
const chart = (name: RegExp) => HtmlLocator.role('img', { name })
const todayMeals = HtmlLocator.role('list', { name: "Repas d'aujourd'hui" })

// The original page's sections, then the analysis's
const CORE = ['Dernière nuit', /^Moyennes/u, /^Phases/u, 'Horaires', 'HRV (ms)', 'Score de sommeil']
const ANALYSIS = [
  'Analyse & conseils',
  'Repas et lumière',
  "Score selon l'heure d'endormissement",
  'Score selon la durée de sommeil',
  'Régularité',
  'Dîner et sommeil',
  'Nuits notées',
]

describe('SleepPage', () => {
  test.effect('shows the loading line until the nights arrive', () => {
    const { layer } = sleep([], { calls: { Sleep: () => Effect.never } })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
      assert.strictEqual(play.root.head().title, 'Sommeil')
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(HtmlLocator.role('heading', { name: 'Sommeil', level: 1 })).toExist()
      // The period switch does not wait for the data
      yield* play.expect(periodLink('30 nuits')).toHaveAttribute('aria-current', 'page')
    }).pipe(over(layer))
  })

  test.effect('says so when the nights do not load', () => {
    const { layer } = sleep([], {
      calls: { Sleep: () => Effect.fail(new Refused({ status: 500, message: 'boom' })) },
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Le sommeil ne se charge pas.')
    }).pipe(over(layer))
  })

  test.effect('points to the Garmin page before any night', () => {
    const { layer } = sleep([], {
      over: {
        last: null,
        nights: [],
        averages: {
          nights: 0,
          sleep_s: null,
          sleep_score: null,
          deep_pct: null,
          rem_pct: null,
          bed_min: null,
          wake_min: null,
          bed_spread_min: null,
          hrv: null,
          resting_hr: null,
        },
      },
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
      yield* play
        .expect(Locator.text('Pas encore de nuit en base', { exact: false }))
        .toHaveText('Pas encore de nuit en base : connecte Garmin sur la page Connexion Garmin.')
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Connexion Garmin' }))
        .toHaveAttribute('href', '/garmin')
      yield* play.expect(HtmlLocator.role('group', { name: 'Phases de la nuit' })).toBeAbsent()
      yield* play
        .expect(Locator.text('Durée moyenne').pipe(Locator.inside(Locator.className('tile'))))
        .toExist()
      yield* play.expect(Locator.text('du temps endormi · 0 nuits mesurées')).toExist()
    }).pipe(over(layer))
  })

  test.effect('is the original page while the sleep part is off', () => {
    const { layer, asked } = sleep([], { meals: [mealOf('12:40', 'lunch')] })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
      assert.deepStrictEqual(asked, [30])
      for (const name of CORE) {
        yield* play.expect(heading(name)).toExist()
      }
      for (const name of ANALYSIS) {
        yield* play.expect(heading(name)).toBeAbsent()
      }
      yield* play.expect(todayMeals).toBeAbsent()
      yield* play.expect(HtmlLocator.role('button', { name: "J'ai dîné" })).toBeAbsent()

      // The last night, and the period against the one before
      yield* play.expect(Locator.text('mardi 10 mars')).toExist()
      yield* play.expect(Locator.className('hero')).toHaveText('7 h 15')
      yield* play.expect(Locator.text('plage habituelle 52–68')).toExist()
      yield* play.expect(heading('Moyennes, 30 nuits')).toExist()
      yield* play.expect(Locator.text('Comparées aux 30 nuits d’avant')).toExist()
      yield* play.expect(Locator.text("▲ 0 h 15 vs la période d'avant")).toExist()
      yield* play.expect(Locator.text("= la période d'avant")).toExist()
      yield* play.expect(Locator.text('coucher à ± 25 min près, régulier')).toExist()

      // A column per night
      yield* play.expect(heading('Phases par nuit (h)')).toExist()
      yield* play.expect(Locator.text("De l'endormissement au réveil · le soir en haut")).toExist()
      yield* play.expect(HtmlLocator.role('group', { name: 'Phases de la nuit' })).toExist()
      for (const name of [
        /^Phases de sommeil/u,
        /^Heures de coucher et de lever/u,
        /^HRV :/u,
        /^Score :/u,
        /^FC au repos :/u,
        /^Body battery au réveil :/u,
      ]) {
        yield* play.expect(chart(name)).toExist()
      }
    }).pipe(over(layer))
  })

  test.effect('marks the period asked and links to the others', () => {
    const { layer, asked } = sleep([])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, {
        route: AppRoute.Sleep({ search: { days: 'all' } }),
      })
      assert.deepStrictEqual(asked, ['all'])
      yield* play.expect(periodLink('Tout')).toHaveAttributes({
        href: '/sleep?days=all',
        class: 'on',
        'aria-current': 'page',
      })
      yield* play.expect(periodLink('30 nuits')).toHaveAttributes({
        href: '/sleep',
        class: false,
        'aria-current': false,
      })
      yield* play.expect(periodLink('90 nuits')).toHaveAttribute('href', '/sleep?days=90')
      yield* play.expect(periodLink('1 an')).toHaveAttribute('href', '/sleep?days=365')
      // The whole history: nothing before it, and past 120 nights a column per week
      yield* play.expect(heading('Moyennes, tout l’historique')).toExist()
      yield* play.expect(Locator.text('Depuis la première nuit mesurée')).toExist()
      yield* play.expect(heading('Phases par semaine (moyenne par nuit) (h)')).toExist()
      yield* play
        .expect(
          Locator.text("De l'endormissement au réveil, moyenne de chaque semaine · le soir en haut")
        )
        .toExist()
    }).pipe(over(layer))
  })

  test.effect('reads the nights again when a period link is followed', () => {
    const { calls, asked } = sleep([])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.expect(heading('Moyennes, 30 nuits')).toExist()
      const href = AppRoute.Sleep.href({ search: { days: 90 } })
      yield* play.expect(periodLink('90 nuits')).toHaveAttribute('href', href)
      const router = yield* Router.Router
      yield* router.navigate(href)
      yield* play.expect(heading('Moyennes, 90 nuits')).toExist()
      yield* play.expect(periodLink('90 nuits')).toHaveAttribute('aria-current', 'page')
      assert.deepStrictEqual(asked, [30, 90])
    }).pipe(
      over(
        Layer.mergeAll(Router.memory({ routes: AppRoute, url: '/sleep' }), apiOf(calls)).pipe(
          Layer.provideMerge(TestHost.layer())
        )
      )
    )
  })

  test.effect('adds the analysis and the meal card while the sleep part is on', () => {
    const { layer } = sleep(['sleep'], { meals: [mealOf('12:40', 'lunch')] })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
      for (const name of [...CORE, ...ANALYSIS]) {
        yield* play.expect(heading(name)).toExist()
      }
      // Between the averages and the stages, in the page's order
      const headings = play.root.all(HtmlLocator.role('heading', { level: 2 }))
      assert.deepStrictEqual(
        Arr.map(headings.slice(1, 10), (node) => Locator.textOf(node)),
        ['Moyennes, 30 nuits', ...ANALYSIS, 'Phases par nuit (h)']
      )

      yield* play
        .expect(
          Locator.text(
            "Sur les 23 nuits mesurées depuis le 11/12/2025 (l'analyse lit 90 jours au moins) · des associations, pas des causes"
          )
        )
        .toExist()
      yield* play.expect(Locator.text('Fenêtre conseillée')).toExist()
      yield* play.expect(Locator.text('Endormi à 23:00 pour un lever à 06:45.')).toExist()
      yield* play.expect(Locator.text('30 min plus tôt')).toExist()
      yield* play.expect(Locator.text('sur 6 nuits')).toExist()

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
      yield* play.expect(Locator.text('Aucun dîner noté', { exact: false })).toExist()
      yield* play.expect(Locator.text('Aucune note de compléments', { exact: false })).toExist()

      // The meal card, with today's meals
      yield* play.expect(Locator.text('Dîner conseillé avant')).toExist()
      yield* play.expect(todayMeals).toHaveText(/12:40Déjeuner/u)
    }).pipe(over(layer))
  })

  test.effect(
    'tables the dinners, the tagged nights and the supplements once there are some',
    () => {
      const few = { kind: 'few', n: 2 } as const
      const score = { kind: 'measured', n: 9, mean: 80, ci95: 2 } as const
      const recovery = { score, hrv: few, resting_hr: few, body_battery: few, readiness: few }
      const side = { nights: 9, score, hrv: few, resting_hr: few }
      const { layer } = sleep(['sleep'], {
        over: {
          days: 90,
          insights: insightsOf({
            plan: {
              kind: 'too-few',
              missing: ['anchor'],
              mornings: 1,
              reason: 'Trop peu de matins.',
            },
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
        },
      })
      return Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
        // No plan yet: its reason, once in the analysis and once in the meal card
        yield* play.expect(Locator.text('Trop peu de matins.')).toHaveCount(2)
        yield* play.expect(Locator.text('Fenêtre conseillée')).toBeAbsent()
        // The period covers what the analysis reads: nothing to add
        yield* play
          .expect(
            Locator.text(
              'Sur les 23 nuits mesurées depuis le 11/12/2025 · des associations, pas des causes'
            )
          )
          .toExist()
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

  test.effect("logs a dinner from the card: today's list reads it back", () => {
    const { layer, tracker, asked } = sleep(['sleep'])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SleepPage, { route: AppRoute.Sleep() })
      yield* play.expect(Locator.text("Aucun repas noté aujourd'hui.")).toExist()
      yield* play.click(HtmlLocator.role('button', { name: "J'ai dîné" }))
      assert.deepStrictEqual(tracker.logged, [{ kind: 'dinner' }])
      // The meals tag made the page's nights stale
      assert.deepStrictEqual(asked, [30, 30])
      yield* play.expect(todayMeals).toHaveText(/20:30Dîner/u)
      yield* play
        .expect(Locator.className('meal-last'))
        .toHaveText(/Noté : Dîner du 10\/03\/2026 à 20:30/u)

      yield* play.click(HtmlLocator.role('button', { name: 'Supprimer : Dîner de 20:30' }))
      assert.deepStrictEqual(tracker.deleted, ['2026-03-10T19:30:00.000Z'])
      yield* play.expect(todayMeals).toBeAbsent()
      yield* play.expect(Locator.className('meal-last')).toBeAbsent()
      yield* play.expect(Locator.text("Aucun repas noté aujourd'hui.")).toExist()
    }).pipe(over(layer))
  })

  test.effect('hydrates what the server rendered, the analysis included', () => {
    const { layer } = sleep(['sleep'], { meals: [mealOf('12:40', 'lunch')] })
    return Effect.gen(function* () {
      const result = yield* ssr(SleepPage, { route: AppRoute.Sleep() })
      assert.include(result.html, 'mardi 10 mars')
      assert.include(result.html, 'Analyse &amp; conseils')
      assert.include(result.html, 'Repas et lumière')
      assert.include(result.adopted, '/SleepPage/MealCard[]')
    }).pipe(over(layer))
  })
})
