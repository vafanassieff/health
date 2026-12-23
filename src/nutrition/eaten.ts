import { Array as Arr, Number as Num, Struct, pipe } from 'effect'

import { addDays } from '../days.ts'
import { MEAL_KINDS } from '../meals/meal.ts'
import type { MealKind } from '../meals/meal.ts'
import type { FoodRow } from '../tables.ts'

// What the user ate, from the food table (their Yazio diary, see yazio/diary.ts), without I/O: a
// day's totals, by meal with its entries, and the days before it. An entry Yazio no longer knows
// counts for nothing.

export type FoodEntry = Omit<FoodRow, 'id'>

interface EatenTotals {
  readonly kcal: number
  readonly carb_g: number
  readonly protein_g: number
  readonly fat_g: number
}

interface EatenMeal extends EatenTotals {
  readonly meal: MealKind
  // In the order logged
  readonly entries: ReadonlyArray<FoodEntry>
}

export interface EatenDay extends EatenTotals {
  readonly day: string
  // False: nothing logged that day, which is not « nothing eaten »
  readonly logged: boolean
}

export interface Eaten extends EatenDay {
  // The meals logged, breakfast to dinner
  readonly meals: ReadonlyArray<EatenMeal>
}

// The days shown, today included
export const EATEN_DAYS = 7

const totalsOf = (entries: ReadonlyArray<FoodEntry>): EatenTotals => {
  const sum = (nutrient: keyof EatenTotals) =>
    Math.round(Num.sumAll(Arr.map(entries, (entry) => entry[nutrient] ?? 0)))
  return {
    kcal: sum('kcal'),
    carb_g: sum('carb_g'),
    protein_g: sum('protein_g'),
    fat_g: sum('fat_g'),
  }
}

// `day` as eaten, from its entries in the order logged (any other day's are left out)
export const eatenOn = (entries: ReadonlyArray<FoodEntry>, day: string): Eaten => {
  const ofDay = Arr.filter(entries, (entry) => entry.day === day)
  return {
    day,
    logged: ofDay.length > 0,
    ...totalsOf(ofDay),
    meals: pipe(
      MEAL_KINDS,
      Arr.map((meal) => {
        const ofMeal = Arr.filter(ofDay, (entry) => entry.meal === meal)
        return { meal, ...totalsOf(ofMeal), entries: ofMeal }
      }),
      Arr.filter(({ entries: ofMeal }) => ofMeal.length > 0)
    ),
  }
}

// The EATEN_DAYS days up to `today`, oldest first
export const eatenDays = (
  entries: ReadonlyArray<FoodEntry>,
  today: string
): ReadonlyArray<EatenDay> =>
  Arr.makeBy(EATEN_DAYS, (index) =>
    Struct.omit(eatenOn(entries, addDays(today, index - (EATEN_DAYS - 1))), ['meals'])
  )
