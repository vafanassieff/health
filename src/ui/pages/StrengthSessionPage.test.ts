// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { Refused } from '../../api/rpcs.ts'
import { instantOf } from '../../caffeine/intake.ts'
import type { SessionRun } from '../../strength/strength.ts'
import { AppRoute } from '../routes.ts'
import { fresh } from '../strength/run.ts'
import { deviceOf, exerciseOf, SESSION } from '../strength/testing.ts'
import { apiOf } from '../testing.ts'

import { StrengthSessionPage } from './StrengthSessionPage.ts'

// The /renfo/seance page on a test host, over a made-up session

const STORE = 'garmin.renfo.player'

const hostOf = (calls: Parameters<typeof apiOf>[0], device = deviceOf()) =>
  Layer.mergeAll(apiOf(calls), device.layer).pipe(Layer.provideMerge(TestHost.layer()))

const route = AppRoute.StrengthSession({ search: { source: 'program', id: 'A', variant: 'gym' } })
const button = (name: string) => HtmlLocator.role('button', { name })

describe('StrengthSessionPage', () => {
  it.effect('waits for its session, under its title and the way back', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthSessionPage, { route })
      assert.strictEqual(play.root.head().title, 'Séance')
      yield* play.expect(Locator.tag('main')).toHaveAttribute('class', 'seance-page')
      yield* play
        .expect(HtmlLocator.role('link', { name: '← Renfo' }))
        .toHaveAttribute('href', '/renfo')
      yield* play.expect(Locator.className('muted')).toHaveText('Chargement…')
    }).pipe(Effect.provide(hostOf({ StrengthRun: () => Effect.never })))
  )

  it.effect('says so when the session does not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthSessionPage, { route })
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('La séance ne se charge pas.')
      yield* play.expect(button('▶ Commencer')).toBeAbsent()
    }).pipe(
      Effect.provide(
        hostOf({
          StrengthRun: () => Effect.fail(new Refused({ status: 500, message: 'Illisible.' })),
        })
      )
    )
  )

  it.effect('says so when there is no session of that name', () => {
    const asked: Array<unknown> = []
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthSessionPage, {
        route: AppRoute.StrengthSession({ search: { source: 'home', id: 'Z', variant: 'maison' } }),
      })
      yield* play.expect(HtmlLocator.role('heading', { name: 'Séance introuvable' })).toExist()
      yield* play
        .expect(Locator.inside(Locator.className('card'), Locator.className('note')))
        .toHaveText('Pas de séance de ce nom, ou aucune phase du programme ne la prévoit.')
      yield* play.expect(button('▶ Commencer')).toBeAbsent()
      assert.deepStrictEqual(asked, [{ source: 'home', id: 'Z', variant: 'maison' }])
    }).pipe(
      Effect.provide(
        hostOf({
          StrengthRun: (search) =>
            Effect.sync(() => {
              asked.push(search)
              return null
            }),
        })
      )
    )
  })

  it.effect('runs the session its address names', () => {
    const asked: Array<unknown> = []
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthSessionPage, { route })
      yield* play.expect(HtmlLocator.role('heading', { name: 'Séance A', level: 1 })).toExist()
      assert.deepStrictEqual(asked, [{ source: 'program', id: 'A', variant: 'gym' }])
      yield* play.click(button('▶ Commencer'))
      yield* play
        .expect(HtmlLocator.role('heading', { name: 'Montées sur pointes', level: 1 }))
        .toExist()
    }).pipe(
      Effect.provide(
        hostOf({
          StrengthRun: (search) =>
            Effect.sync(() => {
              asked.push(search)
              return SESSION
            }),
        })
      )
    )
  })

  it.effect('reads the session again once it is in the logbook, the summary kept', () => {
    const device = deviceOf({
      store: {
        [STORE]: JSON.stringify({
          ...fresh(SESSION),
          started: instantOf(0),
          index: 2,
          phase: 'work',
        }),
      },
    })
    // The loads the logbook advises after this session
    const next: SessionRun = {
      ...SESSION,
      exercises: {
        squat: exerciseOf({ id: 'squat', name: 'Squat gobelet', advice: { kg: 12 } }),
      },
    }
    let reads = 0
    let saved = 0
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthSessionPage, { route })
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 2 sur 2')
      yield* play.click(button('Série faite'))
      yield* play.click(button('Enregistrer la séance'))
      yield* play
        .expect(HtmlLocator.role('status'))
        .toHaveText('Séance enregistrée dans le carnet.')
      yield* play.expect(Locator.className('player-totals')).toHaveText(/Séries notées1/u)
      assert.strictEqual(saved, 1)
      assert.strictEqual(reads, 2)
      assert.isFalse(device.device.store.has(STORE))
    }).pipe(
      Effect.provide(
        hostOf(
          {
            StrengthRun: () =>
              Effect.sync(() => {
                reads += 1
                return reads === 1 ? SESSION : next
              }),
            StrengthSave: () =>
              Effect.sync(() => {
                saved += 1
              }),
          },
          device
        )
      )
    )
  })

  it.effect('keeps a run on the screen when its session is not read again', () => {
    const device = deviceOf({
      store: {
        [STORE]: JSON.stringify({
          ...fresh(SESSION),
          started: instantOf(0),
          index: 2,
          phase: 'work',
        }),
      },
    })
    let reads = 0
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthSessionPage, { route })
      yield* play.click(button('Série faite'))
      yield* play.click(button('Enregistrer la séance'))
      yield* play
        .expect(HtmlLocator.role('status'))
        .toHaveText('Séance enregistrée dans le carnet.')
      assert.strictEqual(reads, 2)
      yield* play.expect(HtmlLocator.role('alert')).toBeAbsent()
    }).pipe(
      Effect.provide(
        hostOf(
          {
            StrengthRun: () =>
              Effect.suspend(() => {
                reads += 1
                return reads === 1
                  ? Effect.succeed(SESSION)
                  : Effect.fail(new Refused({ status: 500, message: 'Illisible.' }))
              }),
            StrengthSave: () => Effect.void,
          },
          device
        )
      )
    )
  })

  it.effect('hydrates the overview the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(StrengthSessionPage, { route })
      // The server knows nothing of this browser's storage: every visitor gets the overview
      assert.include(result.html, 'Séance A')
      assert.include(result.html, '▶ Commencer')
      assert.include(result.html, '<span class="move3d move3d-wait"></span>')
      assert.include(result.adopted, '/StrengthSessionPage/SessionPlayer[program/A/gym]')
      assert.include(
        result.adopted,
        '/StrengthSessionPage/SessionPlayer[program/A/gym]/Move3D[squat]'
      )
      yield* TestHost.settle
      assert.include(result.container.textContent, '▶ Commencer')
    }).pipe(Effect.provide(hostOf({ StrengthRun: () => Effect.succeed(SESSION) })))
  )
})
