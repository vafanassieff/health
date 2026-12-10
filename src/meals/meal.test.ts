import { Option, Order, Record as Rec, String as Str, Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import { instantOf } from '../caffeine/intake.ts'

import { decodeMeal, MEAL_KINDS, MEAL_LABELS, mealPath, mealRows } from './meal.ts'

const meal = { time: '2026-11-24T19:30:00.000Z', kind: 'dinner' }

describe('the meal kinds', () => {
  test('label every kind once, in the tuple the schema takes', () => {
    expect(Arr.sort(MEAL_KINDS, Order.String)).toStrictEqual(
      Arr.sort(Rec.keys(MEAL_LABELS), Order.String)
    )
  })
})

describe('a meal file', () => {
  test('decodes, with or without its note', () => {
    expect(decodeMeal(meal)).toStrictEqual(Option.some(meal))
    expect(decodeMeal({ ...meal, note: 'restau' })).toStrictEqual(
      Option.some({ ...meal, note: 'restau' })
    )
  })

  test.for([
    ['an unknown kind', { kind: 'brunch' }],
    ['a time without milliseconds', { time: '2026-11-24T19:30:00Z' }],
    ['a path for a time', { time: '../../etc/passwd' }],
    ['an empty note', { note: '' }],
    ['a note over 200 characters', { note: Str.repeat('x', 201) }],
  ] as const)('refuses %s', ([_, change]) => {
    expect(Option.isNone(decodeMeal({ ...meal, ...change }))).toBe(true)
  })

  test('is named by its time, without colons', () => {
    expect(mealPath(instantOf(Date.parse(meal.time)))).toBe(
      'meals/2026/2026-11-24T19-30-00.000Z.json'
    )
  })
})

describe('the rows from the files', () => {
  // Named by its time; its content that meal at that time unless given
  const file = (time: string, json?: unknown) => ({
    path: `meals/${Str.slice(time, 0, 4)}/${Str.replaceAll(time, ':', '-')}.json`,
    json: Option.some(json ?? { ...meal, time }),
  })

  test('keeps the Paris day, and a null note', () => {
    // 23:30 UTC on the 24th is 00:30 on the 25th in Paris
    const { rows, errors } = mealRows([
      file('2026-11-24T23:30:00.000Z'),
      file('2026-11-24T07:00:00.000Z', {
        time: '2026-11-24T07:00:00.000Z',
        kind: 'breakfast',
        note: 'croissant',
      }),
    ])
    expect(rows).toStrictEqual([
      { time: '2026-11-24T23:30:00.000Z', day: '2026-11-25', kind: 'dinner', note: null },
      { time: '2026-11-24T07:00:00.000Z', day: '2026-11-24', kind: 'breakfast', note: 'croissant' },
    ])
    expect(errors.size).toBe(0)
  })

  test('refuses a file it cannot read, and one not named by its time', () => {
    const copied = { ...file('2026-11-24T12:00:00.000Z'), json: Option.some(meal) }
    const { rows, errors } = mealRows([
      { path: 'meals/2026/broken.json', json: Option.none() },
      copied,
      file('2026-11-24T19:30:00.000Z'),
    ])
    expect(Arr.map(rows, (row) => row.time)).toStrictEqual(['2026-11-24T19:30:00.000Z'])
    expect([...errors]).toStrictEqual([
      ['meals/2026/broken.json', 'not a meal'],
      [copied.path, 'not a meal: its name is not its time (2026-11-24T19:30:00.000Z)'],
    ])
  })
})
