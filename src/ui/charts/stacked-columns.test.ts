// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import { WatchWidth } from './shared.ts'
import { segmentsOf, StackedColumns } from './stacked-columns.ts'
import { nth } from './testing.ts'

const props = {
  columns: [
    { key: '2026-10-19', values: [10, 0] },
    { key: '2026-10-26', values: [12.5, 4] },
    { key: '2026-11-02', values: [0, 0] },
  ],
  series: [
    { key: 'easy', label: 'Facile', color: 'var(--series-1)' },
    { key: 'hard', label: 'Soutenu', color: 'var(--series-2)' },
  ],
  unit: 'km',
  title: 'Kilomètres courus par semaine',
}

const chart = HtmlLocator.role('img', {
  name: 'Kilomètres courus par semaine : flèches gauche et droite pour lire les valeurs',
})
const tooltip = Locator.className('tooltip')
const readout = Locator.attr('aria-live', 'polite')
const rows = Locator.tag('tr').pipe(Locator.inside(Locator.tag('tbody')))

describe('segmentsOf', () => {
  test.effect('stacks each value on the sum of those below, skipping the empty ones', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(segmentsOf([3, 0, 2]), [
        { series: 0, from: 0, to: 3 },
        { series: 2, from: 3, to: 5 },
      ])
      assert.deepStrictEqual(segmentsOf([0, -1]), [])
    })
  )
})

describe('StackedColumns', () => {
  test.effect('draws a column per row, its legend and its table', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StackedColumns, props)
      yield* play.expect(chart).toHaveAttribute('viewBox', '0 0 640 220')
      yield* play.expect(Locator.className('mark')).toHaveCount(3)
      yield* play.expect(Locator.className('hit')).toHaveCount(3)
      // One segment for the first week, two for the second (its top one rounded), none for the third
      yield* play.expect(Locator.tag('path')).toHaveCount(2)
      yield* play.expect(Locator.tag('rect')).toHaveCount(3 + 1)
      yield* play.expect(Locator.className('legend')).toHaveText('FacileSoutenu')
      yield* play.expect(rows).toHaveCount(3)
      yield* play.expect(Locator.tag('thead')).toHaveText('Facile (km)Soutenu (km)')
      yield* play
        .expect(Locator.text('Semaine du 26 oct.').pipe(Locator.inside(Locator.tag('tbody'))))
        .toExist()
      yield* play.expect(tooltip).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('reads the columns with the arrow keys, from the latest one', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StackedColumns, props)
      yield* play.focus(chart)
      yield* play.press('ArrowLeft')
      yield* play.expect(tooltip).toHaveText(/Semaine du 2 nov\./u)
      yield* play.press('ArrowLeft')
      yield* play.expect(tooltip).toHaveText('Semaine du 26 oct.12,5 kmFacile4 kmSoutenu')
      yield* play.expect(readout).toHaveText('Semaine du 26 oct. : Facile 12,5 km, Soutenu 4 km')
      yield* play.expect(Locator.className('on')).toHaveCount(1)
      yield* play.press('Home')
      yield* play.expect(tooltip).toHaveText(/Semaine du 19 oct\./u)
      yield* play.press('ArrowLeft')
      yield* play.expect(tooltip).toHaveText(/Semaine du 19 oct\./u)
      yield* play.press('End')
      yield* play.expect(tooltip).toHaveText(/Semaine du 2 nov\./u)
      // With a modifier, the key is the browser's
      yield* play.keydown(chart, 'ArrowLeft', { alt: true })
      yield* play.expectIgnored()
      yield* play.expect(tooltip).toHaveText(/Semaine du 2 nov\./u)
      yield* play.blur(chart)
      yield* play.expect(tooltip).toBeAbsent()
      yield* play.expect(readout).toHaveText('')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('shows the column under the pointer, and keeps it after a tap', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StackedColumns, props)
      const second = nth(Locator.className('hit'), 1)
      yield* play.fire(second, 'pointerenter', { pointerType: 'mouse' })
      yield* play.expect(tooltip).toHaveText(/Semaine du 26 oct\./u)
      yield* play.fire(second, 'pointerleave', { pointerType: 'touch' })
      yield* play.expectIgnored()
      yield* play.expect(tooltip).toExist()
      yield* play.fire(second, 'pointerleave', { pointerType: 'mouse' })
      yield* play.expect(tooltip).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('names its columns as it is told, and needs no legend for one series', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StackedColumns, {
        columns: [
          { key: '22:00', label: 'Endormi entre 22:00 et 22:30', tick: '22:00', values: [81.4] },
          { key: '22:30', label: 'Endormi entre 22:30 et 23:00', tick: '22:30', values: [76] },
        ],
        series: [{ key: 'score', label: 'Score', color: 'var(--series-1)' }],
        unit: '/ 100',
        title: 'Récupération',
        digits: 0,
        height: 180,
      })
      yield* play.expect(Locator.className('legend')).toBeAbsent()
      yield* play.expect(Locator.tag('svg')).toHaveAttribute('viewBox', '0 0 640 180')
      yield* play.expect(Locator.tag('svg')).toHaveText('05010022:0022:30')
      yield* play.fire(nth(Locator.className('hit'), 0), 'pointerenter', { pointerType: 'mouse' })
      yield* play.expect(tooltip).toHaveText('Endormi entre 22:00 et 22:3081 / 100Score')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('draws its axis alone when there is no column', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StackedColumns, { ...props, columns: [] })
      yield* play.expect(Locator.className('mark')).toBeAbsent()
      yield* play.expect(chart).toHaveText('00,51')
      yield* play.keydown(chart, 'ArrowLeft')
      yield* play.expectIgnored()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('draws at its measured width', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StackedColumns, props)
      yield* play.mounted(WatchWidth, 412)
      yield* play.expect(chart).toHaveAttribute('viewBox', '0 0 412 220')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('hydrates what the server drew at the fallback width', () =>
    Effect.gen(function* () {
      const result = yield* ssr(StackedColumns, props)
      assert.include(result.html, 'viewBox="0 0 640 220"')
      assert.include(result.adopted, '/StackedColumns')
    }).pipe(over(TestHost.layer()))
  )
})
