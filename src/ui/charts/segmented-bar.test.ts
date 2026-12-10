// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import { SegmentedBar, shareOf } from './segmented-bar.ts'

// A night's stages, in seconds: 1 h 30, 4 h 00, 2 h 00, 0 h 30, and none awake
const props = {
  parts: [
    { key: 'deep', label: 'Profond', value: 5400, color: 'var(--series-1)', ink: '#fff' },
    { key: 'light', label: 'Léger', value: 14_400, color: 'var(--series-2)', ink: '#111' },
    { key: 'rem', label: 'Paradoxal', value: 7200, color: 'var(--series-3)', ink: '#fff' },
    { key: 'awake', label: 'Éveil', value: 1800, color: 'var(--series-4)', ink: '#111' },
    { key: 'nap', label: 'Sieste', value: 0, color: 'var(--series-5)', ink: '#111' },
  ],
  format: { kind: 'hours' },
  title: 'Phases de la nuit',
} as const

const bar = HtmlLocator.role('group', { name: 'Phases de la nuit' })
const part = (name: string) => HtmlLocator.role('img', { name })
const deep = part('Profond : 1 h 30 (19 %)')
const awake = part('Éveil : 0 h 30 (6 %)')
const readout = Locator.className('readout')

describe('shareOf', () => {
  test.effect('gives each part its whole percent of what is positive', () =>
    Effect.sync(() => {
      const { total, share } = shareOf([{ value: 30 }, { value: 10 }, { value: -5 }])
      assert.strictEqual(total, 40)
      assert.strictEqual(share(30), 75)
      assert.strictEqual(share(10), 25)
    })
  )
})

describe('SegmentedBar', () => {
  test.effect('draws a part per positive value, its legend and its table', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SegmentedBar, props)
      yield* play.expect(Locator.className('part')).toHaveCount(4)
      // A share is printed inside its part when it fits
      yield* play.expect(bar).toHaveText('19 %50 %25 %')
      yield* play.expect(deep).toHaveStyle({
        'flex-grow': '5400',
        background: 'var(--series-1)',
        color: '#fff',
      })
      yield* play.expect(deep).toHaveAttribute('tabindex', '0')
      yield* play.expect(Locator.className('legend')).toHaveText('ProfondLégerParadoxalÉveilSieste')
      yield* play.expect(Locator.className('legend')).toHaveAttribute('aria-hidden', 'true')
      yield* play
        .expect(Locator.tag('tbody'))
        .toHaveText(
          'Profond1 h 3019 %Léger4 h 0050 %Paradoxal2 h 0025 %Éveil0 h 306 %Sieste0 h 000 %'
        )
      yield* play.expect(readout).toHaveText('')
      yield* play.expect(readout).toHaveAttribute('aria-live', 'polite')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('reads the focused part, until it loses focus', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SegmentedBar, props)
      yield* play.focus(awake)
      yield* play.expect(readout).toHaveText('Éveil : 0 h 30 (6 %)')
      yield* play
        .expect(Locator.className('on'))
        .toHaveAttribute('aria-label', 'Éveil : 0 h 30 (6 %)')
      yield* play.focus(deep)
      yield* play.expect(readout).toHaveText('Profond : 1 h 30 (19 %)')
      yield* play.blur(deep)
      yield* play.expect(readout).toHaveText('')
      yield* play.expect(Locator.className('on')).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('reads the part under the pointer, and keeps it after a tap', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SegmentedBar, props)
      yield* play.fire(deep, 'pointerenter', { pointerType: 'touch' })
      yield* play.expect(readout).toHaveText('Profond : 1 h 30 (19 %)')
      yield* play.fire(deep, 'pointerleave', { pointerType: 'touch' })
      yield* play.expectIgnored()
      yield* play.expect(readout).toHaveText('Profond : 1 h 30 (19 %)')
      yield* play.fire(deep, 'pointerleave', { pointerType: 'mouse' })
      yield* play.expect(readout).toHaveText('')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says so when the whole is nothing', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SegmentedBar, {
        ...props,
        parts: Arr.map(props.parts, (each) => ({ ...each, value: 0 })),
      })
      yield* play.expect(Locator.tag('p')).toHaveText('Pas de données.')
      yield* play.expect(Locator.tag('p')).toHaveAttribute('class', 'note muted')
      yield* play.expect(Locator.className('segmented')).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('hydrates what the server drew', () =>
    Effect.gen(function* () {
      const result = yield* ssr(SegmentedBar, props)
      assert.include(result.html, 'aria-label="Phases de la nuit"')
      // Nothing is hovered: a no-break space keeps the readout's line
      assert.match(
        result.html,
        /<div class="readout note" aria-live="polite">(?:\u00A0|&nbsp;|&#160;|&#xa0;)<\/div>/iu
      )
      assert.include(result.adopted, '/SegmentedBar')
    }).pipe(over(TestHost.layer()))
  )
})
