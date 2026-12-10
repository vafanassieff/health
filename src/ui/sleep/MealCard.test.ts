// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { Refused } from '../../api/rpcs.ts'
import type { Plan } from '../../sleep-insights.ts'
import { apiOf } from '../testing.ts'

import { MealCard } from './MealCard.ts'
import { mealOf, PLAN, TODAY, trackerOf } from './testing.ts'

// The meal card on a test host, its writes answered by a tracker. Alone, its meals stay the ones
// given: the page's test follows a write back into the list.

const hostOf = (calls: Parameters<typeof apiOf>[0]) =>
  apiOf(calls).pipe(Layer.provideMerge(TestHost.layer()))

const TOO_FEW: Plan = {
  kind: 'too-few',
  missing: ['plateau'],
  mornings: 2,
  reason: 'Trop peu de nuits pour une fenêtre.',
}

const dinner = HtmlLocator.role('button', { name: "J'ai dîné" })
// The other meal's form sits in a closed <details>: its button is found among the hidden
const add = HtmlLocator.role('button', { name: 'Ajouter', hidden: true })
// A select's label reads its options too
const kind = HtmlLocator.label('Repas', { exact: false })
const undo = HtmlLocator.role('button', { name: 'Annuler' })
const last = Locator.className('meal-last')
const today = HtmlLocator.role('list', { name: "Repas d'aujourd'hui" })

describe('MealCard', () => {
  it.effect("shows tonight's dinner and tomorrow's light, and today's meals", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, {
        plan: PLAN,
        today: TODAY,
        meals: [mealOf('12:40', 'lunch'), { ...mealOf('16:00', 'snack'), note: 'une pomme' }],
      })
      yield* play
        .expect(Locator.className('facts'))
        .toHaveText(
          'Dîner conseillé avant20:30Petit-déj à partir de08:3012 h de jeûneLumière du jour, 10 à 20 min06:45–07:45'
        )
      yield* play.expect(Locator.text('Dîner fini à 20:30, deux heures avant de dormir.')).toExist()
      yield* play.expect(Locator.text('Dehors entre 06:45 et 07:45.')).toExist()
      yield* play.expect(HtmlLocator.role('listitem')).toHaveCount(2)
      yield* play.expect(today).toHaveText(/12:40Déjeuner.*16:00Collation · une pomme/u)
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Supprimer : Déjeuner de 12:40' }))
        .toExist()
      yield* play.expect(last).toBeAbsent()
    }).pipe(Effect.provide(hostOf({})))
  )

  it.effect('says why there is no advice yet, and that nothing is logged', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, { plan: TOO_FEW, today: TODAY, meals: [] })
      yield* play.expect(Locator.text('Trop peu de nuits pour une fenêtre.')).toExist()
      yield* play.expect(Locator.className('facts')).toBeAbsent()
      yield* play.expect(Locator.text("Aucun repas noté aujourd'hui.")).toExist()
      yield* play.expect(today).toBeAbsent()
    }).pipe(Effect.provide(hostOf({})))
  )

  it.effect('logs a dinner in one tap, undoable', () => {
    const tracker = trackerOf([])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, { plan: PLAN, today: TODAY, meals: [] })
      yield* play.click(dinner)
      assert.deepStrictEqual(tracker.logged, [{ kind: 'dinner' }])
      yield* play.expect(last).toHaveText('Noté : Dîner du 10/03/2026 à 20:30Annuler')
      yield* play.expect(dinner).toBeDisabled(false)

      yield* play.click(undo)
      assert.deepStrictEqual(tracker.deleted, ['2026-03-10T19:30:00.000Z'])
      yield* play.expect(last).toBeAbsent()
      assert.deepStrictEqual(tracker.meals(), [])
    }).pipe(Effect.provide(hostOf(tracker.calls)))
  })

  it.effect('logs a meal at another time, of another day', () => {
    const tracker = trackerOf([])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, { plan: PLAN, today: TODAY, meals: [] })
      // The form opens on a dinner, today
      yield* play.expect(kind).toHaveValue('dinner')
      yield* play.expect(HtmlLocator.label('Jour')).toHaveValue(TODAY)
      yield* play.expect(HtmlLocator.label('Jour')).toHaveAttribute('max', TODAY)

      // Today goes unsaid: the server's own day
      yield* play.type(HtmlLocator.label('Heure'), '19:45')
      yield* play.click(add)
      assert.deepStrictEqual(tracker.logged, [{ kind: 'dinner', time: '19:45' }])
      yield* play.expect(last).toHaveText(/Dîner du 10\/03\/2026 à 19:45/u)

      // Yesterday's lunch
      yield* play.change(kind, 'lunch')
      yield* play.type(HtmlLocator.label('Jour'), '2026-03-09')
      yield* play.type(HtmlLocator.label('Heure'), '12:30')
      yield* play.submit(HtmlLocator.label('Heure'))
      assert.deepStrictEqual(tracker.logged[1], { kind: 'lunch', day: '2026-03-09', time: '12:30' })
      yield* play.expect(last).toHaveText(/Déjeuner du 09\/03\/2026 à 12:30/u)
      // The form keeps what was chosen
      yield* play.expect(kind).toHaveValue('lunch')
    }).pipe(Effect.provide(hostOf(tracker.calls)))
  })

  it.effect("deletes one of today's meals, and the last meal's line with it", () => {
    const lunch = mealOf('12:40', 'lunch')
    const tracker = trackerOf([lunch])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, { plan: PLAN, today: TODAY, meals: [lunch] })
      yield* play.click(HtmlLocator.role('button', { name: 'Supprimer : Déjeuner de 12:40' }))
      assert.deepStrictEqual(tracker.deleted, [lunch.time])
      assert.deepStrictEqual(tracker.meals(), [])
      yield* play.expect(HtmlLocator.role('alert')).toBeAbsent()
    }).pipe(Effect.provide(hostOf(tracker.calls)))
  })

  it.effect('shows why a write was refused, and takes the next one', () => {
    const logged: Array<unknown> = []
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, { plan: PLAN, today: TODAY, meals: [] })
      yield* play.type(HtmlLocator.label('Heure'), '23:59')
      yield* play.click(add)
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Le 2026-03-10 à 23:59 est dans le futur.')
      yield* play.expect(last).toBeAbsent()
      yield* play.expect(add).toBeDisabled(false)
      yield* play.click(dinner)
      assert.strictEqual(logged.length, 2)
    }).pipe(
      Effect.provide(
        hostOf({
          LogMeal: (input) => {
            logged.push(input)
            return Effect.fail(
              new Refused({ status: 400, message: 'Le 2026-03-10 à 23:59 est dans le futur.' })
            )
          },
        })
      )
    )
  })

  it.effect('holds its buttons while a write is on its way', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(MealCard, {
        plan: PLAN,
        today: TODAY,
        meals: [mealOf('12:40', 'lunch')],
      })
      yield* play.click(dinner)
      yield* play.expect(dinner).toBeDisabled()
      yield* play.expect(add).toBeDisabled()
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Supprimer : Déjeuner de 12:40' }))
        .toBeDisabled()
    }).pipe(Effect.provide(hostOf({ LogMeal: () => Effect.never })))
  )
})
