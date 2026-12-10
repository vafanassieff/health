import { assert, describe, test } from '@effect/vitest'
import { Array as Arr } from 'effect'

import { columns } from './columns.ts'
import { nightOf } from './testing.ts'

describe('columns', () => {
  test('gives a column per night, an unmeasured night as an empty one', () => {
    const [measured, empty] = columns(
      [
        nightOf('2026-03-09'),
        nightOf('2026-03-10', {
          sleep_start: null,
          sleep_end: null,
          bed_min: null,
          wake_min: null,
          sleep_s: null,
          deep_s: null,
          light_s: null,
          rem_s: null,
          awake_s: null,
        }),
      ],
      false
    )
    assert.deepStrictEqual(measured, {
      key: '2026-03-09',
      label: 'Nuit du lun. 9 mars',
      deep_s: 5400,
      light_s: 14_400,
      rem_s: 6300,
      awake_s: 900,
      bed_min: 670,
      wake_min: 1120,
      // By the timestamps, not the clock
      span_min: 450,
    })
    assert.deepStrictEqual(empty, {
      key: '2026-03-10',
      label: 'Nuit du mar. 10 mars',
      deep_s: 0,
      light_s: 0,
      rem_s: 0,
      awake_s: 0,
      bed_min: null,
      wake_min: null,
      span_min: null,
    })
  })

  test("gives a column per week from its Monday, the average of the week's measured nights", () => {
    const weeks = columns(
      [
        // A Sunday: the week of Monday 23 February
        nightOf('2026-03-01', { deep_s: 3600 }),
        nightOf('2026-03-02', { deep_s: 3600, bed_min: 660, wake_min: 1100 }),
        nightOf('2026-03-04', { deep_s: 7200, bed_min: 700, wake_min: 1140 }),
        // Not measured: out of the week's average
        nightOf('2026-03-05', { sleep_s: null, deep_s: 100, bed_min: 900 }),
      ],
      true
    )
    assert.deepStrictEqual(
      Arr.map(weeks, (week) => [week.key, week.label]),
      [
        ['2026-02-23', 'Semaine du 23 févr. (moyenne de 1 nuit)'],
        ['2026-03-02', 'Semaine du 2 mars (moyenne de 2 nuits)'],
      ]
    )
    assert.strictEqual(weeks[1]?.deep_s, 5400)
    assert.strictEqual(weeks[1]?.bed_min, 680)
    assert.strictEqual(weeks[1]?.wake_min, 1120)
    assert.strictEqual(weeks[1]?.span_min, 450)
  })

  test('leaves a week without a measured night empty', () => {
    const [week] = columns([nightOf('2026-03-03', { sleep_s: null })], true)
    assert.deepStrictEqual(week, {
      key: '2026-03-02',
      label: 'Semaine du 2 mars (moyenne de 0 nuit)',
      deep_s: 0,
      light_s: 0,
      rem_s: 0,
      awake_s: 0,
      bed_min: null,
      wake_min: null,
      span_min: null,
    })
  })
})
