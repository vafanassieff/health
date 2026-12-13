// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay, ssr, TestMediaQueries } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import { LoadEngine, Move3D, ShowMove } from './move-3d.ts'

// The studio move on a test host, which runs no mount: the engine's chunk and its figure are
// answered by the test, three.js never loaded

const host = Layer.merge(TestHost.layer(), TestMediaQueries.layer)
const LESS_MOTION = '(prefers-reduced-motion: reduce)'

const props = { id: 'wall_sit', label: 'Chaise au mur' }
const canvas = HtmlLocator.role('img', { name: 'Démonstration 3D : Chaise au mur' })
const waiting = Locator.className('studio-wait')
const controls = HtmlLocator.role('group', { name: 'Lecture 3D' })
const views = HtmlLocator.role('group', { name: 'Angle de vue 3D' })
const view = (name: string) => HtmlLocator.role('button', { name })
const shown = { id: 'wall_sit', still: false, playing: true, slow: false, view: 0 }

describe('Move3D', () => {
  test.effect('waits for the engine, then plays the move, its controls and angles under it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.expect(waiting).toHaveAttribute('class', 'studio-stage studio-wait')
      yield* play.expect(canvas).toBeAbsent()
      yield* play.expectMount(waiting, LoadEngine())

      yield* play.mounted(LoadEngine, true)
      yield* play.expect(waiting).toBeAbsent()
      yield* play.expect(canvas).toHaveAttribute('class', 'studio-canvas')
      yield* play.expectMount(canvas, ShowMove(shown))
      yield* play.expect(Locator.inside(controls, HtmlLocator.role('button'))).toHaveCount(2)
      yield* play
        .expect(Locator.inside(view('Mettre en pause'), Locator.tag('rect')))
        .toHaveCount(2)
      yield* play.expect(view('Ralenti 0,5×')).toHaveAttribute('aria-pressed', 'false')
      yield* play.expect(Locator.inside(views, HtmlLocator.role('button'))).toHaveCount(5)
      yield* play.expect(view('Vue idéale')).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(view('Dessus')).toHaveAttribute('aria-pressed', 'false')
    }).pipe(over(host))
  )

  test.effect('pauses, plays again, and slows down to half speed', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, true)
      yield* play.click(view('Mettre en pause'))
      yield* play.expectMount(canvas, ShowMove({ ...shown, playing: false }))
      yield* play.expect(Locator.inside(view('Lire'), Locator.tag('path'))).toHaveCount(1)

      yield* play.click(view('Lire'))
      yield* play.click(view('Ralenti 0,5×'))
      yield* play.expectMount(canvas, ShowMove({ ...shown, slow: true }))
      yield* play.expect(view('Ralenti 0,5×')).toHaveAttribute('aria-pressed', 'true')
    }).pipe(over(host))
  )

  test.effect('turns the camera to a preset, and off it with a drag', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, true)
      yield* play.click(view('Profil'))
      yield* play.expectMount(canvas, ShowMove({ ...shown, view: 1 }))
      yield* play.expect(view('Profil')).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(view('Vue idéale')).toHaveAttribute('aria-pressed', 'false')

      yield* play.mounted(canvas, ShowMove, 'turned')
      yield* play.expectMount(canvas, ShowMove({ ...shown, view: null }))
      yield* play.expect(view('Profil')).toHaveAttribute('aria-pressed', 'false')

      // The same preset again brings the camera back to it
      yield* play.click(view('Profil'))
      yield* play.expectMount(canvas, ShowMove({ ...shown, view: 1 }))
    }).pipe(over(host))
  )

  test.effect('draws a thumbnail still, with nothing to drive it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, { ...props, still: true })
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove({ ...shown, still: true, playing: false }))
      yield* play.expect(canvas).toHaveAttribute('class', 'studio-canvas still-mode')
      yield* play.expect(controls).toBeAbsent()
      yield* play.expect(views).toBeAbsent()
    }).pipe(over(host))
  )

  test.effect('is the figure alone where there is little room', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, { ...props, compact: true })
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove(shown))
      yield* play.expect(controls).toBeAbsent()
      yield* play.expect(views).toBeAbsent()
    }).pipe(over(host))
  )

  test.effect('waits paused when less motion is asked, until played', () =>
    Effect.gen(function* () {
      const media = yield* TestMediaQueries.TestMediaQueries
      media.set(LESS_MOTION, true)
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove({ ...shown, playing: false }))
      yield* play.click(view('Lire'))
      yield* play.expectMount(ShowMove(shown))

      // Asked again after a tap: the tap holds
      media.set(LESS_MOTION, false)
      yield* play.expect(view('Mettre en pause')).toExist()
    }).pipe(over(host))
  )

  test.effect('draws another move in the same canvas', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, true)
      play.root.setProps({ id: 'dead_bug', label: 'Dead bug' })
      yield* play.expectMount(
        HtmlLocator.role('img', { name: 'Démonstration 3D : Dead bug' }),
        ShowMove({ ...shown, id: 'dead_bug' })
      )
    }).pipe(over(host))
  )

  test.effect('stays on its empty stage when the engine does not come', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Move3D, props)
      yield* play.mounted(LoadEngine, false)
      yield* play.expect(waiting).toExist()
      yield* play.expect(canvas).toBeAbsent()
    }).pipe(over(host))
  )

  test.effect('is its empty stage from the server, which loads no engine', () =>
    Effect.gen(function* () {
      const result = yield* ssr(Move3D, props)
      assert.include(result.html, '<div class="studio-stage studio-wait"></div>')
      assert.notInclude(result.html, 'canvas')
      assert.include(result.adopted, '/Move3D')
    }).pipe(over(host))
  )
})
