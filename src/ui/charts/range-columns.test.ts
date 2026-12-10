// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import { hourTicks, lengthOf, RangeColumns } from './range-columns.ts'
import { WatchWidth } from './shared.ts'
import { nth } from './testing.ts'

// Minutes from noon: 23:10 → 07:05, 00:20 → 06:50, then a night without data
const props = {
  rows: [
    { key: '2026-11-01', label: 'Nuit du dim. 1 nov.', from: 670, to: 1145 },
    { key: '2026-11-02', label: 'Nuit du lun. 2 nov.', from: 740, to: 1130 },
    { key: '2026-11-03', label: 'Nuit du mar. 3 nov.', from: null, to: null },
  ],
  color: 'var(--series-1)',
  title: 'Heures de coucher et de lever',
}

const chart = HtmlLocator.role('img', {
  name: 'Heures de coucher et de lever : flèches gauche et droite pour lire les valeurs',
})
const tooltip = Locator.className('tooltip')
const readout = Locator.attr('aria-live', 'polite')
const hits = Locator.className('hit')

describe('hourTicks', () => {
  test.effect('marks every two hours around the nights, with half an hour of margin', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(
        hourTicks([
          { from: 670, to: 1145 },
          { from: 740, to: 1130 },
        ]),
        [600, 720, 840, 960, 1080, 1200]
      )
      // A bedtime right on a line gets the one before
      assert.deepStrictEqual(
        hourTicks([{ from: 600, to: 1080 }]),
        [480, 600, 720, 840, 960, 1080, 1200]
      )
    })
  )
})

describe('lengthOf', () => {
  test.effect(
    'counts from the first to the last minute, or what it is told on a clock change',
    () =>
      Effect.sync(() => {
        assert.strictEqual(lengthOf({ key: 'a', label: 'a', from: 670, to: 1145 }), '7 h 55')
        assert.strictEqual(
          lengthOf({ key: 'a', label: 'a', from: 670, to: 1145, minutes: 535 }),
          '8 h 55'
        )
        assert.strictEqual(lengthOf({ key: 'a', label: 'a', from: 670, to: 1090 }), '7 h 00')
        assert.strictEqual(lengthOf({ key: 'a', label: 'a', from: null, to: 1090 }), '–')
      })
  )
})

describe('RangeColumns', () => {
  test.effect('draws a floating column per known night, the axis and the table', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RangeColumns, props)
      yield* play.expect(chart).toHaveAttribute('viewBox', '0 0 640 220')
      yield* play.expect(Locator.className('mark')).toHaveCount(3)
      yield* play.expect(hits).toHaveCount(3)
      // Two columns and three hit areas
      yield* play.expect(Locator.tag('rect')).toHaveCount(5)
      yield* play.expect(Locator.attr('rx', '4')).toHaveCount(2)
      // The evening on top
      yield* play.expect(chart).toHaveText('22:0000:0002:0004:0006:0008:001 nov.2 nov.3 nov.')
      yield* play.expect(Locator.tag('thead')).toHaveText('NuitCoucherLever')
      yield* play
        .expect(Locator.tag('tbody'))
        .toHaveText(
          'Nuit du dim. 1 nov.23:1007:05Nuit du lun. 2 nov.00:2006:50Nuit du mar. 3 nov.––'
        )
      yield* play.expect(tooltip).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('reads the nights with the arrow keys, from the latest known one', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RangeColumns, props)
      yield* play.focus(chart)
      yield* play.press('ArrowRight')
      yield* play
        .expect(tooltip)
        .toHaveText(
          'Nuit du lun. 2 nov.00:20coucher06:50lever6 h 30de la première à la dernière minute de sommeil'
        )
      yield* play
        .expect(readout)
        .toHaveText('Nuit du lun. 2 nov. : couché 00:20, levé 06:50, 6 h 30')
      yield* play.expect(Locator.className('on')).toHaveCount(1)
      // A night without data has no tooltip, and says so
      yield* play.press('ArrowRight')
      yield* play.expect(tooltip).toBeAbsent()
      yield* play.expect(readout).toHaveText('Nuit du mar. 3 nov. : pas de données')
      yield* play.press('Home')
      yield* play.expect(readout).toHaveText(/^Nuit du dim\. 1 nov\. : couché 23:10/u)
      yield* play.blur(chart)
      yield* play.expect(readout).toHaveText('')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('shows the night under the pointer, and keeps it after a tap', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RangeColumns, props)
      yield* play.fire(nth(hits, 0), 'pointerenter', { pointerType: 'touch' })
      yield* play.expect(tooltip).toHaveText(/^Nuit du dim\. 1 nov\.23:10coucher/u)
      yield* play.fire(nth(hits, 0), 'pointerleave', { pointerType: 'touch' })
      yield* play.expectIgnored()
      yield* play.expect(tooltip).toExist()
      yield* play.fire(nth(hits, 0), 'pointerleave', { pointerType: 'mouse' })
      yield* play.expect(tooltip).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('writes the times as it is told', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RangeColumns, { ...props, clock: { kind: 'minuteOfDay' } })
      yield* play.expect(Locator.tag('tbody')).toHaveText(/^Nuit du dim\. 1 nov\.11:1019:05/u)
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says so when no night is known', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RangeColumns, {
        ...props,
        rows: [{ key: '2026-11-03', label: 'Nuit du mar. 3 nov.', from: null, to: 1100 }],
      })
      yield* play.expect(Locator.className('chart')).toHaveText('Pas encore de données.')
      yield* play.expect(Locator.tag('svg')).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('draws at its measured width', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RangeColumns, props)
      yield* play.mounted(WatchWidth, 300)
      yield* play.expect(chart).toHaveAttribute('viewBox', '0 0 300 220')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('hydrates what the server drew at the fallback width', () =>
    Effect.gen(function* () {
      const result = yield* ssr(RangeColumns, props)
      assert.include(result.html, 'viewBox="0 0 640 220"')
      assert.include(result.adopted, '/RangeColumns')
    }).pipe(over(TestHost.layer()))
  )
})
