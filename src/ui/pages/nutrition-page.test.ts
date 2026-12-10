// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import { addDays } from '../../days.ts'
import { leverWindows } from '../../nutrition/levers.ts'
import { nutritionView } from '../../nutrition/nutrition.ts'
import type { NutritionView } from '../../nutrition/nutrition.ts'
import { DEFAULT_PLAN } from '../../nutrition/plan.ts'
import type { Supplement } from '../../nutrition/supplements.ts'
import { dailyWeighIns } from '../../nutrition/trend.ts'
import { AppRoute } from '../routes.ts'
import { apiOf } from '../testing.ts'

import { NutritionPage } from './nutrition-page.ts'

// The nutrition page on a test host, over made-up weigh-ins, sessions and supplements

const TODAY = '2026-12-10'

// A weigh-in every other day for four weeks, losing 0.4 kg a week
const WEIGH_INS = dailyWeighIns(
  Array.from({ length: 15 }, (_, index) => {
    const day = addDays(TODAY, -2 * (14 - index))
    return {
      time: `${day}T06:00:00.000Z`,
      day,
      weight_kg: 72 - (0.4 / 7) * 2 * index,
      body_fat_pct: 18,
      muscle_mass_kg: 55,
    }
  })
)

const SUPPLEMENTS: ReadonlyArray<Supplement> = [
  {
    name: 'Magnésium',
    brand: 'Marque A',
    unit_name: 'gélule',
    intakes: [{ moment: 'dinner', units: 2 }],
    serving_units: 2,
    contents: [{ nutrient: 'magnesium', amount: 300, unit: 'mg' }],
    every_days: 1,
    start: '2026-11-01',
  },
  {
    name: 'Vitamine D',
    brand: 'Marque B',
    unit_name: 'goutte',
    intakes: [{ moment: 'breakfast', units: 1 }],
    serving_units: 1,
    contents: [{ nutrient: 'vitamin_d', amount: 175, unit: 'µg' }],
    every_days: 7,
    start: '2026-12-08',
  },
  {
    name: 'Ashwagandha',
    brand: 'Marque C',
    unit_name: 'gélule',
    intakes: [{ moment: 'bedtime', units: 1 }],
    serving_units: 1,
    contents: [{ nutrient: 'ashwagandha', amount: 600, unit: 'mg' }],
    every_days: 1,
    start: '2026-11-01',
  },
]

const viewOf = (change: Partial<Parameters<typeof nutritionView>[0]> = {}): NutritionView =>
  nutritionView({
    plan: DEFAULT_PLAN,
    today: TODAY,
    span: 90,
    weighIns: WEIGH_INS,
    done: [],
    planned: [],
    z4FloorBpm: null,
    supplements: SUPPLEMENTS,
    facts: {
      active_days: 20,
      strength_sessions: 4,
      running_km: 240,
      steps: Array.from({ length: 28 }, () => 6000),
      nights: [],
    },
    windows: leverWindows(TODAY),
    ...change,
  })

// The page at a span, over what the server answers for it
const pageOf = (answer: Effect.Effect<NutritionView, Refused>, days: 90 | 365 = 90) => {
  const spans: Array<number> = []
  return {
    spans,
    play: HtmlPlay.make(NutritionPage, { route: AppRoute.Nutrition({ search: { days } }) }).pipe(
      over(
        apiOf({
          Nutrition: ({ span }) => {
            spans.push(span)
            return answer
          },
        }).pipe(Layer.provideMerge(TestHost.layer()))
      )
    ),
  }
}

// The elements `outer` matches that hold a match of `inner`
const holding = (outer: Locator.Locator, inner: Locator.Locator) =>
  Locator.make('an element holding another', (root) =>
    Arr.filter(Locator.all(root, outer), (node) => Locator.all(node, inner).length > 0)
  )

const section = (name: string) => holding(Locator.tag('section'), Locator.text(name))

describe('NutritionPage', () => {
  test.effect('shows a loading line until the server answers', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.never).play
      assert.strictEqual(play.root.head().title, 'Poids & nutrition')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Poids & nutrition' })).toExist()
      yield* play.expect(Locator.text('Chargement…')).toExist()
    })
  )

  test.effect('says so when the server refuses', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(
        Effect.fail(new Refused({ status: 500, message: 'The server could not answer.' }))
      ).play
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Le poids et la nutrition ne se chargent pas.')
    })
  )

  test.effect('asks for the span of the URL, and links to the other one', () =>
    Effect.gen(function* () {
      const year = pageOf(Effect.succeed(viewOf({ span: 365 })), 365)
      const play = yield* year.play
      assert.deepStrictEqual(year.spans, [365])
      yield* play
        .expect(HtmlLocator.role('link', { name: '90 jours' }))
        .toHaveAttributes({ href: '/nutrition', 'aria-current': false, class: false })
      yield* play
        .expect(HtmlLocator.role('link', { name: '1 an' }))
        .toHaveAttributes({ href: '/nutrition?days=365', 'aria-current': 'page', class: 'on' })
      yield* play
        .expect(
          Locator.attr('aria-label', /^Poids sur 1 an, dernière pesée 70,4 kg le jeu\. 10 déc\./u)
        )
        .toExist()
    })
  )

  test.effect('shows today’s target, the trend against the plan and the phase', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.succeed(viewOf())).play
      yield* play.expect(Locator.text('Cible du jour · Jour de repos')).toExist()
      yield* play.expect(Locator.text('rien au calendrier', { exact: false })).toExist()
      yield* play.expect(Locator.text('Dans la cible')).toHaveAttribute('class', 'status good')
      yield* play.expect(Locator.text('-0,4', { exact: false })).toExist()
      yield* play.expect(Locator.text('Jusqu’au 31/01/2027 · encore 53 jours')).toExist()
      yield* play
        .expect(Locator.text('Ensuite : Maintien du 01/02/2027 au 11/04/2027 (Marathon de Paris)'))
        .toExist()
    })
  )

  test.effect('lists a day of meals for the target, with their total', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.succeed(viewOf())).play
      const ideas = section('Idées pour aujourd’hui')
      yield* play.expect(Locator.inside(ideas, Locator.className('tile'))).toHaveCount(4)
      yield* play.expect(Locator.inside(ideas, Locator.text('Déjeuner au bureau'))).toExist()
      yield* play.expect(Locator.inside(ideas, Locator.text('Collation 17–18 h'))).toExist()
      yield* play
        .expect(
          Locator.inside(
            ideas,
            Locator.text(', pour 1\u202F900 kcal et 130 g de protéines', { exact: false })
          )
        )
        .toExist()
    })
  )

  test.effect('says when no combination of meals fits the target', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.succeed({ ...viewOf(), ideas: { kind: 'none' } })).play
      const ideas = section('Idées pour aujourd’hui')
      yield* play
        .expect(Locator.inside(ideas, Locator.className('note')))
        .toHaveText('Aucune combinaison du catalogue ne tient 1 900 kcal et 130 g de protéines.')
      yield* play.expect(Locator.inside(ideas, Locator.className('tile'))).toBeAbsent()
    })
  )

  test.effect(
    'lists today’s supplements, their rhythm and the nutrients against their limits',
    () =>
      Effect.gen(function* () {
        const play = yield* pageOf(Effect.succeed(viewOf())).play
        const supplements = section('Compléments')
        const row = (name: string) =>
          Locator.inside(
            supplements,
            HtmlLocator.role('row', { name: new RegExp(`^${name}`, 'u') })
          )
        yield* play.expect(Locator.inside(supplements, Locator.tag('dd'))).toHaveCount(2)
        yield* play
          .expect(Locator.inside(supplements, Locator.text('Magnésium (Marque A) · 2 gélules')))
          .toExist()
        // Not a dose day: its rhythm, not a moment
        yield* play
          .expect(
            Locator.inside(
              supplements,
              Locator.text(
                'Vitamine D : pas aujourd’hui (tous les 7 jours) · prochaine le 15/12/2026'
              )
            )
          )
          .toExist()
        yield* play.expect(row('Magnésium')).toHaveText(/300 mg.*Au-dessus.*compléments seuls/u)
        yield* play.expect(row('Vitamine D')).toHaveText(/25 µg.*Sous la limite.*aliments compris/u)
        yield* play.expect(row('Ashwagandha')).toHaveText(/pas de limite/u)
        yield* play
          .expect(
            Locator.inside(
              supplements,
              Locator.text('le risque est surtout un effet laxatif.', { exact: false })
            )
          )
          .toExist()
      })
  )

  test.effect('says when no supplement is recorded', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.succeed(viewOf({ supplements: [] }))).play
      const supplements = section('Compléments')
      yield* play
        .expect(Locator.inside(supplements, Locator.className('note')))
        .toHaveText('Aucun complément enregistré : le coach les ajoute avec set_supplements.')
      yield* play.expect(Locator.inside(supplements, Locator.tag('table'))).toBeAbsent()
    })
  )

  test.effect('estimates the peak weight and ranks the levers', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.succeed(viewOf())).play
      yield* play.expect(Locator.text('Poids de forme · long terme')).toExist()
      yield* play.expect(Locator.text('Cible proche du plan : 68 kg')).toExist()
      const levers = Locator.inside(Locator.className('levers'), Locator.tag('li'))
      yield* play.expect(levers).toHaveCount(10)
      // 6 000 steps a day, under the goal: room, with its number and its window
      yield* play
        .expect(holding(levers, Locator.text('Pas au quotidien')))
        .toHaveText(/À travailler.*6 000 pas\/jour · du 12\/11\/2026 au 09\/12\/2026/u)
    })
  )

  test.effect('holds without a phase of the plan, and without a weigh-in', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(
        Effect.succeed(
          viewOf({ plan: { ...DEFAULT_PLAN, phases: [] }, weighIns: dailyWeighIns([]) })
        )
      ).play
      yield* play.expect(Locator.text('Hors plan', { exact: true })).toHaveCount(2)
      yield* play.expect(Locator.text('Aucune phase du plan ne couvre aujourd’hui.')).toExist()
      yield* play.expect(Locator.text('Aucune pesée.')).toExist()
      yield* play.expect(Locator.text('Aucune pesée du 27/11/2026 au 10/12/2026.')).toExist()
      yield* play
        .expect(
          Locator.attr(
            'aria-label',
            /^Poids sur 90 jours, aucune pesée, tendance : pas assez de pesées, statut : Hors plan$/u
          )
        )
        .toExist()
    })
  )

  test.effect('draws the weight with its corridor, then fat and muscle', () =>
    Effect.gen(function* () {
      const play = yield* pageOf(Effect.succeed(viewOf())).play
      const chart = (name: string) =>
        HtmlLocator.role('img', { name: new RegExp(`^${name} :`, 'u') })
      yield* play.expect(chart('Moyenne sur 7 jours')).toExist()
      yield* play.expect(chart('Masse grasse')).toExist()
      yield* play.expect(chart('Masse musculaire')).toExist()
      // The weight chart names its readings and its band
      yield* play
        .expect(Locator.inside(Locator.className('legend'), Locator.text('Couloir du plan')))
        .toExist()
      yield* play
        .expect(Locator.inside(Locator.className('legend'), Locator.text('Pesée')))
        .toExist()
    })
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(NutritionPage, { route: AppRoute.Nutrition() }).pipe(
        over(
          apiOf({ Nutrition: () => Effect.succeed(viewOf()) }).pipe(
            Layer.provideMerge(TestHost.layer())
          )
        )
      )
      assert.include(result.html, 'Cible du jour · Jour de repos')
      assert.include(result.html, 'Poids de forme · long terme')
    })
  )
})
