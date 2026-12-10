// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import { projectRoute, RouteMap } from './route-map.ts'
import { WatchWidth } from './shared.ts'

// Made up: north along a meridian, then east along the equator's side of a square
const square: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.01, 0],
  [0.01, 0.01],
]

const props = { points: square, title: 'Tracé de la sortie' }
const map = HtmlLocator.role('img', { name: 'Tracé de la sortie' })

describe('projectRoute', () => {
  test.effect('fits the track in the box, north up, at its own proportions', () =>
    Effect.sync(() => {
      const { height, path, start, end } = projectRoute(square, 480)
      // As wide as tall, capped at 360 pixels
      assert.strictEqual(height, 360)
      assert.strictEqual(path, 'M74.0,346.0 L74.0,14.0 L406.0,14.0')
      assert.deepStrictEqual(
        Arr.map(start, (at) => Math.round(at)),
        [74, 346]
      )
      assert.deepStrictEqual(
        Arr.map(end, (at) => Math.round(at)),
        [406, 14]
      )
    })
  )

  test.effect('keeps a flat track at least 180 pixels tall, centered', () =>
    Effect.sync(() => {
      const { height, path } = projectRoute(
        [
          [45, 3],
          [45, 3.02],
        ],
        480
      )
      assert.strictEqual(height, 180)
      assert.strictEqual(path, 'M14.0,90.0 L466.0,90.0')
    })
  )

  test.effect('shortens the longitudes away from the equator', () =>
    Effect.sync(() => {
      // At 60° north a degree of longitude is half a degree of latitude: twice as tall as wide
      const { path } = projectRoute(
        [
          [60, 0],
          [60.01, 0],
          [60.01, 0.01],
        ],
        480
      )
      assert.strictEqual(path, 'M157.0,346.0 L157.0,14.0 L323.0,14.0')
    })
  )
})

describe('RouteMap', () => {
  test.effect('draws the line, a hollow start, a filled finish and their legend', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RouteMap, props)
      yield* play.expect(map).toHaveAttribute('viewBox', '0 0 480 360')
      yield* play.expect(Locator.className('line')).toHaveAttributes({
        d: 'M74.0,346.0 L74.0,14.0 L406.0,14.0',
        stroke: 'var(--series-1)',
      })
      yield* play.expect(Locator.tag('circle')).toHaveCount(2)
      yield* play.expect(Locator.attr('fill', 'var(--surface)')).toHaveAttributes({
        cx: '74',
        cy: '346',
        'stroke-width': '2.5',
      })
      yield* play.expect(Locator.attr('fill', 'var(--ink)')).toHaveAttribute('cx', '406')
      yield* play.expect(Locator.className('route')).toHaveAttribute('class', 'chart route')
      yield* play.expect(Locator.className('legend')).toHaveText('départ arrivée')
      yield* play.expect(Locator.className('hollow')).toHaveAttribute('class', 'dot hollow')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('draws at its measured width', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RouteMap, props)
      yield* play.mounted(WatchWidth, 300)
      yield* play.expect(map).toHaveAttribute('viewBox', '0 0 300 300')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says so when there is no track', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RouteMap, { ...props, points: square.slice(0, 1) })
      yield* play.expect(Locator.tag('p')).toHaveText('Pas de tracé GPS.')
      yield* play.expect(Locator.tag('p')).toHaveAttribute('class', 'note muted')
      yield* play.expect(Locator.tag('svg')).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('hydrates what the server drew at the fallback width', () =>
    Effect.gen(function* () {
      const result = yield* ssr(RouteMap, props)
      assert.include(result.html, 'viewBox="0 0 480 360"')
      assert.include(result.adopted, '/RouteMap')
    }).pipe(over(TestHost.layer()))
  )
})
