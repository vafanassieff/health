import {
  Array as Arr,
  DateTime,
  Number as Num,
  Option,
  Order,
  Result,
  Schema,
  String as Str,
  pipe,
} from 'effect'

import { MEAL_KINDS } from '../meals/meal.ts'
import type { MealKind } from '../meals/meal.ts'
import type { FoodRow } from '../tables.ts'

// The Yazio diary, without I/O: the tokens, Yazio's answers decoded, the days a sync fetches, a
// day's entries with their nutrients, one file per day in data/yazio/YYYY/ (the source of truth of
// the food table, as every file of data/).
//
// A product's nutrients are per g or ml, a recipe's per portion, a quick entry's its own: each
// entry is stored with what its amount holds. A day's file keeps Yazio's own totals of the day,
// which tell the next sync whether the day changed.

// Its file, relative to data/
export const foodPath = (day: string) => `yazio/${Str.slice(day, 0, 4)}/${day}.json`

// The tokens

export const YazioTokensJson = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  // ISO 8601
  expires_at: Schema.String,
})
export type YazioTokens = typeof YazioTokensJson.Type

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  // Seconds
  expires_in: Schema.Finite,
})
const decodeTokenAnswer = Schema.decodeUnknownOption(TokenAnswer)

// The token endpoint's answer as the tokens, their expiry from now; null without them
export const tokensOf = (answer: unknown, nowMs: number): YazioTokens | null =>
  Option.match(decodeTokenAnswer(answer), {
    onNone: () => null,
    onSome: (token) => ({
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_at: DateTime.formatIso(DateTime.makeUnsafe(nowMs + token.expires_in * 1000)),
    }),
  })

// Refreshed 15 minutes before it expires (an unreadable expiry: now)
export const expiresSoon = (tokens: YazioTokens, nowMs: number) => {
  const expiry = Date.parse(tokens.expires_at)
  return Number.isNaN(expiry) || expiry - nowMs < 15 * 60 * 1000
}

// The nutrients

const TotalsJson = Schema.Struct({
  kcal: Schema.Finite,
  carb_g: Schema.Finite,
  protein_g: Schema.Finite,
  fat_g: Schema.Finite,
})
export type Totals = typeof TotalsJson.Type

export const NO_TOTALS: Totals = { kcal: 0, carb_g: 0, protein_g: 0, fat_g: 0 }

const AmountJson = Schema.optional(Schema.NullOr(Schema.Finite))
type Amount = typeof AmountJson.Type

// Yazio's nutrients of a product, a recipe or a quick entry (it names many more)
const NutrientsJson = Schema.Struct({
  'energy.energy': AmountJson,
  'nutrient.carb': AmountJson,
  'nutrient.protein': AmountJson,
  'nutrient.fat': AmountJson,
})
type Nutrients = typeof NutrientsJson.Type

// An amount `times` over, to 0.1; one Yazio does not give counts for 0
const scaled = (amount: Amount, times = 1) => Num.round((amount ?? 0) * times, 1)

// The nutrients `times` over; none without the energy
const totalsOf = (nutrients: Nutrients, times: number): Totals | null => {
  const kcal = nutrients['energy.energy'] ?? null
  return kcal === null
    ? null
    : {
        kcal: scaled(kcal, times),
        carb_g: scaled(nutrients['nutrient.carb'], times),
        protein_g: scaled(nutrients['nutrient.protein'], times),
        fat_g: scaled(nutrients['nutrient.fat'], times),
      }
}

// The days to fetch

// /user/consumed-items/nutrients-daily: a total per day (a day without entries may be missing)
const DailyNutrientsJson = Schema.Array(
  Schema.Struct({
    date: Schema.String,
    energy: AmountJson,
    carb: AmountJson,
    protein: AmountJson,
    fat: AmountJson,
  })
)
export const decodeDailyNutrients = Schema.decodeUnknownOption(DailyNutrientsJson)

// Yazio's totals by day
export const dailyTotalsOf = (days: typeof DailyNutrientsJson.Type): ReadonlyMap<string, Totals> =>
  new Map(
    Arr.map(days, (day) => [
      Str.slice(day.date, 0, 10),
      {
        kcal: scaled(day.energy),
        carb_g: scaled(day.carb),
        protein_g: scaled(day.protein),
        fat_g: scaled(day.fat),
      },
    ])
  )

const sameTotals = Schema.toEquivalence(TotalsJson)

// The days to fetch: those whose totals at Yazio are no longer their file's. A day without a file,
// or that Yazio does not give, has none: a day logged is fetched, one emptied since too.
export const daysToFetch = (
  days: ReadonlyArray<string>,
  remote: ReadonlyMap<string, Totals>,
  stored: ReadonlyMap<string, Totals>
) =>
  Arr.filter(days, (day) => !sameTotals(remote.get(day) ?? NO_TOTALS, stored.get(day) ?? NO_TOTALS))

// A day's entries

// What every entry has: its id, when it was logged, its meal
const ENTRY = { id: Schema.String, date: Schema.String, daytime: Schema.String }

// /user/consumed-items?date=: the products, recipe portions and quick entries of a day
const ConsumedItemsJson = Schema.Struct({
  products: Schema.optional(
    Schema.Array(
      // The amount in the product's base unit (g or ml)
      Schema.Struct({ ...ENTRY, product_id: Schema.String, amount: Schema.Finite })
    )
  ),
  recipe_portions: Schema.optional(
    Schema.Array(
      Schema.Struct({ ...ENTRY, recipe_id: Schema.String, portion_count: Schema.Finite })
    )
  ),
  simple_products: Schema.optional(
    Schema.Array(Schema.Struct({ ...ENTRY, name: Schema.String, nutrients: NutrientsJson }))
  ),
})
export type ConsumedItems = typeof ConsumedItemsJson.Type
export const decodeConsumedItems = Schema.decodeUnknownOption(ConsumedItemsJson)

// /products/{id}: its nutrients per g or ml of its base unit
const ProductJson = Schema.Struct({
  name: Schema.String,
  nutrients: NutrientsJson,
  base_unit: Schema.optional(Schema.NullOr(Schema.String)),
})
export type Product = typeof ProductJson.Type
export const decodeProduct = Schema.decodeUnknownOption(ProductJson)

// /recipes/{id}: its nutrients per portion
const RecipeJson = Schema.Struct({ name: Schema.String, nutrients: NutrientsJson })
export type Recipe = typeof RecipeJson.Type
export const decodeRecipe = Schema.decodeUnknownOption(RecipeJson)

const FoodItemJson = Schema.Struct({
  id: Schema.String,
  // Yazio's local YYYY-MM-DD HH:MM:SS
  time: Schema.String,
  meal: Schema.Literals(MEAL_KINDS),
  name: Schema.String,
  amount: Schema.NullOr(Schema.Finite),
  unit: Schema.NullOr(Schema.String),
  // Of the amount; null when Yazio no longer knows the product or the recipe
  nutrients: Schema.NullOr(TotalsJson),
})
export type FoodItem = typeof FoodItemJson.Type

// Yazio's meals are the meal log's; an unknown one is a snack
const mealOf = (daytime: string): MealKind =>
  Option.getOrElse(
    Arr.findFirst(MEAL_KINDS, (kind) => kind === daytime),
    () => 'snack'
  )

const itemOf = (
  entry: { readonly id: string; readonly date: string; readonly daytime: string },
  what: Pick<FoodItem, 'name' | 'amount' | 'unit' | 'nutrients'>
): FoodItem => ({ id: entry.id, time: entry.date, meal: mealOf(entry.daytime), ...what })

const UNKNOWN = 'Aliment inconnu de Yazio'

// A day's entries with what each holds, in the order logged. `products` and `recipes`: what Yazio
// knows of each by id, null once it no longer does
export const itemsOf = (
  consumed: ConsumedItems,
  products: ReadonlyMap<string, Product | null>,
  recipes: ReadonlyMap<string, Recipe | null>
): ReadonlyArray<FoodItem> =>
  pipe(
    [
      ...Arr.map(consumed.products ?? [], (entry) => {
        const product = products.get(entry.product_id) ?? null
        return itemOf(entry, {
          name: product?.name ?? UNKNOWN,
          amount: scaled(entry.amount),
          unit: product?.base_unit ?? 'g',
          nutrients: product === null ? null : totalsOf(product.nutrients, entry.amount),
        })
      }),
      ...Arr.map(consumed.recipe_portions ?? [], (entry) => {
        const recipe = recipes.get(entry.recipe_id) ?? null
        return itemOf(entry, {
          name: recipe?.name ?? UNKNOWN,
          amount: entry.portion_count,
          unit: 'portion',
          nutrients: recipe === null ? null : totalsOf(recipe.nutrients, entry.portion_count),
        })
      }),
      ...Arr.map(consumed.simple_products ?? [], (entry) =>
        itemOf(entry, {
          name: entry.name,
          amount: null,
          unit: null,
          nutrients: totalsOf(entry.nutrients, 1),
        })
      ),
    ],
    Arr.sortWith((item) => `${item.time} ${item.id}`, Order.String)
  )

// The day's file

export const FoodDayJson = Schema.Struct({
  day: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  // Yazio's own totals of the day when it was fetched
  totals: TotalsJson,
  items: Schema.Array(FoodItemJson),
  // ISO 8601
  fetched_at: Schema.String,
})
const decodeFoodDay = Schema.decodeUnknownOption(FoodDayJson)

// One file's rows; a file not named by its day is refused, and an id is taken once, so the key
// stays unique
const rowsOf = (file: {
  readonly path: string
  readonly json: Option.Option<unknown>
}): Result.Result<ReadonlyArray<FoodRow>, string> =>
  Option.match(Option.flatMap(file.json, decodeFoodDay), {
    onNone: () => Result.fail('not a Yazio day'),
    onSome: ({ day, items }) =>
      foodPath(day) === file.path
        ? Result.succeed(
            pipe(
              items,
              Arr.dedupeWith((a, b) => a.id === b.id),
              Arr.map(({ nutrients, ...item }) => ({
                day,
                ...item,
                kcal: nutrients?.kcal ?? null,
                carb_g: nutrients?.carb_g ?? null,
                protein_g: nutrients?.protein_g ?? null,
                fat_g: nutrients?.fat_g ?? null,
              }))
            )
          )
        : Result.fail(`not a Yazio day: its name is not its day (${day})`),
  })

// The food table from the day files read (the ingest's part without I/O), and why each refused
// file was
export const foodRows = (
  files: ReadonlyArray<{ readonly path: string; readonly json: Option.Option<unknown> }>
) => {
  const outcomes = Arr.map(files, (file) => [file.path, rowsOf(file)] as const)
  return {
    rows: Arr.flatMap(outcomes, ([, outcome]) =>
      Result.isSuccess(outcome) ? outcome.success : []
    ),
    errors: new Map(
      Arr.flatMap(outcomes, ([path, outcome]) =>
        Result.isFailure(outcome) ? [[path, outcome.failure] as const] : []
      )
    ),
  }
}
