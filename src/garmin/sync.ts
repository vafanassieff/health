import {
  Cause,
  Config,
  Context,
  DateTime,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Number as Num,
  Option,
  Order,
  Path,
  Predicate,
  Queue,
  Ref,
  Schema,
  Semaphore,
  pipe,
  String as Str,
  Array as Arr,
} from 'effect'
import type { Duration } from 'effect'
import type { SqlError } from 'effect/sql'
import yauzl from 'yauzl'

import { addDays, daysBetween, earlierDay, monthEnd, monthOf, months, parisToday } from '../days.ts'
import { Database } from '../db.ts'
import { writeAtomic } from '../files.ts'
import { describe as describeIngest, Ingest } from '../ingest.ts'
import type { SyncRunRow } from '../tables.ts'

import { GarminApi } from './api.ts'
import type { ApiFailure } from './api.ts'
import { GarminError } from './errors.ts'
import { GarminSession } from './session.ts'
import type { Account, Saved } from './session.ts'

// Garmin Connect → data/ → SQLite. Each run writes the raw files (each atomically: the ingest never
// reads half of one), then ingests them, and is recorded in sync_runs:
//
//   fit/YYYY/<activityId>.fit              the activity's original FIT file, once
//   connect/activities/YYYY/<id>.json      its summary (+ gear), again while it may still change
//   connect/strength/YYYY/<id>.json        a strength session's exercise sets, the same way
//   connect/daily/YYYY/<date>.json         stats, sleep, HRV, readiness, max metrics, predictions
//   connect/body/YYYY-MM.json              weigh-ins
//   connect/calendar/YYYY-MM.json          scheduled workouts, and connect/workouts/<id>.json
//
// Without `since`: from two days before the newest day already in data/, else 14 days back. With
// `since: 'all'`: the whole history, from the account's oldest activity. One failing call is a
// warning (the rest goes on, and a day with one is not written, to be fetched again); a refused
// session or a rate limit stops the run.
//
// The whole history (asked on /garmin) is a backfill: a second between days and downloads, files
// already there skipped, and resumed by the loop until one completes (after a rate limit, half an
// hour later). DATA_DIR/.backfill marks it pending.

// Days fetched again: Garmin still fills them (sleep, HRV, renamed activities)
const FRESH_DAYS = 3
const ACTIVITY_FRESH_DAYS = 14
const DEFAULT_BACK_DAYS = 14
const PAGE = 100
// 100 000 activities at most: a list that never ends is Garmin's bug, not a history
const MAX_OFFSET = 100_000
export const ALL = 'all'
// Past a month of days, the run paces itself
const BACKFILL_DAYS = 31
const BACKFILL_PAUSE = '1 second'
const BACKFILL_MARKER = '.backfill'

export interface SyncOutcome {
  readonly ok: boolean
  readonly logged_out: boolean
  readonly account: string | null
  readonly since: string | null
  readonly files_written: number
  readonly warnings: ReadonlyArray<string>
  readonly error: string | null
}

export type SyncRun = SyncRunRow

// What syncNow waited for
export type SyncWait =
  // The run ended: its outcome; joined: it was already running when asked
  | { readonly _tag: 'Finished'; readonly joined: boolean; readonly outcome: SyncOutcome }
  // Not ended in time: a run still going on in the background (running), or none started yet
  | { readonly _tag: 'TimedOut'; readonly joined: boolean; readonly running: boolean }
  // No session, or the one Garmin refused: the loop waits for a new login, nothing to wait for
  | { readonly _tag: 'LoggedOut'; readonly reason: 'no_session' | 'refused' }

// The first .fit file of an "original" download (a zip)
const MAX_FIT_BYTES = 256 * 1024 * 1024
export const fitOfZip = (zip: Uint8Array) =>
  Effect.callback<Uint8Array | null, GarminError>((resume) => {
    const fail = (error: Error) =>
      resume(Effect.fail(new GarminError({ message: `the activity's zip: ${error.message}` })))
    yauzl.fromBuffer(Buffer.from(zip), { lazyEntries: true }, (error, archive) => {
      if (error !== null) {
        fail(error)
        return
      }
      archive.on('error', fail)
      archive.on('end', () => resume(Effect.succeed(null)))
      archive.on('entry', (entry: yauzl.Entry) => {
        if (!pipe(entry.fileName, Str.toLowerCase, Str.endsWith('.fit'))) {
          archive.readEntry()
          return
        }
        // A FIT file is a few MB: a bigger one is a zip bomb, not read
        if (entry.uncompressedSize > MAX_FIT_BYTES) {
          archive.close()
          fail(new Error(`${entry.fileName}: ${entry.uncompressedSize} bytes, too big`))
          return
        }
        archive.openReadStream(entry, (streamError, stream) => {
          if (streamError !== null) {
            fail(streamError)
            return
          }
          const parts: Array<Buffer> = []
          stream.on('data', (part: Buffer) => parts.push(part))
          stream.on('error', fail)
          stream.on('end', () => {
            archive.close()
            resume(Effect.succeed(new Uint8Array(Buffer.concat(parts))))
          })
        })
      })
      archive.readEntry()
    })
  })

const ActivityItem = Schema.Struct({
  activityId: Schema.Finite,
  startTimeLocal: Schema.String,
  activityType: Schema.optional(Schema.NullOr(Schema.Struct({ typeKey: Schema.String }))),
})
const CalendarItem = Schema.Struct({
  itemType: Schema.optional(Schema.NullOr(Schema.String)),
  workoutId: Schema.optional(Schema.NullOr(Schema.Finite)),
})
const decodeActivity = Schema.decodeUnknownOption(ActivityItem)
const decodeCalendarItem = Schema.decodeUnknownOption(CalendarItem)

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))
const encodeWarnings = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))

const record = (value: unknown): Record<string, unknown> => (Predicate.isObject(value) ? value : {})

const accountName = (account: Account) => account.full_name ?? account.display_name

export class GarminSync extends Context.Service<
  GarminSync,
  {
    // One sync (one at a time: a second waits for the first); `since`: a day, or ALL
    readonly run: (options?: { readonly since?: string }) => Effect.Effect<SyncOutcome>
    readonly running: Effect.Effect<boolean>
    // Asks for the whole history: the loop fetches it now, and resumes it until it completes
    readonly backfill: Effect.Effect<void, GarminError>
    readonly backfilling: Effect.Effect<boolean>
    // Wakes the background loop now (after a login, or "sync now")
    readonly trigger: Effect.Effect<void>
    // The MCP's sync_now: wakes the loop and waits, at most `timeout`, for its run to end. A run
    // going on is waited for and none stacked after it; logged out, it answers at once
    readonly syncNow: (timeout: Duration.Input) => Effect.Effect<SyncWait>
    // These months (YYYY-MM) of the calendar and their workouts fetched again, then ingested:
    // planned_workouts reads back a change made on Garmin (see workouts.ts)
    readonly refreshCalendar: (
      months: ReadonlyArray<string>
    ) => Effect.Effect<void, ApiFailure | SqlError.SqlError>
    readonly recent: (limit: number) => Effect.Effect<ReadonlyArray<SyncRun>, SqlError.SqlError>
    // Every SYNC_EVERY_HOURS (1 by default), or when triggered; while logged out it waits for a
    // new session (checked every minute: a CLI login is another process)
    readonly loop: Effect.Effect<never>
  }
>()('health/GarminSync') {
  static readonly layer = Layer.effect(
    GarminSync,
    Effect.gen(function* () {
      const api = yield* GarminApi
      const session = yield* GarminSession
      const ingest = yield* Ingest
      const { sql, transaction } = yield* Database
      const fs = yield* FileSystem.FileSystem
      const { join } = yield* Path.Path
      const dataDir = yield* Config.String('DATA_DIR')
      const everyHours = yield* Config.Number('SYNC_EVERY_HOURS').pipe(Config.withDefault(1))
      const lock = yield* Semaphore.make(1)
      const busy = yield* Ref.make(false)
      const wake = yield* Queue.sliding<'now'>(1)
      // The next run's outcome: each run completes it and leaves a fresh one for the next
      const next = yield* Ref.make(yield* Deferred.make<SyncOutcome>())
      // The session Garmin refused (its saved_at), not tried again until a new one replaces it
      const refused = yield* Ref.make<string | null>(null)
      const isRefused = (saved: Saved) =>
        Effect.map(Ref.get(refused), (at) => saved.saved_at === at)

      const now = Effect.map(DateTime.now, DateTime.formatIso)

      // A file of data/, beside its target then renamed: the ingest never reads half a file
      const writeData = Effect.fnUntraced(
        function* (path: string, data: unknown) {
          const content = data instanceof Uint8Array ? data : yield* encodeJson(data)
          yield* writeAtomic(fs, join(dataDir, path), content)
        },
        (effect, path) =>
          Effect.mapError(
            effect,
            (error) => new GarminError({ message: `${path}: ${error.message}` })
          )
      )

      // One month (YYYY-MM) of the calendar into data/, and each workout it schedules, once in
      // `seen` (the months overlap, a routine is scheduled under one id). `fetch` answers null
      // for what is missing (a run goes on past a failing call; a refresh after a write does not)
      const calendarMonth = Effect.fnUntraced(function* <E>(
        month: string,
        seen: Set<number>,
        fetch: (what: string, path: string) => Effect.Effect<unknown, E>,
        write: (path: string, data: unknown) => Effect.Effect<void, GarminError>
      ) {
        const year = Number(Str.slice(month, 0, 4))
        // Garmin's months count from 0
        const index = Number(Str.slice(month, 5, 7)) - 1
        const calendar = yield* fetch(
          `calendar ${month}`,
          `/calendar-service/year/${year}/month/${index}`
        )
        if (calendar === null) {
          return
        }
        yield* write(`connect/calendar/${month}.json`, calendar)
        const items = record(calendar)['calendarItems']
        for (const raw of Arr.isArray(items) ? items : []) {
          const item = decodeCalendarItem(raw)
          const id = Option.isSome(item) ? (item.value.workoutId ?? 0) : 0
          if (Option.isNone(item) || item.value.itemType !== 'workout' || id === 0) {
            continue
          }
          if (seen.has(id)) {
            continue
          }
          seen.add(id)
          const workout = yield* fetch(`workout ${id}`, `/workout-service/workout/${id}`)
          if (workout !== null) {
            yield* write(`connect/workouts/${id}.json`, workout)
          }
        }
      })

      const sync = Effect.fnUntraced(function* (
        since: string | undefined,
        warnings: Array<string>,
        written: Ref.Ref<number>
      ) {
        const exists = (path: string) =>
          fs.exists(join(dataDir, path)).pipe(Effect.orElseSucceed(() => false))
        const write = (path: string, data: unknown) =>
          writeData(path, data).pipe(Effect.andThen(Ref.update(written, Num.increment)))
        // The day of the account's oldest activity (the activity list, to its end), else the
        // default span
        const oldestActivityDay = Effect.fnUntraced(function* (today: string) {
          let oldest: string | undefined
          for (let offset = 0; offset < MAX_OFFSET; offset += PAGE) {
            const items = yield* api.json('/activitylist-service/activities/search/activities', {
              start: offset,
              limit: PAGE,
            })
            const list = Arr.isArray(items) ? items : []
            for (const raw of list) {
              const day = Option.map(decodeActivity(raw), (item) =>
                Str.slice(item.startTimeLocal, 0, 10)
              )
              if (Option.isSome(day) && /^\d{4}-\d{2}-\d{2}$/u.test(day.value)) {
                oldest = oldest === undefined ? day.value : earlierDay(oldest, day.value)
              }
            }
            if (list.length < PAGE) {
              break
            }
          }
          return oldest ?? addDays(today, -DEFAULT_BACK_DAYS)
        })
        // One call: null and a warning when it fails, so one endpoint never stops the run
        const call = <A>(what: string, effect: Effect.Effect<A, ApiFailure>) =>
          effect.pipe(
            Effect.catchTag('GarminError', (error) =>
              Effect.gen(function* () {
                // A 404 is a day or an activity without that data
                if (error.status !== 404) {
                  warnings.push(`${what}: ${error.message}`)
                  yield* Effect.logWarning(`${what} failed: ${error.message}`)
                }
                return null
              })
            )
          )

        const account = yield* api.profile
        // In the API's paths: escaped
        const name = encodeURIComponent(account.display_name)
        const today = yield* parisToday
        const start =
          since === ALL
            ? yield* oldestActivityDay(today)
            : (since ??
              Option.match(yield* newestDay, {
                onNone: () => addDays(today, -DEFAULT_BACK_DAYS),
                onSome: (day) => earlierDay(addDays(day, -(FRESH_DAYS - 1)), today),
              }))
        // Gentle on Garmin over a long span
        const pause =
          daysBetween(start, today) > BACKFILL_DAYS ? Effect.sleep(BACKFILL_PAUSE) : Effect.void
        yield* Effect.logInfo(`syncing ${accountName(account)} from ${start}`)

        // One activity: its FIT file once, its summary and a strength session's sets (as Connect
        // has them: the user corrects them there) again while they may still change
        const activity = Effect.fnUntraced(function* (
          raw: unknown,
          { activityId: id, activityType }: typeof ActivityItem.Type,
          day: string
        ) {
          const year = Str.slice(day, 0, 4)
          const fit = `fit/${year}/${id}.fit`
          const summary = `connect/activities/${year}/${id}.json`
          const fresh = daysBetween(day, today) <= ACTIVITY_FRESH_DAYS
          if (!(yield* exists(fit))) {
            const zip = yield* call(
              `FIT of ${id}`,
              api.bytes(`/download-service/files/activity/${id}`)
            )
            yield* pause
            if (zip !== null) {
              const bytes = yield* fitOfZip(zip).pipe(
                Effect.catchTag('GarminError', (error) => {
                  warnings.push(`FIT of ${id}: ${error.message}`)
                  return Effect.succeed(null)
                })
              )
              if (bytes === null) {
                yield* Effect.logInfo(`activity ${id} has no FIT file`)
              } else {
                yield* write(fit, bytes)
              }
            }
          }
          if (!(yield* exists(summary)) || fresh) {
            const gear = yield* call(
              `gear of ${id}`,
              api.json('/gear-service/gear/filterGear', { activityId: id })
            )
            yield* pause
            yield* write(summary, { ...record(raw), gear: gear ?? [] })
          }
          const strength = `connect/strength/${year}/${id}.json`
          if (
            activityType?.typeKey === 'strength_training' &&
            (!(yield* exists(strength)) || fresh)
          ) {
            const sets = yield* call(
              `exercise sets of ${id}`,
              api.json(`/activity-service/activity/${id}/exerciseSets`)
            )
            yield* pause
            if (sets !== null) {
              yield* write(strength, sets)
            }
          }
        })

        // Activities, newest first, until one starts before `start`
        const activities = Effect.gen(function* () {
          for (let offset = 0; offset < MAX_OFFSET; offset += PAGE) {
            const page = yield* call(
              'activities',
              api.json('/activitylist-service/activities/search/activities', {
                start: offset,
                limit: PAGE,
              })
            )
            const items = Arr.isArray(page) ? page : []
            let past = false
            for (const raw of items) {
              const item = decodeActivity(raw)
              if (Option.isNone(item)) {
                continue
              }
              const day = Str.slice(item.value.startTimeLocal, 0, 10)
              // The day names the files: a date or nothing
              if (
                !/^\d{4}-\d{2}-\d{2}$/u.test(day) ||
                !Number.isSafeInteger(item.value.activityId)
              ) {
                continue
              }
              if (day < start) {
                past = true
                break
              }
              yield* activity(raw, item.value, day)
            }
            if (past || items.length < PAGE) {
              break
            }
          }
        })

        // Days: the race predictions by month, then each day's endpoints
        const days = Effect.gen(function* () {
          const predictions = new Map<string, unknown>()
          for (const month of months(start, today)) {
            const rows = yield* call(
              `race predictions ${Str.slice(month, 0, 7)}`,
              api.json(`/metrics-service/metrics/racepredictions/daily/${name}`, {
                fromCalendarDate: month,
                toCalendarDate: earlierDay(monthEnd(month), today),
              })
            )
            for (const row of Arr.isArray(rows) ? rows : []) {
              const date = record(row)['calendarDate']
              if (typeof date === 'string') {
                predictions.set(date, row)
              }
            }
          }
          for (let day = start; day <= today; day = addDays(day, 1)) {
            const path = `connect/daily/${Str.slice(day, 0, 4)}/${day}.json`
            if ((yield* exists(path)) && daysBetween(day, today) >= FRESH_DAYS) {
              continue
            }
            const failedBefore = warnings.length
            const fetched = yield* Effect.all(
              {
                stats: call(
                  `stats ${day}`,
                  api.json(`/usersummary-service/usersummary/daily/${name}`, { calendarDate: day })
                ),
                sleep: call(
                  `sleep ${day}`,
                  api.json(`/wellness-service/wellness/dailySleepData/${name}`, {
                    date: day,
                    nonSleepBufferMinutes: 60,
                  })
                ),
                hrv: call(`hrv ${day}`, api.json(`/hrv-service/hrv/${day}`)),
                training_readiness: call(
                  `readiness ${day}`,
                  api.json(`/metrics-service/metrics/trainingreadiness/${day}`)
                ),
                training_status: call(
                  `training status ${day}`,
                  api.json(`/metrics-service/metrics/trainingstatus/aggregated/${day}`)
                ),
                max_metrics: call(
                  `max metrics ${day}`,
                  api.json(`/metrics-service/metrics/maxmet/daily/${day}/${day}`)
                ),
              },
              { concurrency: 3 }
            )
            yield* pause
            // A call failed: not written, so the next run (or backfill) fetches the day again
            if (warnings.length > failedBefore) {
              continue
            }
            yield* write(path, {
              date: day,
              fetched_at: yield* now,
              ...fetched,
              race_predictions: predictions.get(day) ?? null,
            })
          }
        })

        // Weigh-ins, by month
        const weighIns = Effect.gen(function* () {
          for (const month of months(start, today)) {
            const path = `connect/body/${Str.slice(month, 0, 7)}.json`
            if ((yield* exists(path)) && monthEnd(month) < addDays(today, -FRESH_DAYS)) {
              continue
            }
            const body = yield* call(
              `body ${Str.slice(month, 0, 7)}`,
              api.json('/weight-service/weight/dateRange', {
                startDate: month,
                endDate: earlierDay(monthEnd(month), today),
              })
            )
            if (body !== null) {
              yield* write(path, body)
            }
          }
        })

        // The calendar, last month (what was done) to two months ahead (the plan), and each
        // workout once (the months overlap, a routine is scheduled under one id)
        const calendar = Effect.gen(function* () {
          const workouts = new Set<number>()
          const calendarFrom = monthOf(addDays(monthOf(today), -1))
          for (const month of months(calendarFrom, addDays(monthOf(today), 62))) {
            yield* calendarMonth(
              Str.slice(month, 0, 7),
              workouts,
              (what, path) => call(what, api.json(path)),
              write
            )
          }
        })

        yield* activities
        yield* days
        yield* weighIns
        yield* calendar
        return { account, since: start }
      })

      // The newest day in data/connect/daily/
      const newestDay = Effect.gen(function* () {
        const root = join(dataDir, 'connect', 'daily')
        const years = pipe(
          yield* fs.readDirectory(root),
          Arr.filter((y) => /^\d{4}$/u.test(y)),
          Arr.sortBy(Order.flip(Order.String))
        )
        for (const year of years) {
          const days = pipe(
            yield* fs.readDirectory(join(root, year)),
            Arr.filter((file) => /^\d{4}-\d{2}-\d{2}\.json$/u.test(file)),
            Arr.sortBy(Order.String)
          )
          const last = days.at(-1)
          if (last !== undefined) {
            return Option.some(Str.slice(last, 0, 10))
          }
        }
        return Option.none<string>()
      }).pipe(Effect.orElseSucceed(() => Option.none<string>()))

      const run = Effect.fn('GarminSync.run')(
        // Required, even if undefined: Effect.fn's pipe steps lose an optional parameter
        function* (options: { readonly since?: string } | undefined) {
          const saved = yield* session.load
          if (Option.isNone(saved)) {
            return {
              ok: false,
              logged_out: true,
              account: null,
              since: null,
              files_written: 0,
              warnings: [],
              error: 'no Garmin session: log in first',
            } satisfies SyncOutcome
          }
          yield* Ref.set(busy, true)
          const startedAt = yield* now
          const account = saved.value.account ? accountName(saved.value.account) : null
          const [row] = yield* transaction(sql<Pick<SyncRun, 'id'>>`
            INSERT INTO sync_runs (started_at, account, since)
            VALUES (${startedAt}, ${account}, ${options?.since ?? null})
            RETURNING id`)
          const warnings: Array<string> = []
          const written = yield* Ref.make(0)
          const result = yield* sync(options?.since, warnings, written).pipe(Effect.result)
          const failure = result._tag === 'Failure' ? result.failure : null
          const outcome: SyncOutcome = {
            ok: failure === null,
            logged_out: failure?._tag === 'NotLoggedIn',
            account: result._tag === 'Success' ? accountName(result.success.account) : account,
            since: result._tag === 'Success' ? result.success.since : (options?.since ?? null),
            files_written: yield* Ref.get(written),
            warnings,
            error: failure === null ? null : failure.message,
          }
          if (row !== undefined) {
            const finishedAt = yield* now
            const warned =
              warnings.length === 0 ? null : yield* encodeWarnings(Arr.take(warnings, 20))
            // The booleans as 0/1: SQLite has none
            yield* transaction(sql`
              UPDATE sync_runs SET finished_at = ${finishedAt}, ok = ${outcome.ok ? 1 : 0},
                logged_out = ${outcome.logged_out ? 1 : 0}, account = ${outcome.account},
                since = ${outcome.since}, files_written = ${outcome.files_written},
                warnings = ${warned}, error = ${outcome.error}
              WHERE id = ${row.id}`)
          }
          if (outcome.ok) {
            yield* Effect.logInfo(
              `sync done: ${outcome.files_written} file(s) written, ${warnings.length} warning(s)`
            )
          } else {
            yield* Effect.logError(`sync failed: ${outcome.error ?? ''}`)
          }
          // What was written, into SQLite now
          if (outcome.files_written > 0) {
            const summary = yield* ingest.run()
            yield* Effect.logInfo(`ingest: ${describeIngest(summary)}`)
          }
          return outcome
        },
        Effect.ensuring(Ref.set(busy, false)),
        Effect.catchCause((cause) =>
          Effect.as(Effect.logError('sync crashed', cause), {
            ok: false,
            logged_out: false,
            account: null,
            since: null,
            files_written: 0,
            warnings: [],
            error: Cause.pretty(cause),
          } satisfies SyncOutcome)
        ),
        // Still under the lock: the session Garmin refused, as saved after the run (a refresh
        // during it may have saved it again), then its waiters (syncNow) told; the next run
        // completes the fresh one
        Effect.tap((outcome) =>
          Effect.gen(function* () {
            const after = yield* session.load
            yield* Ref.set(
              refused,
              outcome.logged_out
                ? Option.getOrNull(Option.flatMapNullishOr(after, (saved) => saved.saved_at))
                : null
            )
            const fresh = yield* Deferred.make<SyncOutcome>()
            yield* Deferred.succeed(yield* Ref.getAndSet(next, fresh), outcome)
          })
        ),
        lock.withPermits(1)
      )

      const marker = join(dataDir, BACKFILL_MARKER)
      const backfilling = fs.exists(marker).pipe(Effect.orElseSucceed(() => false))
      const backfill = Effect.gen(function* () {
        yield* fs.makeDirectory(dataDir, { recursive: true })
        yield* fs.writeFileString(marker, `${yield* now}\n`)
        yield* Queue.offer(wake, 'now')
      }).pipe(
        Effect.mapError((error) => new GarminError({ message: `the backfill: ${error.message}` }))
      )

      // The last runs, newest first, their booleans read back from SQLite's 0/1
      const recent = (limit: number) =>
        Effect.map(
          sql<
            Omit<SyncRun, 'ok' | 'logged_out'> & {
              readonly ok: number | null
              readonly logged_out: number
            }
          >`
            SELECT id, started_at, finished_at, ok, logged_out, account, since, files_written,
              warnings, error
            FROM sync_runs ORDER BY id DESC LIMIT ${limit}`,
          (runs) =>
            Arr.map(runs, (run): SyncRun => ({
              ...run,
              ok: run.ok === null ? null : run.ok === 1,
              logged_out: run.logged_out === 1,
            }))
        )

      const waitFor = (duration: Duration.Input) =>
        Queue.take(wake).pipe(Effect.timeoutOrElse({ duration, orElse: () => Effect.void }))

      // A refused session is looked at again in a minute; a backfill a rate limit stopped is
      // resumed in half an hour
      const pauseAfter = (outcome: SyncOutcome, pending: boolean): Duration.Input => {
        if (outcome.logged_out) {
          return '1 minute'
        }
        return pending && !outcome.ok ? '30 minutes' : `${everyHours * 60} minutes`
      }

      const loop = Effect.gen(function* () {
        for (;;) {
          const saved = yield* session.load
          if (Option.isNone(saved) || (yield* isRefused(saved.value))) {
            yield* waitFor('1 minute')
            continue
          }
          const pending = yield* backfilling
          const outcome = yield* run(pending ? { since: ALL } : undefined)
          // The whole history fetched: done
          if (pending && outcome.ok) {
            yield* fs.remove(marker).pipe(Effect.ignore)
          }
          yield* waitFor(pauseAfter(outcome, pending))
        }
      })

      const syncNow = Effect.fn('GarminSync.syncNow')(function* (timeout: Duration.Input) {
        // At the call: the outcome to wait for, then whether a run is going on (a run ending in
        // between completes this one, never a later one)
        const done = yield* Ref.get(next)
        const joined = yield* Ref.get(busy)
        const saved = yield* session.load
        if (Option.isNone(saved)) {
          return { _tag: 'LoggedOut', reason: 'no_session' } satisfies SyncWait
        }
        if (yield* isRefused(saved.value)) {
          return { _tag: 'LoggedOut', reason: 'refused' } satisfies SyncWait
        }
        if (!joined) {
          yield* Queue.offer(wake, 'now')
        }
        const outcome = yield* Effect.timeoutOption(Deferred.await(done), timeout)
        return Option.isSome(outcome)
          ? ({ _tag: 'Finished', joined, outcome: outcome.value } satisfies SyncWait)
          : ({ _tag: 'TimedOut', joined, running: yield* Ref.get(busy) } satisfies SyncWait)
      })

      const refreshCalendar = Effect.fn('GarminSync.refreshCalendar')(function* (
        wanted: ReadonlyArray<string>
      ) {
        const seen = new Set<number>()
        for (const month of new Set(wanted)) {
          if (!/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(month)) {
            continue
          }
          yield* calendarMonth(month, seen, (_, path) => api.json(path), writeData)
        }
        yield* ingest.run()
      })

      return GarminSync.of({
        run,
        refreshCalendar,
        running: Ref.get(busy),
        backfill,
        backfilling,
        trigger: Queue.offer(wake, 'now').pipe(Effect.asVoid),
        syncNow,
        recent,
        loop,
      })
    })
  )

  // The background loop, with the app
  static readonly scheduler = Layer.effectDiscard(
    GarminSync.use((sync) => Effect.forkScoped(sync.loop))
  )
}
