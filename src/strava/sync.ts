import {
  Array as Arr,
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Order,
  Path,
  Queue,
  Ref,
  Schedule,
  Schema,
  Semaphore,
  String as Str,
  flow,
} from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import type { SqlError } from 'effect/sql'

import { addDays } from '../days.ts'
import { Database } from '../db.ts'
import { writeAtomic } from '../files.ts'
import { GarminApi } from '../garmin/api.ts'
import { GarminSync } from '../garmin/sync.ts'

import { StravaError, StravaLoggedOut, stravaCall, UPLOADS_URL } from './client.ts'
import { StravaSession } from './session.ts'
import type { Saved, StravaApp } from './session.ts'
import { grantsUpload, KEPT_OFF, sendable, sentOf, SentJson, verdictOf } from './upload.ts'
import type { Candidate, Sent, Verdict } from './upload.ts'

// The watch's activities → Strava, in place of Garmin Connect's link (see upload.ts), on a loop of
// its own: every 10 minutes it asks Garmin for its newest activity, syncs Garmin when that one is
// not stored yet (so a run reaches Strava minutes after the watch synced, not at the next hourly
// sync), then sends what is due, oldest first, its original FIT file as the watch wrote it, and
// writes a record per activity in data/strava/. A failure that may pass (Strava down, its rate
// limit) stops the run, tried again at the next one.

const DIR = 'strava'
const EVERY_MINUTES = 10
// Strava settles an upload in about 8 seconds: asked every 2 seconds, a minute at most (then the
// next run sends it again, and Strava answers that it has it)
const POLL_EVERY = '2 seconds'
const POLLS = 30

export type StravaOutcome =
  | {
      readonly _tag: 'Sent'
      readonly at: string
      readonly sent: number
      readonly duplicates: number
      readonly refused: number
    }
  | { readonly _tag: 'LoggedOut'; readonly at: string; readonly error: string }
  | { readonly _tag: 'Failed'; readonly at: string; readonly error: string }

// What a run sent, by what Strava made of it
type Counts = Omit<Extract<StravaOutcome, { readonly _tag: 'Sent' }>, '_tag' | 'at'>

const SentFile = Schema.fromJsonString(SentJson)
const decodeSent = Schema.decodeUnknownOption(SentFile)
const encodeSent = Schema.encodeEffect(SentFile)

// Garmin's activity list, newest first: the day of each names the days to sync
const decodeActivities = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({
      activityId: Schema.Finite,
      startTimeLocal: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2} /u)),
    })
  )
)

// The first day an activity due may have, a day of margin: days are local, connected_at is UTC
const firstDay = (saved: Saved) => addDays(Str.slice(saved.connected_at, 0, 10), -1)

export class StravaSync extends Context.Service<
  StravaSync,
  {
    // One run of sends (one at a time: a second waits for the first)
    readonly run: Effect.Effect<StravaOutcome>
    // The last run's outcome since the app started
    readonly last: Effect.Effect<StravaOutcome | null>
    // The latest records, newest activity first
    readonly recent: (limit: number) => Effect.Effect<ReadonlyArray<Sent>>
    // Wakes the loop now (after connecting, or "sync now")
    readonly trigger: Effect.Effect<void>
    // Garmin's newest activity, synced now when it is not stored yet and may be due
    readonly watchGarmin: Effect.Effect<void>
    // Every 10 minutes, or when triggered; without a session, or with one Strava refused, it waits
    // for a new one (checked every minute); without the API application, never runs
    readonly loop: Effect.Effect<never>
  }
>()('strava/StravaSync') {
  static readonly layer = Layer.effect(
    StravaSync,
    Effect.gen(function* () {
      const session = yield* StravaSession
      const { sql } = yield* Database
      const garmin = yield* GarminApi
      const garminSync = yield* GarminSync
      const http = yield* HttpClient.HttpClient
      const fs = yield* FileSystem.FileSystem
      const { join } = yield* Path.Path
      const dataDir = yield* Config.String('DATA_DIR')
      const lock = yield* Semaphore.make(1)
      const last = yield* Ref.make<StravaOutcome | null>(null)
      const wake = yield* Queue.sliding<'now'>(1)

      const now = Effect.map(DateTime.now, DateTime.formatIso)
      const recordOf = (id: number) => join(dataDir, DIR, `${id}.json`)

      // The activities recorded, by Garmin id (their files' names), newest first
      const recordedIds = fs.readDirectory(join(dataDir, DIR)).pipe(
        Effect.map(
          flow(
            Arr.filter((file) => /^\d+\.json$/u.test(file)),
            Arr.map((file) => Number(Str.replace(file, '.json', ''))),
            Arr.sortBy(Order.flip(Order.Number))
          )
        ),
        Effect.orElseSucceed((): ReadonlyArray<number> => [])
      )

      const recent = Effect.fnUntraced(function* (limit: number) {
        const records = yield* Effect.forEach(Arr.take(yield* recordedIds, limit), (id) =>
          fs.readFileString(recordOf(id)).pipe(
            Effect.map(decodeSent),
            Effect.orElseSucceed(() => Option.none<Sent>())
          )
        )
        return Arr.getSomes(records)
      })

      const record = (sent: Sent) =>
        encodeSent(sent).pipe(
          Effect.flatMap((content) => writeAtomic(fs, recordOf(sent.activity_id), content)),
          Effect.mapError(
            (error) =>
              new StravaError({
                message: `recording ${sent.activity_id}: ${error.message}`,
                refused: false,
              })
          )
        )

      // The activities due: started since the connection, sport, with a FIT file (a manual one has
      // none to send), not recorded yet, oldest first
      const due = Effect.fnUntraced(function* (saved: Saved) {
        const recorded = new Set(yield* recordedIds)
        const rows = yield* sql<Candidate & { readonly fit_file: string }>`
          SELECT id, name, sport, fit_sub_sport, start_time, day, fit_file FROM activities
          WHERE day >= ${firstDay(saved)} AND fit_file IS NOT NULL ORDER BY start_time`
        return Arr.filter(
          rows,
          (activity) => sendable(activity, saved.connected_at) && !recorded.has(activity.id)
        )
      })

      // A call about an upload and what it says of it; a token refused is refreshed and the call
      // made once more, refused again: logged out
      const ask = Effect.fnUntraced(function* (
        app: StravaApp,
        what: string,
        request: HttpClientRequest.HttpClientRequest
      ) {
        const call = (token: string) =>
          stravaCall(http, what, HttpClientRequest.bearerToken(request, token))
        const token = yield* app.accessToken()
        const answer = yield* call(token).pipe(
          Effect.catchTag('StravaRejected', () =>
            Effect.flatMap(app.accessToken({ rejected: token }), call)
          ),
          Effect.catchTag('StravaRejected', (error) =>
            Effect.fail(
              new StravaLoggedOut({ message: `Strava refused a fresh token: ${error.message}` })
            )
          )
        )
        const verdict = verdictOf(answer)
        if (verdict === null) {
          return yield* new StravaError({
            message: `${what}: not an upload's answer`,
            refused: false,
          })
        }
        return verdict
      })

      // One upload, followed until Strava settles it (or a minute passes)
      const upload = Effect.fnUntraced(function* (
        app: StravaApp,
        activity: Candidate,
        fit: Uint8Array
      ) {
        const form = new FormData()
        form.append('file', new Blob([new Uint8Array(fit)]), `${activity.id}.fit`)
        form.append('data_type', 'fit')
        form.append('external_id', `garmin-${activity.id}`)
        if (activity.name !== null) {
          form.append('name', activity.name)
        }
        let verdict: Verdict = yield* ask(
          app,
          `upload of ${activity.id}`,
          HttpClientRequest.post(UPLOADS_URL).pipe(HttpClientRequest.bodyFormData(form))
        )
        for (let polls = 0; verdict._tag === 'Processing' && polls < POLLS; polls += 1) {
          yield* Effect.sleep(POLL_EVERY)
          const id = verdict.upload_id
          verdict = yield* ask(app, `upload ${id}`, HttpClientRequest.get(`${UPLOADS_URL}/${id}`))
        }
        return verdict
      })

      const send = Effect.fnUntraced(function* (app: StravaApp) {
        const saved = yield* session.load
        if (Option.isNone(saved)) {
          return yield* new StravaLoggedOut({
            message: 'no Strava session: connect Strava on the web app (/garmin)',
          })
        }
        const results: Array<Sent['result']> = []
        for (const activity of yield* due(saved.value)) {
          const fit = yield* Effect.option(fs.readFile(join(dataDir, activity.fit_file)))
          if (Option.isNone(fit)) {
            continue
          }
          const verdict = yield* upload(app, activity, fit.value)
          if (verdict._tag === 'Processing') {
            continue
          }
          const sent = sentOf(activity, verdict, yield* now)
          yield* record(sent)
          results.push(sent.result)
          yield* Effect.logInfo(
            `Strava: activity ${activity.id} (${activity.sport}) ${sent.result}`
          )
        }
        const count = (result: Sent['result']) => Arr.countBy(results, (one) => one === result)
        return {
          sent: count('sent'),
          duplicates: count('duplicate'),
          refused: count('refused'),
        } satisfies Counts
      })

      const failed = (error: string) =>
        Effect.map(now, (at): StravaOutcome => ({ _tag: 'Failed', at, error }))

      // Strava's own failures say why (sync_status and /garmin show it); anything else (SQLite,
      // a bug) is logged and shown without its detail
      const outcomeOf = (
        result: Effect.Effect<Counts, StravaLoggedOut | StravaError | SqlError.SqlError>
      ) =>
        Effect.zipWith(result, now, (counts, at): StravaOutcome => ({
          _tag: 'Sent',
          at,
          ...counts,
        })).pipe(
          Effect.catchTags({
            StravaLoggedOut: (error) =>
              Effect.map(now, (at): StravaOutcome => ({
                _tag: 'LoggedOut',
                at,
                error: error.message,
              })),
            StravaError: (error) => failed(error.message),
          }),
          Effect.catchCause((cause) =>
            Effect.andThen(
              Effect.logError('Strava sends crashed', cause),
              failed('the sends failed: see the logs')
            )
          )
        )

      const run = lock.withPermits(1)(
        Effect.gen(function* () {
          const outcome = yield* Option.match(session.app, {
            onNone: () => failed('Strava is off: set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET'),
            onSome: (app) => outcomeOf(send(app)),
          })
          yield* Ref.set(last, outcome)
          if (outcome._tag !== 'Sent') {
            yield* Effect.logError(`Strava sends failed: ${outcome.error}`)
          }
          return outcome
        }).pipe(Effect.withSpan('StravaSync.run'))
      )

      const stored = (id: number) =>
        Effect.map(
          sql<{ id: number }>`SELECT id FROM activities WHERE id = ${id}`,
          Arr.isReadonlyArrayNonEmpty
        )

      const watchGarmin = Effect.gen(function* () {
        const saved = yield* session.load
        const [sync] = yield* garminSync.recent(1)
        // Nothing to send, or a Garmin session it refused: asked again once a new one syncs
        if (Option.isNone(saved) || sync?.logged_out === true) {
          return
        }
        const list = yield* garmin.json('/activitylist-service/activities/search/activities', {
          start: 0,
          limit: 1,
        })
        const newest = Option.flatMap(decodeActivities(list), Arr.head)
        if (Option.isNone(newest)) {
          return
        }
        const id = newest.value.activityId
        const day = Str.slice(newest.value.startTimeLocal, 0, 10)
        if (day < firstDay(saved.value) || (yield* stored(id))) {
          return
        }
        // A sync under way brings it: waited for rather than followed by a second one, 10 minutes
        // at most (the whole history takes hours)
        if (yield* garminSync.running) {
          yield* garminSync.running.pipe(
            Effect.repeat({ while: (running) => running, schedule: Schedule.spaced('2 seconds') }),
            Effect.timeoutOption('10 minutes')
          )
          return
        }
        yield* Effect.logInfo(`Strava: activity ${id} is new on Garmin, syncing it first`)
        yield* garminSync.run({ since: day })
      }).pipe(
        // No Garmin session: its own loop waits for one, and /garmin says so
        Effect.catchTag('NotLoggedIn', () => Effect.void),
        // What is stored still goes; Garmin's own failures are its syncs' to tell (sync_status)
        Effect.catchCause((cause) =>
          Effect.logWarning('Strava: Garmin not asked for its newest activity', cause)
        ),
        Effect.withSpan('StravaSync.watchGarmin')
      )

      const waitFor = (minutes: number) =>
        Queue.take(wake).pipe(
          Effect.timeoutOrElse({ duration: `${minutes} minutes`, orElse: () => Effect.void })
        )

      const loop = Option.match(session.app, {
        onNone: () => Effect.never,
        onSome: () =>
          Effect.gen(function* () {
            // The session Strava refused (its saved_at), not tried again until a new one
            let refused: string | undefined
            for (;;) {
              const saved = yield* session.load
              if (Option.isNone(saved) || saved.value.saved_at === refused) {
                yield* waitFor(1)
                continue
              }
              yield* watchGarmin
              const outcome = yield* run
              // As saved after the run: a refresh during it may have saved it again
              const after = yield* session.load
              refused =
                outcome._tag === 'LoggedOut'
                  ? Option.getOrUndefined(Option.map(after, (s) => s.saved_at))
                  : undefined
              yield* waitFor(outcome._tag === 'LoggedOut' ? 1 : EVERY_MINUTES)
            }
          }),
      })

      return StravaSync.of({
        run,
        last: Ref.get(last),
        recent,
        trigger: Queue.offer(wake, 'now').pipe(Effect.asVoid),
        watchGarmin,
        loop,
      })
    })
  )

  // The background loop, with the app
  static readonly scheduler = Layer.effectDiscard(
    StravaSync.use((sync) => Effect.forkScoped(sync.loop))
  )
}

// What Strava's redirect to the callback came to, as /garmin says it
export type ConnectResult = 'connected' | 'denied' | 'scope' | 'failed' | 'off'

// The Strava connection as sync_status and /garmin show it
export const stravaStatus = Effect.gen(function* () {
  const session = yield* StravaSession
  const sync = yield* StravaSync
  const saved = Option.getOrNull(yield* session.load)
  return {
    // The API application is set (STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET)
    configured: Option.isSome(session.app),
    athlete_id: saved?.athlete_id ?? null,
    // Activities started since then are sent
    connected_at: saved?.connected_at ?? null,
    saved_at: saved?.saved_at ?? null,
    // Connect's activity types never sent
    kept_off: KEPT_OFF,
    // The last run since the app started
    last: yield* sync.last,
    // The latest activities sent (or found already there, or refused), newest first
    recent: yield* sync.recent(5),
  }
})

// The callback: Strava's code traded for the tokens at once, then the loop woken; the user's
// refusal, an unticked upload right or a failure (logged) as a fixed word, never Strava's own text
export const connectFromCallback = Effect.fn('StravaSync.connectFromCallback')(function* (query: {
  readonly code: string | null
  readonly state: string | null
  readonly scope: string | null
  readonly error: string | null
}) {
  const session = yield* StravaSession
  const sync = yield* StravaSync
  if (Option.isNone(session.app)) {
    return 'off' satisfies ConnectResult
  }
  if (query.error !== null || query.code === null || query.state === null) {
    return 'denied' satisfies ConnectResult
  }
  // Without the upload right, there is nothing to connect for
  if (!grantsUpload(query.scope)) {
    return 'scope' satisfies ConnectResult
  }
  return yield* session.app.value.connect({ code: query.code, state: query.state }).pipe(
    Effect.andThen(sync.trigger),
    Effect.as<ConnectResult>('connected'),
    Effect.catchTag('StravaError', (error) =>
      Effect.as(Effect.logError(`Strava connection failed: ${error.message}`), 'failed' as const)
    )
  )
})
