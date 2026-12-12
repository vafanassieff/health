import {
  Context,
  DateTime,
  Effect,
  Layer,
  Number as Num,
  Option,
  Order,
  Result,
  Schema,
  String as Str,
  Array as Arr,
  pipe,
} from 'effect'
import type { SqlError } from 'effect/sql'

import { parisToday } from '../days.ts'
import { Database } from '../db.ts'

import { GarminApi } from './api.ts'
import type { ApiFailure, WriteMethod } from './api.ts'
import { GarminSync } from './sync.ts'
import { buildWorkout } from './workout-builder.ts'
import type { WorkoutInput } from './workout-builder.ts'

// The workouts on the user's watch: Garmin Connect's workout library and its calendar, written
// through the app's own session (create, schedule, move, unschedule, delete). Each write is checked
// first (a delete or a move names the exact workout or calendar entry, read back from Garmin; a
// day to schedule on is never past, and holds no other workout unless allowed: with two, the watch
// stops offering the run), can be a dry run (the exact requests, nothing sent), and is followed by
// a refresh of the calendar months it touched: planned_workouts then reads back what the watch
// will get.

export class WorkoutError extends Schema.TaggedError<WorkoutError>()('WorkoutError', {
  message: Schema.String,
}) {}

// A request a write sends (or would, in a dry run)
export interface WriteRequest {
  readonly method: WriteMethod
  readonly path: string
  readonly body?: unknown
}

// A calendar entry as planned_workouts holds it: `id` is what unschedule_workout takes
interface CalendarEntry {
  readonly id: number
  readonly day: string
  readonly workout_id: number | null
  readonly name: string
  readonly steps: string | null
}

export interface LibraryWorkout {
  readonly workout_id: number
  readonly name: string
  readonly sport: string | null
  readonly estimated_minutes: number | null
  readonly created: string | null
  readonly updated: string | null
}

const WORKOUT = '/workout-service/workout'
const SCHEDULE = '/workout-service/schedule'
const LIBRARY_PAGE = 100
const LIBRARY_MAX = 1000
const MAX_DATES = 120

const Id = Schema.Finite.check(Schema.isInt(), Schema.isGreaterThan(0))
const Created = Schema.Struct({ workoutId: Id })
const Scheduled = Schema.Struct({
  workoutScheduleId: Schema.optional(Schema.NullOr(Schema.Finite)),
})
const Workout = Schema.Struct({
  workoutId: Id,
  workoutName: Schema.String,
  sportType: Schema.optional(Schema.NullOr(Schema.Struct({ sportTypeKey: Schema.String }))),
  estimatedDurationInSecs: Schema.optional(Schema.NullOr(Schema.Finite)),
  createdDate: Schema.optional(Schema.NullOr(Schema.String)),
  updateDate: Schema.optional(Schema.NullOr(Schema.String)),
})
const CalendarItem = Schema.Struct({
  id: Schema.Finite,
  itemType: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  date: Schema.String,
  workoutId: Schema.optional(Schema.NullOr(Schema.Finite)),
})
const Calendar = Schema.Struct({ calendarItems: Schema.Array(Schema.Unknown) })
const decode =
  <S extends Schema.Decoder<unknown>>(schema: S) =>
  (value: unknown) =>
    Option.getOrUndefined(Schema.decodeUnknownOption(schema)(value))

// A real day, YYYY-MM-DD: not 2026-02-30 (another day once parsed) nor 2026-13-01 (no date)
const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
  Option.exists(
    DateTime.make(`${value}T00:00:00Z`),
    (date) => DateTime.formatIsoDateUtc(date) === value
  )

const failed = (error: ApiFailure | SqlError.SqlError) =>
  new WorkoutError({
    message: error._tag === 'SqlError' ? 'the database failed' : error.message,
  })

export class GarminWorkouts extends Context.Service<
  GarminWorkouts,
  {
    // A new workout, scheduled on `schedule`'s days (none: only in the library)
    readonly create: (
      input: WorkoutInput,
      options: {
        readonly schedule?: ReadonlyArray<string> | undefined
        readonly dry_run?: boolean | undefined
        readonly allow_duplicate_name?: boolean | undefined
        readonly allow_shared_days?: boolean | undefined
      }
    ) => Effect.Effect<unknown, WorkoutError>
    // New workouts, each on its days, all or none: every one builds, no name is in the library
    // already, every day is free (one workout each), all checked before the first is sent
    readonly createAll: (
      batch: ReadonlyArray<{
        readonly input: WorkoutInput
        readonly schedule: ReadonlyArray<string>
      }>,
      options: { readonly allow_shared_days?: boolean | undefined }
    ) => Effect.Effect<ReadonlyArray<unknown>, WorkoutError>
    // A workout of the library on one more day
    readonly schedule: (options: {
      readonly workout_id: number
      readonly date: string
      readonly dry_run?: boolean | undefined
      readonly allow_shared_days?: boolean | undefined
    }) => Effect.Effect<unknown, WorkoutError>
    // One calendar entry moved to another day: its id, day and name must match, as unschedule's
    readonly move: (options: {
      readonly schedule_id: number
      readonly name: string
      readonly from: string
      readonly to: string
      readonly dry_run?: boolean | undefined
      readonly allow_shared_days?: boolean | undefined
    }) => Effect.Effect<unknown, WorkoutError>
    // Refuses a past day, or one that holds a workout in Garmin's calendar unless allowed (the
    // calendar as last synced when Garmin's cannot be read, and the refusal says so)
    readonly checkFree: (
      days: ReadonlyArray<string>,
      options: { readonly allow_shared_days?: boolean | undefined }
    ) => Effect.Effect<void, WorkoutError>
    // One calendar entry removed (the workout stays in the library): its id, day and name must match
    readonly unschedule: (options: {
      readonly schedule_id: number
      readonly date: string
      readonly name: string
      readonly dry_run?: boolean | undefined
    }) => Effect.Effect<unknown, WorkoutError>
    // One workout deleted from the library, its calendar entries with it: its id and name must match
    readonly remove: (options: {
      readonly workout_id: number
      readonly name: string
      readonly dry_run?: boolean | undefined
    }) => Effect.Effect<unknown, WorkoutError>
    // The library, newest first
    readonly library: (options: {
      readonly name_contains?: string | undefined
      readonly limit?: number | undefined
    }) => Effect.Effect<ReadonlyArray<LibraryWorkout>, WorkoutError>
  }
>()('health/GarminWorkouts') {
  static readonly layer = Layer.effect(
    GarminWorkouts,
    Effect.gen(function* () {
      const api = yield* GarminApi
      const sync = yield* GarminSync
      const { sql } = yield* Database

      const send = ({ method, path, body }: WriteRequest) =>
        api.write(method, path, body).pipe(Effect.mapError(failed))

      // The calendar entries, as planned_workouts holds them
      const entries = sql`SELECT id, day, workout_id, name, steps FROM planned_workouts`

      // The calendar entries of a workout
      const entriesOf = (workoutId: number) =>
        sql<CalendarEntry>`${entries} WHERE workout_id = ${workoutId} ORDER BY day`.pipe(
          Effect.mapError(failed)
        )

      const entriesOn = (day: string) =>
        sql<CalendarEntry>`${entries} WHERE day = ${day}`.pipe(Effect.mapError(failed))

      // The calendar months of these days fetched again, into planned_workouts
      const refresh = (days: ReadonlyArray<string>) =>
        days.length === 0
          ? Effect.void
          : sync
              .refreshCalendar(Arr.map(days, (day) => Str.slice(day, 0, 7)))
              .pipe(Effect.mapError(failed))

      const workoutById = (id: number) =>
        api.json(`${WORKOUT}/${id}`).pipe(
          Effect.mapError((error) =>
            error._tag === 'GarminError' && (error.status === 404 || error.status === 403)
              ? new WorkoutError({ message: `No workout ${id} in the library.` })
              : failed(error)
          ),
          Effect.flatMap((json) => {
            const workout = decode(Workout)(json)
            return workout === undefined
              ? Effect.fail(new WorkoutError({ message: `No workout ${id} in the library.` }))
              : Effect.succeed(workout)
          })
        )

      const library = Effect.fn('GarminWorkouts.library')(function* (options: {
        readonly name_contains?: string | undefined
        readonly limit?: number | undefined
      }) {
        const all: Array<LibraryWorkout> = []
        for (let start = 0; start < LIBRARY_MAX; start += LIBRARY_PAGE) {
          const page = yield* api
            .json('/workout-service/workouts', { start, limit: LIBRARY_PAGE })
            .pipe(Effect.mapError(failed))
          const items = Arr.isArray(page) ? page : []
          for (const item of items) {
            const workout = decode(Workout)(item)
            if (workout === undefined) {
              continue
            }
            all.push({
              workout_id: workout.workoutId,
              name: workout.workoutName,
              sport: workout.sportType?.sportTypeKey ?? null,
              estimated_minutes:
                typeof workout.estimatedDurationInSecs === 'number'
                  ? Math.round(workout.estimatedDurationInSecs / 60)
                  : null,
              created: workout.createdDate ?? null,
              updated: workout.updateDate ?? null,
            })
          }
          if (items.length < LIBRARY_PAGE) {
            break
          }
        }
        const needle =
          options.name_contains === undefined ? undefined : Str.toLowerCase(options.name_contains)
        const limit = Num.clamp(Math.trunc(options.limit ?? 100), {
          minimum: 1,
          maximum: LIBRARY_MAX,
        })
        return pipe(
          all,
          Arr.filter(
            (workout) =>
              needle === undefined || pipe(workout.name, Str.toLowerCase, Str.includes(needle))
          ),
          Arr.take(limit)
        )
      })

      const checkDays = (days: ReadonlyArray<string>) => {
        const bad = Arr.filter(days, (day) => !isDay(day))
        if (bad.length > 0) {
          return Effect.fail(
            new WorkoutError({ message: `Not dates (YYYY-MM-DD): ${Arr.join(bad, ', ')}` })
          )
        }
        if (days.length > MAX_DATES) {
          return Effect.fail(new WorkoutError({ message: `${MAX_DATES} dates at most per call.` }))
        }
        return Effect.succeed(pipe(days, Arr.dedupe, Arr.sortBy(Order.String)))
      }

      // The workouts of these days in Garmin's calendar now (a month's grid shows its neighbours'
      // weeks too: each item is kept once, on its own day)
      const calendarOn = Effect.fnUntraced(function* (days: ReadonlyArray<string>) {
        const wanted = new Set(days)
        const byId = new Map<number, typeof CalendarItem.Type>()
        for (const month of new Set(Arr.map(days, (day) => Str.slice(day, 0, 7)))) {
          const calendar = decode(Calendar)(
            yield* api
              .json(
                `/calendar-service/year/${Str.slice(month, 0, 4)}/month/${Number(Str.slice(month, 5, 7)) - 1}`
              )
              .pipe(Effect.mapError(failed))
          )
          for (const raw of calendar?.calendarItems ?? []) {
            const item = decode(CalendarItem)(raw)
            if (item?.itemType === 'workout' && wanted.has(Str.slice(item.date, 0, 10))) {
              byId.set(item.id, item)
            }
          }
        }
        return [...byId.values()]
      })

      const named = (items: ReadonlyArray<typeof CalendarItem.Type>) =>
        pipe(
          items,
          Arr.map((item) => `${item.id} "${item.title ?? ''}"`),
          Arr.join(', ')
        )

      const checkFree = Effect.fn('GarminWorkouts.checkFree')(function* (
        days: ReadonlyArray<string>,
        options: { readonly allow_shared_days?: boolean | undefined }
      ) {
        const today = yield* parisToday
        const past = Arr.filter(days, (day) => day < today)
        if (past.length > 0) {
          return yield* new WorkoutError({
            message: `Past dates (today is ${today} in Paris): ${Arr.join(past, ', ')}. Nothing sent.`,
          })
        }
        if (options.allow_shared_days === true || days.length === 0) {
          return
        }
        const refuse = (
          items: ReadonlyArray<{ readonly day: string; readonly entry: string }>,
          source: string
        ) => {
          const shared = Arr.flatMap(days, (day) => {
            const there = Arr.filter(items, (item) => item.day === day)
            return there.length === 0
              ? []
              : [
                  `${day} (${pipe(
                    there,
                    Arr.map((item) => item.entry),
                    Arr.join(', ')
                  )})`,
                ]
          })
          return shared.length === 0
            ? Effect.void
            : Effect.fail(
                new WorkoutError({
                  message: `Nothing sent: a workout is already scheduled on ${Arr.join(shared, ' ; ')}${source}. At most one scheduled workout a day: with two, the watch stops offering the run. Move or unschedule it first, or pass allow_shared_days.`,
                })
              )
        }
        // Garmin's calendar now is the truth: an entry added there since the last sync counts, one
        // removed there no longer does. The calendar as last synced only when Garmin cannot say
        const live = yield* calendarOn(days).pipe(Effect.result)
        if (Result.isSuccess(live)) {
          return yield* refuse(
            Arr.map(live.success, (item) => ({
              day: Str.slice(item.date, 0, 10),
              entry: named([item]),
            })),
            ''
          )
        }
        const stored = yield* sql<CalendarEntry>`${entries} WHERE day IN ${sql.in(days)}`.pipe(
          Effect.mapError(failed)
        )
        yield* refuse(
          Arr.map(stored, (row) => ({ day: row.day, entry: `${row.id} "${row.name}"` })),
          ` in the calendar as last synced: Garmin's calendar could not be read (${live.failure.message})`
        )
      })

      // A calendar entry as Garmin's calendar has it now, named exactly: its id on its day, its name
      const entryNamed = Effect.fnUntraced(function* (options: {
        readonly schedule_id: number
        readonly date: string
        readonly name: string
        readonly refused: string
      }) {
        const { date } = options
        const that = yield* calendarOn([date])
        const entry = Option.getOrUndefined(
          Arr.findFirst(that, (item) => item.id === options.schedule_id)
        )
        if (entry === undefined) {
          return yield* new WorkoutError({
            message: `No calendar entry ${options.schedule_id} on ${date}. The workouts that day: ${that.length === 0 ? 'none' : named(that)}.`,
          })
        }
        if ((entry.title ?? '') !== options.name) {
          return yield* new WorkoutError({
            message: `Calendar entry ${entry.id} on ${date} is "${entry.title ?? ''}", not "${options.name}": ${options.refused}.`,
          })
        }
        return entry
      })

      const create = Effect.fn('GarminWorkouts.create')(function* (
        input: WorkoutInput,
        options: {
          readonly schedule?: ReadonlyArray<string> | undefined
          readonly dry_run?: boolean | undefined
          readonly allow_duplicate_name?: boolean | undefined
          readonly allow_shared_days?: boolean | undefined
        }
      ) {
        const built = buildWorkout(input)
        if (!built.ok) {
          return yield* new WorkoutError({
            message: `The workout is invalid:\n${Arr.join(built.errors, '\n')}`,
          })
        }
        const days = yield* checkDays(options.schedule ?? [])
        yield* checkFree(days, options)
        const name = built.payload.workoutName
        if (options.allow_duplicate_name !== true) {
          const same = Arr.filter(yield* library({}), (workout) => workout.name === name)
          if (same.length > 0) {
            return yield* new WorkoutError({
              message: `A workout named "${name}" is already in the library (${pipe(
                same,
                Arr.map((workout) => String(workout.workout_id)),
                Arr.join(', ')
              )}): schedule it, delete it first, or pass allow_duplicate_name.`,
            })
          }
        }
        const upload: WriteRequest = { method: 'POST', path: WORKOUT, body: built.payload }
        if (options.dry_run === true) {
          return {
            dry_run: true,
            name,
            steps: built.steps,
            requests: [
              upload,
              ...Arr.map(days, (date): WriteRequest => ({
                method: 'POST',
                path: `${SCHEDULE}/<workoutId>`,
                body: { date },
              })),
            ],
          }
        }
        const created = decode(Created)(yield* send(upload))
        if (created === undefined) {
          return yield* new WorkoutError({
            message: 'Garmin answered the upload without a workoutId.',
          })
        }
        const id = created.workoutId
        const scheduled: Array<{ date: string; schedule_id: number | null }> = []
        for (const date of days) {
          const answer = yield* send({
            method: 'POST',
            path: `${SCHEDULE}/${id}`,
            body: { date },
          }).pipe(
            Effect.mapError(
              (error) =>
                new WorkoutError({
                  message: `Workout ${id} "${name}" was created${
                    scheduled.length > 0
                      ? ` and scheduled on ${pipe(
                          scheduled,
                          Arr.map((entry) => entry.date),
                          Arr.join(', ')
                        )}`
                      : ''
                  }, but scheduling it on ${date} failed: ${error.message}`,
                })
            )
          )
          scheduled.push({
            date,
            schedule_id: decode(Scheduled)(answer)?.workoutScheduleId ?? null,
          })
        }
        yield* refresh(days)
        return {
          workout_id: id,
          name,
          steps: built.steps,
          scheduled,
          planned: yield* entriesOf(id),
        }
      })

      const createAll = Effect.fn('GarminWorkouts.createAll')(function* (
        batch: ReadonlyArray<{
          readonly input: WorkoutInput
          readonly schedule: ReadonlyArray<string>
        }>,
        options: { readonly allow_shared_days?: boolean | undefined }
      ) {
        const names: Array<string> = []
        for (const { input } of batch) {
          const built = buildWorkout(input)
          if (!built.ok) {
            return yield* new WorkoutError({
              message: `Nothing sent: "${input.name}" is invalid: ${Arr.join(built.errors, '; ')}`,
            })
          }
          names.push(built.payload.workoutName)
        }
        const all = Arr.flatMap(batch, (item) => item.schedule)
        const days = yield* checkDays(all)
        const twice = Arr.filter(
          days,
          (day) => Arr.filter(all, (other) => other === day).length > 1
        )
        if (twice.length > 0 && options.allow_shared_days !== true) {
          return yield* new WorkoutError({
            message: `Nothing sent: two of these workouts on ${Arr.join(twice, ', ')}. At most one scheduled workout a day: with two, the watch stops offering the run. Pass allow_shared_days.`,
          })
        }
        yield* checkFree(days, options)
        const taken = Arr.filter(yield* library({}), (workout) => Arr.contains(names, workout.name))
        if (taken.length > 0) {
          return yield* new WorkoutError({
            message: `Nothing sent: the library already has ${pipe(
              taken,
              Arr.map((workout) => `"${workout.name}" (${workout.workout_id})`),
              Arr.join(', ')
            )}. Delete it first (delete_workout), or schedule it (schedule_workout).`,
          })
        }
        return yield* Effect.forEach(batch, ({ input, schedule: on }) =>
          create(input, { schedule: on, ...options })
        )
      })

      const schedule = Effect.fn('GarminWorkouts.schedule')(function* (options: {
        readonly workout_id: number
        readonly date: string
        readonly dry_run?: boolean | undefined
        readonly allow_shared_days?: boolean | undefined
      }) {
        const [date = ''] = yield* checkDays([options.date])
        yield* checkFree([date], options)
        const workout = yield* workoutById(options.workout_id)
        const request: WriteRequest = {
          method: 'POST',
          path: `${SCHEDULE}/${workout.workoutId}`,
          body: { date },
        }
        if (options.dry_run === true) {
          return {
            dry_run: true,
            workout_id: workout.workoutId,
            name: workout.workoutName,
            requests: [request],
          }
        }
        const answer = yield* send(request)
        yield* refresh([date])
        return {
          workout_id: workout.workoutId,
          name: workout.workoutName,
          date,
          schedule_id: decode(Scheduled)(answer)?.workoutScheduleId ?? null,
          planned_that_day: yield* entriesOn(date),
        }
      })

      const unschedule = Effect.fn('GarminWorkouts.unschedule')(function* (options: {
        readonly schedule_id: number
        readonly date: string
        readonly name: string
        readonly dry_run?: boolean | undefined
      }) {
        const [date = ''] = yield* checkDays([options.date])
        const entry = yield* entryNamed({ ...options, date, refused: 'nothing removed' })
        const request: WriteRequest = { method: 'DELETE', path: `${SCHEDULE}/${entry.id}` }
        const removed = {
          schedule_id: entry.id,
          date,
          name: entry.title ?? '',
          workout_id: entry.workoutId ?? null,
        }
        if (options.dry_run === true) {
          return { dry_run: true, unschedule: removed, requests: [request] }
        }
        yield* send(request)
        yield* refresh([date])
        return { unscheduled: removed, planned_that_day: yield* entriesOn(date) }
      })

      const move = Effect.fn('GarminWorkouts.move')(function* (options: {
        readonly schedule_id: number
        readonly name: string
        readonly from: string
        readonly to: string
        readonly dry_run?: boolean | undefined
        readonly allow_shared_days?: boolean | undefined
      }) {
        const [from = ''] = yield* checkDays([options.from])
        const [to = ''] = yield* checkDays([options.to])
        if (from === to) {
          return yield* new WorkoutError({ message: `Already on ${to}: nothing to move.` })
        }
        const entry = yield* entryNamed({ ...options, date: from, refused: 'nothing moved' })
        const workoutId = entry.workoutId ?? null
        if (workoutId === null) {
          return yield* new WorkoutError({
            message: `Calendar entry ${entry.id} on ${from} names no workout to schedule again: nothing moved.`,
          })
        }
        yield* checkFree([to], options)
        // Scheduled on its new day first: a failure in between leaves two entries, never none
        const add: WriteRequest = {
          method: 'POST',
          path: `${SCHEDULE}/${workoutId}`,
          body: { date: to },
        }
        const drop: WriteRequest = { method: 'DELETE', path: `${SCHEDULE}/${entry.id}` }
        const moving = {
          schedule_id: entry.id,
          workout_id: workoutId,
          name: entry.title ?? '',
          from,
          to,
        }
        if (options.dry_run === true) {
          return { dry_run: true, move: moving, requests: [add, drop] }
        }
        const answer = yield* send(add)
        const scheduleId = decode(Scheduled)(answer)?.workoutScheduleId ?? null
        yield* send(drop).pipe(
          Effect.mapError(
            (error) =>
              new WorkoutError({
                message: `Workout ${workoutId} "${moving.name}" was scheduled on ${to}${scheduleId === null ? '' : ` (entry ${scheduleId})`}, but removing entry ${entry.id} on ${from} failed: ${error.message}. Remove it with unschedule_workout.`,
              })
          )
        )
        yield* refresh([from, to])
        return {
          moved: { ...moving, new_schedule_id: scheduleId },
          planned_from: yield* entriesOn(from),
          planned_to: yield* entriesOn(to),
        }
      })

      const remove = Effect.fn('GarminWorkouts.remove')(function* (options: {
        readonly workout_id: number
        readonly name: string
        readonly dry_run?: boolean | undefined
      }) {
        const workout = yield* workoutById(options.workout_id)
        if (workout.workoutName !== options.name) {
          return yield* new WorkoutError({
            message: `Workout ${workout.workoutId} is "${workout.workoutName}", not "${options.name}": nothing deleted.`,
          })
        }
        // Its calendar entries go with it (the synced months: planned_workouts)
        const entries = yield* entriesOf(workout.workoutId)
        const request: WriteRequest = { method: 'DELETE', path: `${WORKOUT}/${workout.workoutId}` }
        const deleted = { workout_id: workout.workoutId, name: workout.workoutName }
        if (options.dry_run === true) {
          return {
            dry_run: true,
            delete: deleted,
            calendar_entries_going_with_it: entries,
            requests: [request],
          }
        }
        yield* send(request)
        yield* refresh(Arr.map(entries, (entry) => entry.day))
        return {
          deleted,
          calendar_entries_removed: entries,
          still_planned: yield* entriesOf(workout.workoutId),
        }
      })

      return GarminWorkouts.of({
        create,
        createAll,
        schedule,
        move,
        unschedule,
        remove,
        library,
        checkFree,
      })
    })
  )
}
