// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay, ssr, TestMediaQueries } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import { LoadEngine, Move3D, ShowMove } from './move-3d.ts'

// The drawn move on a test host, which runs no mount: the engine's chunk and its drawing are
// answered by the test, three.js never loaded

const host = Layer.merge(TestHost.layer(), TestMediaQueries.layer)
const LESS_MOTION = '(prefers-reduced-motion: reduce)'

const props = { id: 'chair_squat', label: 'Squat sur chaise' }
const canvas = HtmlLocator.role('img', { name: 'Animation : Squat sur chaise' })
const waiting = Locator.className('move3d-wait')

describe('Move3D', () => {
  test.effect('waits for the engine, then draws the move moving', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.expect(waiting).toHaveAttribute('class', 'move3d move3d-wait')
      yield* play.expect(canvas).toBeAbsent()
      yield* play.expectMount(waiting, LoadEngine())

      yield* play.mounted(LoadEngine, true)
      yield* play.expect(waiting).toBeAbsent()
      yield* play.expect(canvas).toHaveAttribute('class', 'move3d')
      yield* play.expectMount(canvas, ShowMove({ id: 'chair_squat', still: false }))
    }).pipe(over(host))
  )

  test.effect('draws a thumbnail still', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, { ...props, still: true })
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove({ id: 'chair_squat', still: true }))
    }).pipe(over(host))
  )

  test.effect('holds still when less motion is asked, and moves again after', () =>
    Effect.gen(function* () {
      const media = yield* TestMediaQueries.TestMediaQueries
      media.set(LESS_MOTION, true)
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove({ id: 'chair_squat', still: true }))

      media.set(LESS_MOTION, false)
      yield* play.expectMount(ShowMove({ id: 'chair_squat', still: false }))
    }).pipe(over(host))
  )

  test.effect('draws another move in the same canvas', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, true)
      play.root.setProps({ id: 'dead_bug', label: 'Dead bug' })
      yield* play.expectMount(
        HtmlLocator.role('img', { name: 'Animation : Dead bug' }),
        ShowMove({ id: 'dead_bug', still: false })
      )
    }).pipe(over(host))
  )

  test.effect('stays on its placeholder when the engine does not come', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, false)
      yield* play.expect(waiting).toExist()
      yield* play.expect(canvas).toBeAbsent()
    }).pipe(over(host))
  )

  test.effect('is its placeholder from the server, which loads no engine', () =>
    Effect.gen(function* () {
      const result = yield* ssr(Move3D, props)
      assert.include(result.html, '<span class="move3d move3d-wait"></span>')
      assert.notInclude(result.html, 'canvas')
      assert.include(result.adopted, '/Move3D')
    }).pipe(over(host))
  )
})
