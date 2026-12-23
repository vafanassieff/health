import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  dailyTotalsOf,
  daysToFetch,
  decodeConsumedItems,
  decodeDailyNutrients,
  decodeProduct,
  decodeRecipe,
  expiresSoon,
  foodPath,
  foodRows,
  itemsOf,
  tokensOf,
} from './diary.ts'

const NOW = Date.parse('2026-12-17T10:00:00Z')

describe('the tokens', () => {
  test('date their expiry from now, and are none without them', () => {
    expect(
      tokensOf(
        { access_token: 'a', refresh_token: 'r', expires_in: 3600, token_type: 'bearer' },
        NOW
      )
    ).toStrictEqual({
      access_token: 'a',
      refresh_token: 'r',
      expires_at: '2026-12-17T11:00:00.000Z',
    })
    expect(tokensOf({ error: 'invalid_grant' }, NOW)).toBeNull()
  })

  test('are refreshed 15 minutes before they expire', () => {
    const expiringAt = (expires_at: string) =>
      expiresSoon({ access_token: 'a', refresh_token: 'r', expires_at }, NOW)
    expect(expiringAt('2026-12-17T10:10:00Z')).toBe(true)
    expect(expiringAt('2026-12-17T11:00:00Z')).toBe(false)
    expect(expiringAt('soon')).toBe(true)
  })
})

describe('daysToFetch', () => {
  const totals = (kcal: number) => ({ kcal, carb_g: 10, protein_g: 5, fat_g: 2 })
  const remote = (days: ReadonlyArray<{ readonly date: string; readonly energy: number }>) =>
    dailyTotalsOf(Option.getOrThrow(decodeDailyNutrients(days)))

  test('takes the days logged without a file, changed or emptied, and leaves the rest', () => {
    const logged = { carb: 10, protein: 5, fat: 2, energy_goal: 2000 }
    expect(
      daysToFetch(
        ['2026-12-17', '2026-12-16', '2026-12-15', '2026-12-14', '2026-12-13'],
        remote([
          // Changed, to Yazio's full precision; the same; without a file
          { date: '2026-12-17', energy: 400, ...logged },
          { date: '2026-12-16', energy: 1200.04, ...logged },
          { date: '2026-12-14', energy: 900, ...logged },
          // Yazio's zeros, and no file: nothing to fetch
          { date: '2026-12-13', energy: 0 },
        ]),
        new Map([
          ['2026-12-17', totals(300)],
          ['2026-12-16', totals(1200)],
          // Yazio no longer gives it
          ['2026-12-15', totals(900)],
        ])
      )
    ).toStrictEqual(['2026-12-17', '2026-12-15', '2026-12-14'])
  })

  test('is not asked of an answer that is no list of days', () => {
    expect(Option.isNone(decodeDailyNutrients({ message: 'nope' }))).toBe(true)
  })
})

const consumed = Option.getOrThrow(
  decodeConsumedItems({
    products: [
      {
        id: 'e1',
        date: '2026-12-17 08:05:00',
        daytime: 'breakfast',
        type: 'product',
        product_id: 'p-oats',
        amount: 80,
        serving: 'gram',
        serving_quantity: 80,
      },
      {
        id: 'e4',
        date: '2026-12-17 08:06:00',
        daytime: 'breakfast',
        product_id: 'p-gone',
        amount: 30,
      },
    ],
    recipe_portions: [
      {
        id: 'e2',
        date: '2026-12-17 12:40:00',
        daytime: 'lunch',
        recipe_id: 'r-curry',
        portion_count: 1.5,
      },
    ],
    simple_products: [
      {
        id: 'e3',
        date: '2026-12-17 16:00:00',
        daytime: 'brunch',
        name: 'Barre',
        nutrients: { 'energy.energy': 200, 'nutrient.carb': 25, 'nutrient.protein': 10 },
      },
    ],
  })
)
const oats = Option.getOrThrow(
  decodeProduct({
    name: 'Flocons d’avoine',
    base_unit: 'g',
    nutrients: {
      'energy.energy': 3.7,
      'nutrient.carb': 0.6,
      'nutrient.protein': 0.13,
      'nutrient.fat': 0.07,
      'mineral.iron': 0.00004,
    },
  })
)
const curry = Option.getOrThrow(
  decodeRecipe({
    name: 'Curry de poulet',
    portion_count: 4,
    nutrients: {
      'energy.energy': 400,
      'nutrient.carb': 40,
      'nutrient.protein': 30,
      'nutrient.fat': 12,
    },
  })
)
const items = itemsOf(
  consumed,
  new Map([
    ['p-oats', oats],
    ['p-gone', null],
  ]),
  new Map([['r-curry', curry]])
)

describe('itemsOf', () => {
  test('names each entry and gives what its amount holds, in the order logged', () => {
    expect(items).toStrictEqual([
      {
        id: 'e1',
        time: '2026-12-17 08:05:00',
        meal: 'breakfast',
        name: 'Flocons d’avoine',
        amount: 80,
        unit: 'g',
        nutrients: { kcal: 296, carb_g: 48, protein_g: 10.4, fat_g: 5.6 },
      },
      // Yazio no longer knows it: named so, without nutrients
      {
        id: 'e4',
        time: '2026-12-17 08:06:00',
        meal: 'breakfast',
        name: 'Aliment inconnu de Yazio',
        amount: 30,
        unit: 'g',
        nutrients: null,
      },
      {
        id: 'e2',
        time: '2026-12-17 12:40:00',
        meal: 'lunch',
        name: 'Curry de poulet',
        amount: 1.5,
        unit: 'portion',
        nutrients: { kcal: 600, carb_g: 60, protein_g: 45, fat_g: 18 },
      },
      // A meal the log does not have is a snack; a nutrient Yazio does not give is 0
      {
        id: 'e3',
        time: '2026-12-17 16:00:00',
        meal: 'snack',
        name: 'Barre',
        amount: null,
        unit: null,
        nutrients: { kcal: 200, carb_g: 25, protein_g: 10, fat_g: 0 },
      },
    ])
  })
})

describe('foodRows', () => {
  test('turns the day files into rows, an entry once, and refuses one not named by its day', () => {
    const day = {
      day: '2026-12-17',
      totals: { kcal: 1096, carb_g: 133, protein_g: 65.4, fat_g: 23.6 },
      items: [...items, items[0]],
      fetched_at: '2026-12-17T10:00:00.000Z',
    }
    const { rows, errors } = foodRows([
      { path: foodPath('2026-12-17'), json: Option.some(day) },
      { path: 'yazio/2026/2026-12-16.json', json: Option.some(day) },
      { path: 'yazio/2026/2026-12-15.json', json: Option.some({ day: '2026-12-15' }) },
    ])
    expect(foodPath('2026-12-17')).toBe('yazio/2026/2026-12-17.json')
    expect(rows).toHaveLength(4)
    expect(rows[0]).toStrictEqual({
      day: '2026-12-17',
      id: 'e1',
      time: '2026-12-17 08:05:00',
      meal: 'breakfast',
      name: 'Flocons d’avoine',
      amount: 80,
      unit: 'g',
      kcal: 296,
      carb_g: 48,
      protein_g: 10.4,
      fat_g: 5.6,
    })
    expect(rows[1]).toMatchObject({ id: 'e4', kcal: null, protein_g: null })
    expect([...errors]).toStrictEqual([
      ['yazio/2026/2026-12-16.json', 'not a Yazio day: its name is not its day (2026-12-17)'],
      ['yazio/2026/2026-12-15.json', 'not a Yazio day'],
    ])
  })
})
