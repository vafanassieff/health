// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Schema, Array as Arr } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'

import {
  bandAreas,
  LineChart,
  LineChartEvents,
  linePath,
  pointAt,
  projectionPath,
} from './line-chart.ts'
import { FollowPointer, WatchWidth } from './shared.ts'

const days = [
  { key: '2026-11-01', label: 'dim. 1 nov.', tick: '1 nov.', value: 52 },
  { key: '2026-11-02', label: 'lun. 2 nov.', tick: '2 nov.', value: null },
  { key: '2026-11-03', label: 'mar. 3 nov.', tick: '3 nov.', value: 61 },
  { key: '2026-11-04', label: 'mer. 4 nov.', tick: '4 nov.', value: 58 },
]

const props = {
  points: days,
  color: 'var(--series-1)',
  format: { kind: 'number' },
  title: 'HRV',
} as const

const chart = (title: string) =>
  HtmlLocator.role('img', {
    name: `${title} : flèches gauche et droite pour lire les valeurs`,
  })
const hrv = chart('HRV')
const tooltip = Locator.className('tooltip')
const crosshair = Locator.className('crosshair')
const readout = Locator.attr('aria-live', 'polite')
const hit = Locator.className('hit')
const rows = Locator.tag('tr').pipe(Locator.inside(Locator.tag('tbody')))
const line = Locator.className('line').pipe(Locator.and(Locator.tag('path')))

const x = (index: number) => index * 10
const y = (value: number) => 100 - value

describe('linePath', () => {
  test.effect('breaks the line where a point has no value', () =>
    Effect.sync(() => {
      assert.strictEqual(linePath([1, 2, null, 4], x, y), 'M0.0,99.0 L10.0,98.0 M30.0,96.0 ')
      assert.strictEqual(linePath([null, null], x, y), '')
    })
  )
})

describe('projectionPath', () => {
  test.effect('dashes the projected points on from the measure before them', () =>
    Effect.sync(() => {
      assert.strictEqual(
        projectionPath(
          [
            { value: 1 },
            { value: 2 },
            { value: 3, projected: true },
            { value: 4, projected: true },
          ],
          x,
          y
        ),
        'M10.0,98.0 L20.0,97.0 L30.0,96.0 '
      )
      // Without a measure before, it starts on its own; nothing projected, nothing drawn
      assert.strictEqual(
        projectionPath([{ value: null }, { value: 5, projected: true }], x, y),
        'M10.0,95.0 '
      )
      assert.strictEqual(projectionPath([{ value: 1 }, { value: 2 }], x, y), '')
    })
  )
})

describe('bandAreas', () => {
  test.effect('closes one shape per run of points that have the band', () =>
    Effect.sync(() => {
      const areas = bandAreas(
        [{ lo: 1, hi: 3 }, { lo: 2, hi: 4 }, { lo: null, hi: 4 }, { lo: 1, hi: 2 }, {}],
        x,
        y
      )
      // The lone point after the gap draws nothing
      assert.deepStrictEqual(areas, ['M0.0,97.0 L10.0,96.0 L10.0,98.0 L0.0,99.0 Z'])
    })
  )
})

describe('pointAt', () => {
  const plot = { width: 320, left: 6, plotW: 270 }

  test.effect('snaps to the nearest point of the plot, not of the whole chart', () =>
    Effect.sync(() => {
      assert.strictEqual(pointAt(0, plot, 4), 0)
      assert.strictEqual(pointAt(6 / 320, plot, 4), 0)
      assert.strictEqual(pointAt((6 + 90) / 320, plot, 4), 1)
      assert.strictEqual(pointAt((6 + 140) / 320, plot, 4), 2)
      // Over the right padding, where the axis labels are
      assert.strictEqual(pointAt(1, plot, 4), 3)
    })
  )

  test.effect('answers the only point there is', () =>
    Effect.sync(() => {
      assert.strictEqual(pointAt(0.7, plot, 1), 0)
      assert.strictEqual(pointAt(0.7, { width: 40, left: 6, plotW: -10 }, 3), 0)
    })
  )
})

describe('LineChart', () => {
  test.effect('draws the line, its last value, its axis and its table', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, props)
      yield* play.expect(hrv).toHaveAttribute('viewBox', '0 0 320 110')
      // Broken at the day without a value
      yield* play.expect(line).toHaveAttribute('d', /^M6\.0,\S+ M186\.0,\S+ L276\.0,\S+ $/u)
      yield* play.expect(line).toHaveAttribute('stroke', 'var(--series-1)')
      // The last value's dot only
      yield* play.expect(Locator.tag('circle')).toHaveCount(1)
      yield* play.expect(Locator.tag('circle')).toHaveAttribute('cx', '276')
      yield* play.expect(Locator.className('gridline')).toHaveCount(2)
      // Every other day is named: at this width there is room for three labels
      yield* play.expect(hrv).toHaveText('61522 nov.4 nov.')
      yield* play.expect(rows).toHaveCount(4)
      yield* play.expect(Locator.tag('tbody')).toHaveText(/lun\. 2 nov\.–mar\. 3 nov\.61/u)
      // One measure: neither a legend nor column names
      yield* play.expect(Locator.className('legend')).toBeAbsent()
      yield* play.expect(Locator.tag('thead')).toBeAbsent()
      yield* play.expect(tooltip).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('names the band and the readings it draws', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, {
        ...props,
        points: [
          { key: 'a', label: 'lundi', value: 70.2, lo: 69, hi: 71, reading: 70.6 },
          { key: 'b', label: 'mardi', value: 70.1, lo: 69, hi: 71 },
          { key: 'c', label: 'mercredi', value: 70, reading: 69.4 },
        ],
        format: { kind: 'number', digits: 1 },
        title: 'Moyenne sur 7 jours',
        readingLabel: 'Pesée',
        bandLabel: 'Couloir du plan',
      })
      yield* play
        .expect(Locator.className('legend'))
        .toHaveText('Moyenne sur 7 joursCouloir du planPesée')
      yield* play.expect(Locator.attr('fill-opacity', '0.12')).toHaveCount(1)
      // Two hollow readings and the last value
      yield* play.expect(Locator.tag('circle')).toHaveCount(3)
      yield* play
        .expect(Locator.tag('thead'))
        .toHaveText('QuandMoyenne sur 7 joursPeséeCouloir du plan')
      yield* play
        .expect(Locator.tag('tbody'))
        .toHaveText('lundi70,270,669–71mardi70,1–69–71mercredi7069,4–')
      yield* play.focus(chart('Moyenne sur 7 jours'))
      yield* play.press('Home')
      yield* play
        .expect(tooltip)
        .toHaveText('lundi70,2Moyenne sur 7 jours70,6Pesée69–71Couloir du plan')
      yield* play.expect(readout).toHaveText('lundi : 70,2, Pesée 70,6, Couloir du plan 69–71')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('dashes and names the projection, after the last measure', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, {
        ...props,
        points: [
          { key: 'a', label: 'semaine 1', value: 70 },
          { key: 'b', label: 'semaine 2', value: 69.5, lo: 69.5, hi: 69.5 },
          { key: 'c', label: 'le 12 avr.', value: 69, lo: 68.5, hi: 69.4, projected: true },
        ],
        format: { kind: 'number', digits: 1, unit: 'kg' },
        title: 'Poids',
        projectionLabel: 'Projection',
        bandLabel: 'Fourchette',
      })
      yield* play.expect(Locator.className('legend')).toHaveText('PoidsProjectionFourchette')
      // The measures' line, then the projection's from the last measure, dashed
      yield* play.expect(line).toHaveCount(2)
      yield* play
        .expect(Locator.attr('stroke-dasharray', '5 5'))
        .toHaveAttribute('d', /^M141\.0,\S+ L276\.0,\S+ $/u)
      // The last measure's dot, not the projection's
      yield* play.expect(Locator.tag('circle')).toHaveAttribute('cx', '141')
      yield* play
        .expect(Locator.tag('tbody'))
        .toHaveText(/le 12 avr\. · Projection69 kg68,5 kg–69,4 kg$/u)
      yield* play.focus(chart('Poids'))
      yield* play.press('End')
      yield* play.expect(tooltip).toHaveText('le 12 avr.69 kgProjection68,5 kg–69,4 kgFourchette')
      yield* play
        .expect(readout)
        .toHaveText('le 12 avr. : 69 kg (Projection), Fourchette 68,5 kg–69,4 kg')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('draws separate events as dots', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, {
        ...props,
        dots: true,
        invert: true,
        format: { kind: 'pace' },
        height: 160,
      })
      yield* play.expect(hrv).toHaveAttribute('viewBox', '0 0 320 160')
      yield* play.expect(line).toBeAbsent()
      yield* play.expect(Locator.tag('circle')).toHaveCount(3)
      yield* play.expect(hrv).toHaveText(/^1:010:52/u)
    }).pipe(over(TestHost.layer()))
  )

  test.effect('reads the points with the arrow keys and tells its parent', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, props)
      yield* play.focus(hrv)
      yield* play.press('ArrowLeft')
      yield* play.expect(tooltip).toHaveText('mer. 4 nov.58HRV')
      yield* play.expect(crosshair).toHaveAttribute('x1', '276')
      yield* play.press('ArrowLeft')
      yield* play.press('ArrowLeft')
      yield* play.expect(tooltip).toHaveText('lun. 2 nov.–HRV')
      yield* play.expect(readout).toHaveText('lun. 2 nov. : pas de donnée')
      yield* play.press('Home')
      yield* play.expect(readout).toHaveText('dim. 1 nov. : 52')
      // Already there: nothing new to tell
      yield* play.press('ArrowLeft')
      yield* play.blur(hrv)
      yield* play.expect(tooltip).toBeAbsent()
      yield* play.expect(crosshair).toBeAbsent()
      assert.deepStrictEqual(
        play.root.emitted,
        Arr.map([3, 2, 1, 0, null], (index) => LineChartEvents.Hovered({ index }))
      )
    }).pipe(over(TestHost.layer()))
  )

  test.effect('snaps its crosshair to the point under the pointer', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, props)
      yield* play.expectMount(hit, FollowPointer())
      yield* play.mounted(FollowPointer, (6 + 185) / 320)
      yield* play.expect(tooltip).toHaveText('mar. 3 nov.61HRV')
      yield* play.expect(crosshair).toHaveAttribute('x1', '186')
      yield* play.expect(tooltip).toHaveStyle({ left: /^58\.125/u })
      // Near an edge, the tooltip grows inwards
      yield* play.mounted(FollowPointer, 0)
      yield* play.expect(tooltip).toHaveStyle({ transform: /^translate\(-12%/u })
      yield* play.mounted(FollowPointer, null)
      yield* play.expect(tooltip).toBeAbsent()
      assert.deepStrictEqual(
        play.root.emitted,
        Arr.map([2, 0, null], (index) => LineChartEvents.Hovered({ index }))
      )
    }).pipe(over(TestHost.layer()))
  )

  test.effect('draws at its measured width', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, props)
      yield* play.mounted(WatchWidth, 500)
      yield* play.expect(hrv).toHaveAttribute('viewBox', '0 0 500 110')
      yield* play.expect(Locator.tag('circle')).toHaveAttribute('cx', '456')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says so when no point has a value', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, {
        ...props,
        points: Arr.map(days, (day) => ({ ...day, value: null })),
      })
      yield* play.expect(Locator.className('chart')).toHaveText('Pas encore de données.')
      yield* play.expect(Locator.tag('svg')).toBeAbsent()
      // Measured all the same, for when the data comes
      yield* play.expectMount(WatchWidth())
    }).pipe(over(TestHost.layer()))
  )

  test.effect('hydrates what the server drew at the fallback width', () =>
    Effect.gen(function* () {
      const result = yield* ssr(LineChart, props)
      assert.include(result.html, 'viewBox="0 0 320 110"')
      assert.include(result.html, 'tabindex="0"')
      assert.include(result.adopted, '/LineChart')
    }).pipe(over(TestHost.layer()))
  )
})

// Two charts under one parent that holds the hovered point, as the activity page does
const PairMessage = UiSchema.TaggedEnum({ HoveredChart: { index: Schema.NullOr(Schema.Finite) } })

const Pair = Html.component({
  name: 'Pair',
  model: Schema.Struct({ hover: Schema.NullOr(Schema.Finite) }),
  message: PairMessage,
}).make({
  init: () => ({ hover: null }),
  update: ($, { index }) => $.evolve({ hover: index }),
  view: (h, model) =>
    h.div(
      LineChart(h, {
        key: 'hrv',
        props: { ...props, hover: model.hover },
        onEmit: { Hovered: ({ index }) => PairMessage.HoveredChart({ index }) },
      }),
      LineChart(h, {
        key: 'pace',
        props: {
          ...props,
          points: Arr.map(days, (day, index) => ({ ...day, value: 300 + index })),
          format: { kind: 'pace' },
          title: 'Allure',
          hover: model.hover,
        },
        onEmit: { Hovered: ({ index }) => PairMessage.HoveredChart({ index }) },
      })
    ),
})

describe('LineChart, its hovered point held by the parent', () => {
  test.effect('shares one crosshair between two charts', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Pair, {})
      yield* play.mounted(hit.pipe(Locator.inside(hrv)), FollowPointer, 0)
      yield* play.expect(crosshair).toHaveCount(2)
      yield* play
        .expect(Locator.text('Allure', { exact: true }).pipe(Locator.inside(tooltip)))
        .toExist()
      yield* play.expect(Locator.text('5:00', { exact: true })).toExist()
      // The other chart moves it, by keyboard
      yield* play.focus(chart('Allure'))
      yield* play.press('ArrowRight')
      yield* play.expect(Locator.text('dim. 1 nov.').pipe(Locator.inside(tooltip))).toBeAbsent()
      yield* play.expect(Locator.text('lun. 2 nov.').pipe(Locator.inside(tooltip))).toHaveCount(2)
      yield* play.blur(chart('Allure'))
      yield* play.expect(crosshair).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('shows the point it is given, whatever it last hovered itself', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LineChart, { ...props, hover: 2 })
      yield* play.expect(tooltip).toHaveText('mar. 3 nov.61HRV')
      yield* play.mounted(FollowPointer, 0)
      // The parent did not follow: the chart still shows what it is given
      yield* play.expect(tooltip).toHaveText('mar. 3 nov.61HRV')
      assert.deepStrictEqual(play.root.emitted, [LineChartEvents.Hovered({ index: 0 })])
    }).pipe(over(TestHost.layer()))
  )
})
