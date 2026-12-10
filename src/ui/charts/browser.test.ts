// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { BrowserHost } from 'effect/ui/html'
import { afterEach, beforeEach, vi } from 'vitest'

import { LineChart } from './line-chart.ts'
import { StackedColumns } from './stacked-columns.ts'

// The charts on the browser's host, in a real document: a Play runs no mount, so what measures the
// chart and follows the pointer is only run here

interface Observed {
  readonly report: (
    entries: ReadonlyArray<{ readonly contentRect: { readonly width: number } }>
  ) => void
  readonly target: Element
}

const observed = new Set<Observed>()

// What a browser's ResizeObserver is to the charts: it tells a width, later, when asked to here
class FakeResizeObserver {
  readonly report: Observed['report']
  entry: Observed | undefined = undefined

  constructor(report: Observed['report']) {
    this.report = report
  }

  observe(target: Element) {
    this.entry = { report: this.report, target }
    observed.add(this.entry)
  }

  disconnect() {
    if (this.entry !== undefined) {
      observed.delete(this.entry)
    }
  }
}

const resize = (width: number) => {
  for (const { report } of observed) {
    report([{ contentRect: { width } }])
  }
}

// The host renders on a microtask and its work runs on the page's own timers
const settled = Effect.sleep('20 millis')

const mounted = <R>(app: (container: Element) => Layer.Layer<never, never, R>) =>
  Effect.gen(function* () {
    const container = document.createElement('div')
    document.body.append(container)
    yield* Effect.addFinalizer(() => Effect.sync(() => container.remove()))
    yield* Layer.build(app(container))
    yield* settled
    return container
  })

const one = (container: Element, selector: string) => {
  const element = container.querySelector(selector)
  if (element === null) {
    throw new Error(`Nothing matches ${selector}`)
  }
  return element
}

const points = [
  { key: 'a', label: 'lundi', value: 52 },
  { key: 'b', label: 'mardi', value: 61 },
  { key: 'c', label: 'mercredi', value: 58 },
  { key: 'd', label: 'jeudi', value: 55 },
]

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
  observed.clear()
})

describe('the charts in a document', () => {
  test.live('LineChart draws SVG, measures itself and follows the pointer', () =>
    Effect.gen(function* () {
      const container = yield* mounted((element) =>
        BrowserHost.mount(
          LineChart,
          { points, color: 'var(--series-1)', format: { kind: 'number' }, title: 'HRV' },
          element,
          { head: false }
        )
      )
      const svg = one(container, 'svg')
      assert.strictEqual(svg.namespaceURI, 'http://www.w3.org/2000/svg')
      assert.strictEqual(svg.getAttribute('viewBox'), '0 0 320 110')
      assert.strictEqual(one(container, 'text.tick').namespaceURI, 'http://www.w3.org/2000/svg')

      // The chart's box is measured, never narrower than 200 pixels
      assert.strictEqual([...observed][0]?.target, one(container, '.chart'))
      resize(500.4)
      yield* settled
      assert.strictEqual(svg.getAttribute('viewBox'), '0 0 500 110')
      resize(120)
      yield* settled
      assert.strictEqual(svg.getAttribute('viewBox'), '0 0 200 110')

      // The hit area is on screen from x = 100, 400 pixels wide: the chart's own 200 units, doubled
      const hit = one(container, 'rect.hit')
      vi.spyOn(hit, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 40, 400, 220))
      const pointer = (type: string, clientX: number, pointerType: string) =>
        hit.dispatchEvent(new PointerEvent(type, { clientX, pointerType, bubbles: true }))
      // The plot runs from 6 to 156 of the 200 units: its second point is at 56, 212 on screen
      pointer('pointermove', 212, 'mouse')
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'mardi')
      assert.strictEqual(one(container, '.crosshair').getAttribute('x1'), '56')
      assert.strictEqual(one(container, '[aria-live]').textContent, 'mardi : 61')
      pointer('pointerdown', 499, 'touch')
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'jeudi')
      // A finger lifts: the readout stays; a mouse leaves: it goes
      pointer('pointerleave', 499, 'touch')
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'jeudi')
      pointer('pointerleave', 600, 'mouse')
      yield* settled
      assert.isNull(container.querySelector('.tooltip'))
      assert.isNull(container.querySelector('.crosshair'))
      // The hit area is the same element all along: what listens on it is never lost
      assert.strictEqual(one(container, 'rect.hit'), hit)
      pointer('pointermove', 100, 'mouse')
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'lundi')
    })
  )

  test.live('LineChart takes the arrow keys, and leaves the browser its own', () =>
    Effect.gen(function* () {
      const container = yield* mounted((element) =>
        BrowserHost.mount(
          LineChart,
          { points, color: 'var(--series-1)', format: { kind: 'number' }, title: 'HRV' },
          element,
          { head: false }
        )
      )
      const svg = one(container, 'svg')
      const press = (key: string, altKey = false) => {
        const event = new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true })
        svg.dispatchEvent(event)
        return event.defaultPrevented
      }
      assert.isTrue(press('ArrowLeft'))
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'jeudi')
      assert.isTrue(press('ArrowLeft'))
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'mercredi')
      // Alt+← goes back a page, Tab moves on
      assert.isFalse(press('ArrowLeft', true))
      assert.isFalse(press('Tab'))
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'mercredi')
      svg.dispatchEvent(new FocusEvent('blur'))
      yield* settled
      assert.isNull(container.querySelector('.tooltip'))
    })
  )

  test.live('StackedColumns shows the column the pointer enters', () =>
    Effect.gen(function* () {
      const container = yield* mounted((element) =>
        BrowserHost.mount(
          StackedColumns,
          {
            columns: [
              { key: '2026-10-26', values: [12.5, 4] },
              { key: '2026-11-02', values: [8, 0] },
            ],
            series: [
              { key: 'easy', label: 'Facile', color: 'var(--series-1)' },
              { key: 'hard', label: 'Soutenu', color: 'var(--series-2)' },
            ],
            unit: 'km',
            title: 'Kilomètres',
          },
          element,
          { head: false }
        )
      )
      resize(412)
      yield* settled
      assert.strictEqual(one(container, 'svg').getAttribute('viewBox'), '0 0 412 220')
      const hits = container.querySelectorAll('rect.hit')
      assert.strictEqual(hits.length, 2)
      const pointer = (type: string, pointerType: string) =>
        hits[0]?.dispatchEvent(new PointerEvent(type, { pointerType }))
      pointer('pointerenter', 'mouse')
      yield* settled
      assert.strictEqual(one(container, '.tooltip .when').textContent, 'Semaine du 26 oct.')
      assert.strictEqual(container.querySelectorAll('g.mark.on').length, 1)
      assert.strictEqual(
        one(container, '.legend i').getAttribute('style'),
        'background:var(--series-1)'
      )
      pointer('pointerleave', 'mouse')
      yield* settled
      assert.isNull(container.querySelector('.tooltip'))
    })
  )
})
