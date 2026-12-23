import {
  Array as Arr,
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Queue,
  Ref,
  Schema,
  Semaphore,
} from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'

import { addDays, parisToday } from '../days.ts'
import { writeAtomic } from '../files.ts'
import { Ingest } from '../ingest.ts'
import { Settings } from '../settings.ts'

import { API, yazioCall, YazioError, YazioLoggedOut } from './client.ts'
import {
  dailyTotalsOf,
  daysToFetch,
  decodeConsumedItems,
  decodeDailyNutrients,
  decodeProduct,
  decodeRecipe,
  FoodDayJson,
  foodPath,
  itemsOf,
  NO_TOTALS,
} from './diary.ts'
import type { Product, Recipe, Totals } from './diary.ts'
import { YazioSession } from './session.ts'
import type { Saved } from './session.ts'

// The Yazio diary → data/yazio/YYYY/YYYY-MM-DD.json → SQLite (the food table), on a loop of its
// own: each run asks Yazio for its totals of each day of the last three months (one call), then
// fetches the days whose totals are no longer their file's: their entries, and the products and
// the recipes these name. A day's file is written whole as it comes: the first run takes the three
// months, a run stopped midway (Yazio down) is taken up by the next.

const EVERY_MINUTES = 30
// The days a run looks at, today included: one changed later stays as it was
const WINDOW_DAYS = 90

const DayFile = Schema.fromJsonString(FoodDayJson)
const decodeFile = Schema.decodeUnknownOption(DayFile)
const encodeFile = Schema.encodeEffect(DayFile)

export type YazioOutcome =
  | { readonly _tag: 'Synced'; readonly at: string; readonly days_written: number }
  | { readonly _tag: 'LoggedOut'; readonly at: string; readonly error: string }
  | { readonly _tag: 'Failed'; readonly at: string; readonly error: string }

// Yazio refused this very session, not the one before it
const isRefused = (saved: Saved, last: YazioOutcome | null) =>
  last?._tag === 'LoggedOut' && last.at >= saved.saved_at

export class YazioSync extends Context.Service<
  YazioSync,
  {
    // One sync (one at a time: a second waits for the first)
    readonly run: Effect.Effect<YazioOutcome>
    // The last run's outcome since the app started
    readonly last: Effect.Effect<YazioOutcome | null>
    // Wakes the loop now (after logging in, or "sync now")
    readonly trigger: Effect.Effect<void>
    // Every 30 minutes, or when triggered; without a session, or with one Yazio refused, it waits
    // for a new one (checked every minute)
    readonly loop: Effect.Effect<never>
  }
>()('yazio/YazioSync') {
  static readonly layer = Layer.effect(
    YazioSync,
    Effect.gen(function* () {
      const session = yield* YazioSession
      const ingest = yield* Ingest
      const http = yield* HttpClient.HttpClient
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dataDir = yield* Config.String('DATA_DIR')
      const lock = yield* Semaphore.make(1)
      const last = yield* Ref.make<YazioOutcome | null>(null)
      const wake = yield* Queue.sliding<'now'>(1)
      // What Yazio knows of each product and recipe asked, null for one it no longer knows: kept,
      // since the nutrients of an entry logged do not change
      const products = new Map<string, Product | null>()
      const recipes = new Map<string, Recipe | null>()

      const now = Effect.map(DateTime.now, DateTime.formatIso)

      const fileOf = (day: string) => path.join(dataDir, foodPath(day))

      // Yazio's answer, decoded; a token refused is refreshed and the call made once more, refused
      // again: logged out
      const get = Effect.fnUntraced(function* <A>(
        what: string,
        endpoint: string,
        decode: (answer: unknown) => Option.Option<A>,
        params: Readonly<Record<string, string>> = {}
      ) {
        const request = (token: string) =>
          yazioCall(
            http,
            what,
            HttpClientRequest.get(`${API}${endpoint}`).pipe(
              HttpClientRequest.setUrlParams(params),
              HttpClientRequest.bearerToken(token)
            )
          )
        const token = yield* session.accessToken()
        const answer = yield* request(token).pipe(
          Effect.catchTag('YazioRejected', () =>
            Effect.flatMap(session.accessToken({ rejected: token }), request)
          ),
          Effect.catchTag('YazioRejected', (error) =>
            Effect.fail(
              new YazioLoggedOut({ message: `Yazio refused a fresh token: ${error.message}` })
            )
          )
        )
        const decoded = decode(answer)
        if (Option.isNone(decoded)) {
          return yield* new YazioError({
            message: `${what}: an answer the app does not know`,
            refused: false,
          })
        }
        return decoded.value
      })

      // A product or a recipe asked once
      const learn = Effect.fnUntraced(function* <A>(
        known: Map<string, A | null>,
        kind: 'products' | 'recipes',
        id: string,
        decode: (answer: unknown) => Option.Option<A>
      ) {
        if (known.has(id)) {
          return
        }
        const found = yield* get(
          `${kind} ${id}`,
          `/${kind}/${encodeURIComponent(id)}`,
          decode
        ).pipe(
          Effect.catchIf(
            (error) => error._tag === 'YazioError' && error.refused,
            () => Effect.succeed(null)
          )
        )
        known.set(id, found)
      })

      // A day's entries, into its file
      const fetchDay = Effect.fnUntraced(function* (day: string, totals: Totals) {
        const consumed = yield* get(
          `diary of ${day}`,
          '/user/consumed-items',
          decodeConsumedItems,
          { date: day }
        )
        for (const entry of consumed.products ?? []) {
          yield* learn(products, 'products', entry.product_id, decodeProduct)
        }
        for (const entry of consumed.recipe_portions ?? []) {
          yield* learn(recipes, 'recipes', entry.recipe_id, decodeRecipe)
        }
        yield* encodeFile({
          day,
          totals,
          items: itemsOf(consumed, products, recipes),
          fetched_at: yield* now,
        }).pipe(
          Effect.flatMap((content) => writeAtomic(fs, fileOf(day), content)),
          Effect.mapError(
            (error) =>
              new YazioError({ message: `writing ${day}: ${error.message}`, refused: false })
          )
        )
      })

      // The totals each day's file was fetched with; a day without a file (or with an unreadable
      // one) has none
      const storedTotals = Effect.fnUntraced(function* (days: ReadonlyArray<string>) {
        const stored = new Map<string, Totals>()
        for (const day of days) {
          const file = Option.flatMap(
            yield* fs.readFileString(fileOf(day)).pipe(Effect.option),
            decodeFile
          )
          if (Option.isSome(file)) {
            stored.set(day, file.value.totals)
          }
        }
        return stored
      })

      // On disk, it is done: the ingest every 5 minutes files it if this one fails
      const reingest = ingest.run().pipe(
        Effect.asVoid,
        Effect.catchTag('SqlError', (error) =>
          Effect.logWarning('yazio: files written, their ingest deferred', error)
        )
      )

      // The days written
      const sync = Effect.gen(function* () {
        const today = yield* parisToday
        // The latest first: a day that fails holds back only the ones before it
        const days = Arr.makeBy(WINDOW_DAYS, (index) => addDays(today, -index))
        const remote = dailyTotalsOf(
          yield* get('daily totals', '/user/consumed-items/nutrients-daily', decodeDailyNutrients, {
            start: addDays(today, 1 - WINDOW_DAYS),
            end: today,
          })
        )
        const changed = daysToFetch(days, remote, yield* storedTotals(days))
        for (const day of changed) {
          yield* fetchDay(day, remote.get(day) ?? NO_TOTALS)
        }
        if (changed.length > 0) {
          yield* reingest
          yield* Effect.logInfo(`Yazio: ${changed.length} day(s) written`)
        }
        return changed.length
      })

      // Yazio's own failures say why (sync_status and /garmin show it); anything else (a bug) is
      // logged and shown without its detail
      const run = sync.pipe(
        Effect.map((days_written) => ({ _tag: 'Synced', days_written }) as const),
        Effect.catchTags({
          YazioLoggedOut: ({ message }) =>
            Effect.succeed({ _tag: 'LoggedOut', error: message } as const),
          YazioError: ({ message }) => Effect.succeed({ _tag: 'Failed', error: message } as const),
        }),
        Effect.catchCause((cause) =>
          Effect.as(Effect.logError('Yazio sync crashed', cause), {
            _tag: 'Failed',
            error: 'the sync failed: see the logs',
          } as const)
        ),
        Effect.zipWith(now, (outcome, at): YazioOutcome => ({ ...outcome, at })),
        Effect.tap((outcome) => Ref.set(last, outcome)),
        Effect.tap((outcome) =>
          outcome._tag === 'Synced'
            ? Effect.void
            : Effect.logError(`Yazio sync failed: ${outcome.error}`)
        ),
        Effect.withSpan('YazioSync.run'),
        lock.withPermits(1)
      )

      const waitFor = (minutes: number) =>
        Queue.take(wake).pipe(
          Effect.timeoutOrElse({ duration: `${minutes} minutes`, orElse: () => Effect.void })
        )

      const loop = Effect.gen(function* () {
        for (;;) {
          const saved = yield* session.load
          if (Option.isNone(saved) || isRefused(saved.value, yield* Ref.get(last))) {
            yield* waitFor(1)
            continue
          }
          const outcome = yield* run
          yield* waitFor(outcome._tag === 'LoggedOut' ? 1 : EVERY_MINUTES)
        }
      })

      return YazioSync.of({
        run,
        last: Ref.get(last),
        trigger: Queue.offer(wake, 'now').pipe(Effect.asVoid),
        loop,
      })
    })
  )

  // The background loop, with the app
  static readonly scheduler = Layer.effectDiscard(
    YazioSync.use((sync) => Effect.forkScoped(sync.loop))
  )
}

// The Yazio account as sync_status and /garmin show it; null while the nutrition part, the only
// one it feeds, is off and no session is saved
export const yazioStatus = Effect.gen(function* () {
  const saved = Option.getOrNull(yield* YazioSession.use((session) => session.load))
  if (saved === null && !(yield* Settings.use((settings) => settings.enabled('nutrition')))) {
    return null
  }
  const last = yield* YazioSync.use((sync) => sync.last)
  return {
    logged_in: saved !== null,
    // Yazio refused the session: log in again
    refused: saved !== null && isRefused(saved, last),
    connected_at: saved?.connected_at ?? null,
    saved_at: saved?.saved_at ?? null,
    // The last run since the app started
    last,
  }
})
export type YazioStatus = NonNullable<Effect.Success<typeof yazioStatus>>

// What logging in from /garmin came to: in, the email or the password refused, or a failure; the
// last two are logged
export type YazioLoginResult = 'connected' | 'refused' | 'failed'

// The email and password traded for tokens, then the loop woken
export const loginYazio = Effect.fn('YazioSync.login')(
  function* (credentials: { readonly email: string; readonly password: string }) {
    yield* YazioSession.use((session) => session.login(credentials))
    yield* YazioSync.use((sync) => sync.trigger)
    return 'connected' as const
  },
  Effect.catchTag('YazioError', (error) =>
    Effect.as(
      Effect.logError(`Yazio login failed: ${error.message}`),
      error.refused ? ('refused' as const) : ('failed' as const)
    )
  )
)
