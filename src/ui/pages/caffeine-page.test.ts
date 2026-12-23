// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { CaffeineView } from '../../api/views.ts'
import type { Feature } from '../../features.ts'
import { intakeOf, pageOf, trackerOf } from '../caffeine/testing.ts'
import { apiOf } from '../testing.ts'

import { CaffeinePage } from './caffeine-page.ts'

// The /cafe page on a test host, over a made-up tracker

const espresso = intakeOf('07:12', 'espresso', 63)

const hostOf = (api: ReturnType<typeof apiOf>) => api.pipe(Layer.provideMerge(TestHost.layer()))

// The parts that are on: the caffeine part's alone, unless a test says otherwise
const settings =
  (features: ReadonlyArray<Feature> = ['caffeine']) =>
  () =>
    Effect.succeed({ theme: 'classic' as const, features })

// The page over a tracker of the day's intakes
const cafe = (
  initial: Parameters<typeof trackerOf>[0],
  over: Partial<CaffeineView> = {},
  calls: Parameters<typeof apiOf>[0] = {}
) => {
  const tracker = trackerOf(initial)
  return {
    tracker,
    layer: hostOf(
      apiOf({
        Settings: settings(),
        Caffeine: () => Effect.sync(() => pageOf(tracker.today(), over)),
        ...tracker.calls,
        ...calls,
      })
    ),
  }
}

const list = HtmlLocator.role('list', { name: "Aujourd'hui" })
const quick = (name: RegExp) => HtmlLocator.role('button', { name })

describe('CaffeinePage', () => {
  test.effect('shows the day, its curve, the 30 days and too few nights to compare', () => {
    const { layer } = cafe([espresso])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      assert.strictEqual(play.root.head().title, 'Café')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Café', level: 1 })).toExist()
      yield* play
        .expect(Locator.text('Ce que tu bois', { exact: false }))
        .toHaveText(/ce qu'il en reste au coucher \(23:30\) et tes nuits\./u)
      yield* play.expect(list).toHaveText(/07:12Espresso63 mg/u)
      yield* play.expect(Locator.text('Estimations', { exact: false })).toExist()
      yield* play.expect(HtmlLocator.role('img', { name: /^Caféine estimée/u })).toExist()
      yield* play.expect(HtmlLocator.role('img', { name: /^Caféine par jour \(mg\)/u })).toExist()
      yield* play.expect(HtmlLocator.role('img', { name: /^Dernière prise/u })).toExist()
      yield* play
        .expect(Locator.text('mg en 30 jours', { exact: false }))
        .toHaveText(/dernier café après le seuil \(13:52\) 1 jour sur 2\./u)
      yield* play
        .expect(Locator.text('Pas encore assez de nuits', { exact: false }))
        .toHaveText(/3 \/ 10 avec plus de 50 mg, 6 \/ 10 avec 50 mg ou moins/u)
      yield* play.expect(HtmlLocator.role('table')).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('compares the nights once there are enough', () => {
    const { layer } = cafe([], {
      sleep: {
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
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      yield* play
        .expect(HtmlLocator.role('table'))
        .toHaveAccessibleName(
          "Plus de 50 mg à l'endormissement est associé à : Score de sommeil −6,6"
        )
      yield* play.expect(HtmlLocator.role('columnheader', { name: '> 50 mg (12 nuits)' })).toExist()
      yield* play
        .expect(HtmlLocator.role('row', { name: /^Score de sommeil/u }))
        .toHaveText(/71,4 n=1278 n=15−6,6/u)
      yield* play
        .expect(HtmlLocator.role('row', { name: /^HRV/u }))
        .toHaveText(/pas assez de nuits mesurées \(4 et 15 sur 10\)/u)
      yield* play.expect(Locator.text("Rien de noté aujourd'hui.")).toExist()
    }).pipe(over(layer))
  })

  test.effect('leaves the nights to /analyses while the sleep part is on', () => {
    const { layer } = cafe([espresso], {}, { Settings: settings(['caffeine', 'sleep']) })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      yield* play.expect(HtmlLocator.role('img', { name: /^Dernière prise/u })).toExist()
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Caféine et sommeil' }))
        .toHaveAttribute('href', '/analyses')
      yield* play
        .expect(Locator.text('tes nuits avec et sans caféine', { exact: false }))
        .toHaveText(
          'Caféine et sommeil : tes nuits avec et sans caféine au coucher, dans Analyses.'
        )
      yield* play.expect(Locator.text('Pas encore assez de nuits', { exact: false })).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('logs a drink from its button, then undoes it', () => {
    const { layer, tracker } = cafe([espresso])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      yield* play.click(quick(/^Thé noir/u))
      assert.deepStrictEqual(tracker.logged, [{ kind: 'black_tea' }])
      yield* play.expect(list).toHaveText(/09:20Thé noir47 mg/u)
      yield* play.expect(Locator.text('110 mg')).toExist()

      yield* play.click('Annuler : Thé noir de 09:20')
      assert.deepStrictEqual(tracker.deleted, ['2026-03-10T09:20:00.000Z'])
      yield* play.expect(list).toHaveText(/^07:12Espresso63 mgSupprimer$/u)
      yield* play.expect(Locator.text('Annuler', { exact: false })).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('deletes an intake of the day', () => {
    const { layer, tracker } = cafe([espresso])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      yield* play.click(HtmlLocator.role('button', { name: 'Supprimer : Espresso de 07:12' }))
      assert.deepStrictEqual(tracker.deleted, [espresso.time])
      yield* play.expect(list).toBeAbsent()
      yield* play.expect(Locator.text("Rien de noté aujourd'hui.")).toExist()
    }).pipe(over(layer))
  })

  test.effect('logs any other drink with its mg and its time', () => {
    const { layer, tracker } = cafe([])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      const kind = HtmlLocator.label('Boisson', { exact: false })
      yield* play.expect(kind).toHaveValue('custom')
      yield* play.type(HtmlLocator.label('Caféine en mg (vide : celle du catalogue)'), '120')
      yield* play.type(HtmlLocator.label('Heure (vide : maintenant)'), '08:15')
      yield* play.submit(kind)
      assert.deepStrictEqual(tracker.logged, [{ kind: 'custom', mg: 120, time: '08:15' }])
      yield* play.expect(list).toHaveText(/08:15Autre \(pré-workout, gel…\)120 mg/u)

      // Empty fields are left out: the catalog's mg, now
      yield* play.change(kind, 'green_tea')
      yield* play.type(HtmlLocator.label('Caféine en mg (vide : celle du catalogue)'), '')
      yield* play.type(HtmlLocator.label('Heure (vide : maintenant)'), '')
      yield* play.submit(kind)
      assert.deepStrictEqual(tracker.logged[1], { kind: 'green_tea' })
    }).pipe(over(layer))
  })

  test.effect('says why a drink was refused', () => {
    const { layer } = cafe(
      [],
      {},
      {
        LogCaffeine: () =>
          Effect.fail(
            new Refused({ status: 400, message: 'Le 2026-03-10 à 23:59 est dans le futur.' })
          ),
      }
    )
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      yield* play.click(quick(/^Espresso/u))
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Le 2026-03-10 à 23:59 est dans le futur.')
      yield* play.expect(quick(/^Espresso/u)).toBeDisabled(false)
    }).pipe(over(layer))
  })

  test.effect('says so when the page cannot be read', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(CaffeinePage, {})
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Le suivi de la caféine ne se charge pas.')
    }).pipe(
      over(
        hostOf(
          apiOf({
            Settings: settings(),
            Caffeine: () =>
              Effect.fail(new Refused({ status: 500, message: 'The server could not answer.' })),
          })
        )
      )
    )
  )

  test.effect('hydrates what the server rendered', () => {
    const { layer } = cafe([espresso])
    return Effect.gen(function* () {
      const result = yield* ssr(CaffeinePage, {})
      assert.include(result.html, 'Dernier café conseillé avant 13:52')
      assert.include(result.adopted, '/CaffeinePage/CafeCard[]')
    }).pipe(over(layer))
  })
})
