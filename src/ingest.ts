import process from 'node:process'

import {
  Array as Arr,
  Config,
  Console,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Record as Rec,
  Schedule,
  Schema,
  String as Str,
  pipe,
} from 'effect'
import { Command, Flag } from 'effect/cli'
import type { SqlError, Statement } from 'effect/sql'

import { caffeineRows } from './caffeine/intake.ts'
import {
  apiActivity,
  apiBody,
  apiDaily,
  exportActivity,
  exportBody,
  exportDaily,
  plannedFromMonths,
} from './connect.ts'
import type { ActivitySummary, BodyRow, CalendarMonth, DailyRow } from './connect.ts'
import { Database } from './db.ts'
import { parseFit } from './fit.ts'
import type { FitActivity } from './fit.ts'
import { decodeNote, NoteBodyJson } from './journal/note.ts'
import { runMain } from './main.ts'
import { mealRows } from './meals/meal.ts'
import { logRows } from './strength/log.ts'
import { connectSets } from './strength/sets.ts'
import type { StrengthSet } from './strength/sets.ts'
import {
  activities,
  body,
  caffeine,
  daily,
  food,
  laps,
  meals,
  plannedWorkouts,
  samples,
  strengthLog,
  strengthSets,
} from './tables.ts'
import type { ActivityRow, RawFileRow, Table } from './tables.ts'
import { SOURCE as WITHINGS, withingsBody } from './withings/measures.ts'
import { foodRows } from './yazio/diary.ts'

// data/ → SQLite. The files are the source of truth (see README.md): each pass reads only those
// whose size or mtime changed since the last, and --rebuild empties the tables and reads them all.
// Order matters where two files fill the same row: the export's wellness first, then Garmin
// Connect's daily files over it (a field neither erases with a null).
//   node src/ingest.ts [--rebuild]

export interface IngestSummary {
  readonly files: number
  readonly activities: number
  readonly days: number
  readonly weighIns: number
  readonly plannedWorkouts: number
  readonly errors: ReadonlyArray<string>
}

type Kind =
  | { readonly kind: 'fit'; readonly id: number }
  | { readonly kind: 'summary'; readonly id: number; readonly exported: boolean }
  | { readonly kind: 'strength'; readonly id: number }
  | { readonly kind: 'daily' }
  | { readonly kind: 'body' }
  | { readonly kind: 'withings' }
  | { readonly kind: 'journal' }
  | { readonly kind: 'caffeine' }
  | { readonly kind: 'meals' }
  | { readonly kind: 'food' }
  | { readonly kind: 'strength_log' }
  | { readonly kind: 'calendar'; readonly month: string }
  | { readonly kind: 'workout'; readonly id: number }
  | { readonly kind: 'export' }

// What a path of data/ holds, from its place (null: not ours, e.g. the sync's partial file)
const classify = (path: string): Kind | null => {
  let match = /^fit\/\d{4}\/(\d+)\.fit$/u.exec(path)
  if (match) {
    return { kind: 'fit', id: Number(match[1]) }
  }
  match = /^connect\/activities\/\d{4}\/(\d+)(\.export)?\.json$/u.exec(path)
  if (match) {
    return { kind: 'summary', id: Number(match[1]), exported: match[2] !== undefined }
  }
  match = /^connect\/strength\/\d{4}\/(\d+)\.json$/u.exec(path)
  if (match) {
    return { kind: 'strength', id: Number(match[1]) }
  }
  if (/^connect\/daily\/\d{4}\/\d{4}-\d{2}-\d{2}\.json$/u.test(path)) {
    return { kind: 'daily' }
  }
  if (/^connect\/body\/\d{4}-\d{2}\.json$/u.test(path)) {
    return { kind: 'body' }
  }
  if (/^withings\/\d{4}-\d{2}\.json$/u.test(path)) {
    return { kind: 'withings' }
  }
  if (/^journal\/\d{4}\/[^/]+\.json$/u.test(path)) {
    return { kind: 'journal' }
  }
  if (/^caffeine\/\d{4}\/[^/]+\.json$/u.test(path)) {
    return { kind: 'caffeine' }
  }
  if (/^meals\/\d{4}\/[^/]+\.json$/u.test(path)) {
    return { kind: 'meals' }
  }
  if (/^yazio\/\d{4}\/\d{4}-\d{2}-\d{2}\.json$/u.test(path)) {
    return { kind: 'food' }
  }
  if (/^strength\/log\/\d{4}\/[^/]+\.json$/u.test(path)) {
    return { kind: 'strength_log' }
  }
  match = /^connect\/calendar\/(\d{4}-\d{2})\.json$/u.exec(path)
  if (match?.[1] !== undefined) {
    return { kind: 'calendar', month: match[1] }
  }
  match = /^connect\/workouts\/(\d+)\.json$/u.exec(path)
  if (match) {
    return { kind: 'workout', id: Number(match[1]) }
  }
  if (/^export\/.+\.json$/u.test(path)) {
    return { kind: 'export' }
  }
  return null
}

// SQLite caps a statement at 32766 bound parameters, and an INSERT binds every column of every row
const MAX_PARAMETERS = 32_766

// A file of data/ that is not JSON
class NotJson extends Schema.TaggedError<NotJson>()('NotJson', {
  message: Schema.String,
}) {}

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))

// A note's body as the journal table keeps it: its JSON text
const encodeBody = Schema.encodeEffect(Schema.fromJsonString(NoteBodyJson))

// The local wall time of an activity: at its FIT file's offset, in Paris for a file without one
const localOf = (fit: FitActivity) =>
  pipe(
    DateTime.makeZonedUnsafe(fit.start_time, {
      timeZone: fit.utc_offset_s === null ? 'Europe/Paris' : fit.utc_offset_s * 1000,
    }),
    DateTime.formatIsoOffset,
    Str.slice(0, 19)
  )

const definedOnly = (row: Record<string, unknown>) =>
  Rec.filter(row, (value) => value !== undefined)

// What an activity cannot do without
type Identity = 'id' | 'sport' | 'start_time' | 'start_local' | 'day'

// Connect's name, type, load, training effect, moving time and gear (computed by Garmin Connect,
// or edited there), the FIT file's where Connect has none
const connectFirst = (fit: FitActivity | null, summary: ActivitySummary | null) => {
  const connect: Partial<ActivitySummary> = summary ?? {}
  const watch: Partial<FitActivity> = fit ?? {}
  return {
    name: connect.name ?? watch.workout_name ?? null,
    sport: connect.sport ?? watch.fit_sport ?? 'unknown',
    moving_s: connect.moving_s ?? watch.moving_s ?? null,
    training_load: connect.training_load ?? watch.training_load ?? null,
    aerobic_te: connect.aerobic_te ?? watch.aerobic_te ?? null,
    anaerobic_te: connect.anaerobic_te ?? watch.anaerobic_te ?? null,
    te_label: connect.te_label ?? null,
    vo2max: connect.vo2max ?? null,
    gear: connect.gear ?? null,
  }
}

// One activity from its FIT file and Connect summary: the FIT file's measures, Connect's own
// fields over them (see connectFirst)
const activityRow = (
  id: number,
  fit: FitActivity | null,
  summary: ActivitySummary | null,
  files: { readonly fit: string | null; readonly summary: string | null },
  updatedAt: string
): (Partial<ActivityRow> & Pick<ActivityRow, Identity>) | null => {
  if (fit === null && summary === null) {
    return null
  }
  const {
    laps: _laps,
    samples: _samples,
    sets: _sets,
    utc_offset_s: _offset,
    ...measures
  } = fit ?? {}
  const startLocal = summary?.start_local ?? (fit === null ? null : localOf(fit))
  const startTime = fit?.start_time ?? summary?.start_time
  if (startLocal === null || startTime === undefined) {
    return null
  }
  const fromFit = definedOnly(Rec.filter<string, unknown>(measures, (value) => value !== null))
  return {
    ...definedOnly({ ...summary }),
    ...fromFit,
    id,
    ...connectFirst(fit, summary),
    start_time: startTime,
    start_local: startLocal,
    day: Str.slice(startLocal, 0, 10),
    fit_file: files.fit,
    summary_file: files.summary,
    updated_at: updatedAt,
  }
}

// A file of data/ ours, as a pass finds it
interface Listed {
  readonly path: string
  readonly size: number
  readonly mtime_ms: number
  readonly kind: Kind | null
}

// A pass over data/: every file, those whose size or mtime changed since the last pass, what the
// last pass knew, and how a file is filed as read (with what is wrong with it)
interface Pass {
  readonly files: ReadonlyArray<Listed>
  readonly changed: ReadonlyArray<Listed>
  readonly known: ReadonlyMap<string, Pick<RawFileRow, 'path' | 'size' | 'mtime_ms'>>
  readonly done: (file: Listed, error: string | null) => Effect.Effect<void, SqlError.SqlError>
}

const ofKind = (files: ReadonlyArray<Listed>, kind: Kind['kind']) =>
  Arr.filter(files, (file) => file.kind?.kind === kind)

// An activity's files: its FIT file, its summary (the API's, the export's), its exercise sets
interface ActivityFiles {
  readonly fit?: string
  readonly summary?: string
  readonly exported?: string
  readonly strength?: string
}

const activityFiles = (files: ReadonlyArray<Listed>) => {
  const byId = new Map<number, ActivityFiles>()
  for (const file of files) {
    const kind = file.kind
    if (kind?.kind === 'fit') {
      byId.set(kind.id, { ...byId.get(kind.id), fit: file.path })
    }
    if (kind?.kind === 'strength') {
      byId.set(kind.id, { ...byId.get(kind.id), strength: file.path })
    }
    if (kind?.kind === 'summary') {
      byId.set(kind.id, {
        ...byId.get(kind.id),
        [kind.exported ? 'exported' : 'summary']: file.path,
      })
    }
  }
  return byId
}

// What is wrong with an activity's exercise sets
const setsError = (sets: ReadonlyArray<StrengthSet> | null, filed: boolean) => {
  if (sets === null) {
    return 'not exercise sets'
  }
  return filed ? null : 'exercise sets of no activity'
}

export class Ingest extends Context.Service<
  Ingest,
  {
    readonly run: (options?: {
      readonly rebuild?: boolean
    }) => Effect.Effect<IngestSummary, SqlError.SqlError>
  }
>()('health/Ingest') {
  static readonly layer = Layer.effect(
    Ingest,
    Effect.gen(function* () {
      const { sql, transaction } = yield* Database
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dataDir = yield* Config.String('DATA_DIR')

      // INSERT INTO a table, a statement per chunk of rows: every column of the table is written,
      // NULL where a row does not give it (so a column with a default has to be given), and a key
      // of a row the table does not have is left out. `onConflict` is its ON CONFLICT clause.
      // Unprepared: a statement per number of rows would fill the connection's statement cache.
      const insert = <Row>(
        table: Table<Row>,
        rows: ReadonlyArray<Partial<Row>>,
        onConflict: Statement.Fragment = sql.literal('')
      ) =>
        Effect.forEach(
          Arr.chunksOf(rows, Math.floor(MAX_PARAMETERS / table.columns.length)),
          (chunk) =>
            sql`INSERT INTO ${sql(table.name)} ${sql.insert(
              Arr.map(chunk, (row) =>
                Rec.fromEntries(Arr.map(table.columns, (column) => [column, row[column]]))
              )
            )} ${onConflict}`.unprepared,
          { discard: true }
        )

      // ON CONFLICT DO UPDATE SET: every column but the key takes the new value unless it is null
      const coalesceAll = <Row>(table: Table<Row>, key: keyof Row & string) =>
        sql.csv(
          pipe(
            table.columns,
            Arr.filter((column) => column !== key),
            Arr.map(
              (column) =>
                sql`${sql(column)} = coalesce(excluded.${sql(column)}, ${sql(table.name)}.${sql(column)})`
            )
          )
        )

      // ON CONFLICT DO UPDATE SET: every column but the key takes the new value
      const excludedAll = <Row>(table: Table<Row>, key: keyof Row & string) =>
        sql.csv(
          pipe(
            table.columns,
            Arr.filter((column) => column !== key),
            Arr.map((column) => sql`${sql(column)} = excluded.${sql(column)}`)
          )
        )

      const readBytes = (file: string) => fs.readFile(path.join(dataDir, file))
      const readJson = (file: string) =>
        fs.readFileString(path.join(dataDir, file)).pipe(
          Effect.flatMap(decodeJson),
          Effect.catchTag('SchemaError', (error) =>
            Effect.fail(new NotJson({ message: `${file}: ${error.message}` }))
          )
        )

      // Every file of data/ ours, with its size and mtime
      const list = Effect.gen(function* () {
        const exists = yield* fs.exists(dataDir)
        if (!exists) {
          return []
        }
        const found = yield* fs.readDirectory(dataDir, { recursive: true })
        return yield* Effect.forEach(
          pipe(
            found,
            Arr.map((file) => Str.replaceAll(file, '\\', '/')),
            Arr.filter((file) => classify(file) !== null)
          ),
          (file) =>
            fs.stat(path.join(dataDir, file)).pipe(
              Effect.map((info): Listed => ({
                path: file,
                size: Number(info.size),
                mtime_ms: Option.match(info.mtime, {
                  onNone: () => 0,
                  onSome: (d) => d.getTime(),
                }),
                kind: classify(file),
              }))
            )
        )
      }).pipe(Effect.orDie)

      const now = Effect.map(DateTime.now, DateTime.formatIso)

      const empty = transaction(
        Effect.forEach(
          [
            'strength_sets',
            'samples',
            'laps',
            'activities',
            'daily',
            'body',
            'planned_workouts',
            'journal',
            'caffeine',
            'meals',
            'food',
            'strength_log',
            'raw_files',
          ],
          (table) => sql`DELETE FROM ${sql(table)}`,
          { discard: true }
        )
      )

      const upsertDaily = Effect.fnUntraced(function* (rows: ReadonlyArray<DailyRow>) {
        if (rows.length === 0) {
          return
        }
        const updatedAt = yield* now
        yield* transaction(
          insert(
            daily,
            Arr.map(rows, (row) => Object.assign(row, { updated_at: updatedAt })),
            sql`ON CONFLICT (day) DO UPDATE SET ${coalesceAll(daily, 'day')}`
          )
        )
      })
      const upsertBody = (rows: ReadonlyArray<BodyRow>) =>
        rows.length === 0
          ? Effect.void
          : transaction(
              insert(
                body,
                rows,
                // A Withings row stays: it wins a weigh-in both have, whatever the order
                sql`ON CONFLICT (time) DO UPDATE SET ${coalesceAll(body, 'time')}
                    WHERE body.source IS NULL OR body.source <> ${WITHINGS}`
              )
            )

      // The export's wellness files: their days and their weigh-ins
      const readExports = Effect.fnUntraced(function* (pass: Pass) {
        let days = 0
        let weighIns = 0
        for (const file of ofKind(pass.changed, 'export')) {
          const outcome = yield* readJson(file.path).pipe(
            Effect.map((json) => ({ days: exportDaily(json), weighIns: exportBody(json) })),
            Effect.result
          )
          if (outcome._tag === 'Failure') {
            yield* pass.done(file, outcome.failure.message)
            continue
          }
          yield* upsertDaily(outcome.success.days)
          yield* upsertBody(outcome.success.weighIns)
          days += outcome.success.days.length
          weighIns += outcome.success.weighIns.length
          yield* pass.done(file, null)
        }
        return { days, weighIns }
      })

      // Connect's days: how many were read
      const readDays = Effect.fnUntraced(function* (pass: Pass) {
        let days = 0
        for (const file of ofKind(pass.changed, 'daily')) {
          const json = yield* readJson(file.path).pipe(Effect.option)
          const row = Option.isSome(json) ? apiDaily(json.value) : null
          if (row !== null) {
            yield* upsertDaily([row])
            days += 1
          }
          yield* pass.done(file, row === null ? 'not a daily file' : null)
        }
        return days
      })

      // Garmin's months of weigh-ins: how many were read
      const readBody = Effect.fnUntraced(function* (pass: Pass) {
        let weighIns = 0
        for (const file of ofKind(pass.changed, 'body')) {
          const json = yield* readJson(file.path).pipe(Effect.option)
          const month = Option.isSome(json) ? apiBody(json.value) : null
          if (month !== null) {
            yield* transaction(
              Effect.gen(function* () {
                // Garmin's rows only: Withings' have their own files
                yield* sql`
                  DELETE FROM body WHERE day >= ${month.start} AND day <= ${month.end}
                    AND (source IS NULL OR source <> ${WITHINGS})`
                yield* insert(body, month.rows, sql`ON CONFLICT DO NOTHING`)
              })
            )
            weighIns += month.rows.length
          }
          yield* pass.done(file, month === null ? 'not a body composition file' : null)
        }
        return weighIns
      })

      // Withings' months: their rows replace the month's Withings rows, and win over a Garmin
      // row of the same instant (the same weigh-in, copied to Garmin by another app)
      const readWithings = Effect.fnUntraced(function* (pass: Pass) {
        let weighIns = 0
        for (const file of ofKind(pass.changed, 'withings')) {
          const json = yield* readJson(file.path).pipe(Effect.option)
          const month = Option.isSome(json) ? withingsBody(json.value) : null
          if (month !== null) {
            yield* transaction(
              Effect.gen(function* () {
                yield* sql`
                  DELETE FROM body WHERE day >= ${month.start} AND day <= ${month.end}
                    AND source = ${WITHINGS}`
                yield* insert(
                  body,
                  month.rows,
                  sql`ON CONFLICT (time) DO UPDATE SET ${excludedAll(body, 'time')}`
                )
              })
            )
            weighIns += month.rows.length
          }
          yield* pass.done(file, month === null ? 'not a Withings month' : null)
        }
        return weighIns
      })

      const readJournal = Effect.fnUntraced(function* (pass: Pass) {
        for (const file of ofKind(pass.changed, 'journal')) {
          const json = yield* readJson(file.path).pipe(Effect.option)
          const note = Option.flatMap(json, decodeNote)
          if (Option.isSome(note)) {
            const { time, day, text, body: pinned } = note.value
            const pinnedJson = pinned === undefined ? null : yield* Effect.orDie(encodeBody(pinned))
            yield* transaction(sql`
              INSERT INTO journal (time, day, text, body)
              VALUES (${time}, ${day}, ${text}, ${pinnedJson})
              ON CONFLICT (time) DO UPDATE SET day = excluded.day, text = excluded.text,
                body = excluded.body`)
          }
          yield* pass.done(file, Option.isNone(note) ? 'not a journal note' : null)
        }
      })

      // A table of files of their own (caffeine, meals: a row each; food: a day's entries;
      // strength_log: a session's sets): rebuilt from every file of its kind once one of them
      // changed or went (a deleted file's rows go with it, and its path leaves raw_files)
      const rebuildFiled = Effect.fnUntraced(function* <Row>(
        pass: Pass,
        table: Table<Row>,
        rowsOf: (
          read: ReadonlyArray<{ readonly path: string; readonly json: Option.Option<unknown> }>
        ) => {
          readonly rows: ReadonlyArray<Row>
          readonly errors: ReadonlyMap<string, string>
        }
      ) {
        // The table is named as its files' kind
        const kind = table.name
        const filed = Arr.filter(pass.files, (f) => f.kind?.kind === kind)
        const onDisk = new Set(Arr.map(filed, (file) => file.path))
        const gone = Arr.filter(
          [...pass.known.keys()],
          (file) => classify(file)?.kind === kind && !onDisk.has(file)
        )
        const touched = Arr.filter(pass.changed, (f) => f.kind?.kind === kind)
        if (touched.length === 0 && gone.length === 0) {
          return
        }
        const read = yield* Effect.forEach(filed, (file) =>
          Effect.map(readJson(file.path).pipe(Effect.option), (json) => ({
            path: file.path,
            json,
          }))
        )
        const { rows, errors: refused } = rowsOf(read)
        yield* transaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM ${sql(table.name)}`
            yield* insert(table, rows)
            if (gone.length > 0) {
              yield* sql`DELETE FROM raw_files WHERE path IN ${sql.in(gone)}`
            }
          })
        )
        for (const file of touched) {
          yield* pass.done(file, refused.get(file.path) ?? null)
        }
      })

      // An activity's summary and its file: the API's, else the export's
      const readSummary = Effect.fnUntraced(function* (files: ActivityFiles) {
        const file = files.summary ?? files.exported ?? null
        if (file === null) {
          return { file, summary: null }
        }
        const json = yield* readJson(file).pipe(Effect.option)
        const read = file === files.summary ? apiActivity : exportActivity
        return { file, summary: Option.getOrNull(Option.flatMap(json, read)) }
      })

      // A strength session's sets as Connect has them (what the user corrected there): null
      // without its file, or when it is not one
      const readSets = Effect.fnUntraced(function* (file: string | undefined) {
        if (file === undefined) {
          return null
        }
        const json = yield* readJson(file).pipe(Effect.option)
        return Option.isNone(json) ? null : connectSets(json.value)
      })

      // One activity, rebuilt from its FIT file, its summary and its exercise sets: whether it
      // was filed
      const readActivity = Effect.fnUntraced(function* (
        pass: Pass,
        id: number,
        files: ActivityFiles
      ) {
        const fitOutcome =
          files.fit === undefined
            ? null
            : yield* readBytes(files.fit).pipe(Effect.flatMap(parseFit), Effect.result)
        const fit = fitOutcome?._tag === 'Success' ? fitOutcome.success : null
        const { file: summaryFile, summary } = yield* readSummary(files)
        const row = activityRow(
          id,
          fit,
          summary,
          {
            fit: fit === null ? null : (files.fit ?? null),
            summary: summary === null ? null : summaryFile,
          },
          yield* now
        )
        // Connect's sets, else the FIT's
        const fromConnect = yield* readSets(files.strength)
        const sets: Array<StrengthSet & { readonly source: string }> =
          fromConnect !== null && fromConnect.length > 0
            ? Arr.map(fromConnect, (set) => ({ ...set, source: 'connect' }))
            : Arr.map(fit?.sets ?? [], (set) => ({ ...set, source: 'fit' }))
        if (row !== null) {
          yield* transaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM strength_sets WHERE activity_id = ${id}`
              yield* sql`DELETE FROM samples WHERE activity_id = ${id}`
              yield* sql`DELETE FROM laps WHERE activity_id = ${id}`
              yield* sql`DELETE FROM activities WHERE id = ${id}`
              yield* insert(activities, [row])
              yield* insert(
                strengthSets,
                Arr.map(sets, (set) => ({ ...set, activity_id: id }))
              )
              yield* insert(
                laps,
                Arr.map(fit?.laps ?? [], (lap) => ({ ...lap, activity_id: id }))
              )
              yield* insert(
                samples,
                Arr.map(fit?.samples ?? [], (sample) => Object.assign(sample, { activity_id: id }))
              )
            })
          )
        }
        for (const file of pass.changed) {
          if (file.path === files.fit) {
            yield* pass.done(
              file,
              fitOutcome?._tag === 'Failure' ? fitOutcome.failure.message : null
            )
          } else if (file.path === files.summary || file.path === files.exported) {
            const used = file.path === summaryFile
            yield* pass.done(file, used && summary === null ? 'not an activity summary' : null)
          } else if (file.path === files.strength) {
            yield* pass.done(file, setsError(fromConnect, row !== null))
          }
        }
        return row !== null
      })

      // Activities: each one touched by a changed FIT file, summary or exercise sets, rebuilt
      // from all of them. How many were filed
      const readActivities = Effect.fnUntraced(function* (pass: Pass) {
        const byId = activityFiles(pass.files)
        const touched = new Set(
          Arr.flatMap(pass.changed, (file) =>
            file.kind?.kind === 'fit' ||
            file.kind?.kind === 'summary' ||
            file.kind?.kind === 'strength'
              ? [file.kind.id]
              : []
          )
        )
        let count = 0
        for (const id of touched) {
          yield* Effect.yieldNow
          const filed = yield* readActivity(pass, id, byId.get(id) ?? {})
          if (filed) {
            count += 1
          }
        }
        return count
      })

      // The calendar: rebuilt from every month's file once one of them or a workout changed. How
      // many workouts are planned
      const readCalendar = Effect.fnUntraced(function* (pass: Pass) {
        const planning = (file: Listed) =>
          file.kind?.kind === 'calendar' || file.kind?.kind === 'workout'
        if (!Arr.some(pass.changed, planning)) {
          return 0
        }
        const workouts = new Map<number, unknown>()
        for (const file of pass.files) {
          if (file.kind?.kind !== 'workout') {
            continue
          }
          const json = yield* readJson(file.path).pipe(Effect.option)
          if (Option.isSome(json)) {
            workouts.set(file.kind.id, json.value)
          }
        }
        const months: Array<CalendarMonth> = []
        for (const file of pass.files) {
          if (file.kind?.kind !== 'calendar') {
            continue
          }
          const json = yield* readJson(file.path).pipe(Effect.option)
          if (Option.isSome(json)) {
            months.push({ month: file.kind.month, json: json.value })
          }
        }
        const rows = plannedFromMonths(months, (id) => workouts.get(id))
        yield* transaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM planned_workouts`
            yield* insert(plannedWorkouts, rows)
          })
        )
        for (const file of Arr.filter(pass.changed, planning)) {
          yield* pass.done(file, null)
        }
        return rows.length
      })

      const run = Effect.fn('Ingest.run')(function* (options?: { readonly rebuild?: boolean }) {
        if (options?.rebuild === true) {
          yield* empty
        }
        const files = yield* list
        const known = new Map(
          Arr.map(
            yield* sql<
              Pick<RawFileRow, 'path' | 'size' | 'mtime_ms'>
            >`SELECT path, size, mtime_ms FROM raw_files`,
            (row) => [row.path, row]
          )
        )
        const changed = Arr.filter(files, (file) => {
          const seen = known.get(file.path)
          return seen === undefined || seen.size !== file.size || seen.mtime_ms !== file.mtime_ms
        })
        const errors: Array<string> = []
        const done = Effect.fnUntraced(function* (file: Listed, error: string | null) {
          if (error !== null) {
            errors.push(`${file.path}: ${error}`)
          }
          yield* transaction(sql`
            INSERT INTO raw_files (path, size, mtime_ms, error)
            VALUES (${file.path}, ${file.size}, ${file.mtime_ms}, ${error})
            ON CONFLICT (path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms,
              error = excluded.error, ingested_at = ${yield* now}`)
        })
        const pass: Pass = { files, changed, known, done }

        // The export's wellness, then Connect's days over it
        const exported = yield* readExports(pass)
        const days = yield* readDays(pass)
        const garmin = yield* readBody(pass)
        const withings = yield* readWithings(pass)
        yield* readJournal(pass)
        yield* rebuildFiled(pass, caffeine, caffeineRows)
        yield* rebuildFiled(pass, meals, mealRows)
        yield* rebuildFiled(pass, food, foodRows)
        yield* rebuildFiled(pass, strengthLog, logRows)
        const activityCount = yield* readActivities(pass)
        const planned = yield* readCalendar(pass)

        return {
          files: changed.length,
          activities: activityCount,
          days: exported.days + days,
          weighIns: exported.weighIns + garmin + withings,
          plannedWorkouts: planned,
          errors,
        }
      })

      return Ingest.of({ run })
    })
  )

  // Every 5 minutes: what landed in data/ since (a backfill)
  static readonly scheduler = Layer.effectDiscard(
    Effect.gen(function* () {
      const ingest = yield* Ingest
      yield* ingest.run().pipe(
        Effect.tap((summary) =>
          summary.files === 0 ? Effect.void : Effect.logInfo(describe(summary))
        ),
        Effect.tap((summary) =>
          summary.errors.length === 0
            ? Effect.void
            : Effect.logWarning(Arr.join(summary.errors, '\n'))
        ),
        Effect.catchCause((cause) => Effect.logError('ingest failed', cause)),
        Effect.repeat(Schedule.spaced('5 minutes')),
        Effect.forkScoped
      )
    })
  )
}

// SQLite (DATABASE_PATH, migrated) and the ingest of data/ (DATA_DIR) into it: what the CLIs that
// write data/ need, and what the rest of the app (app.ts) sits on
export const Storage = Ingest.layer.pipe(Layer.provideMerge(Database.layer))

export const describe = (summary: IngestSummary) =>
  `${summary.files} file(s): ${summary.activities} activities, ${summary.days} days, ${summary.weighIns} weigh-ins, ${summary.plannedWorkouts} planned workouts${summary.errors.length === 0 ? '' : `, ${summary.errors.length} error(s)`}`

const ingest = Command.make(
  'ingest',
  {
    rebuild: Flag.Boolean('rebuild').pipe(
      Flag.withDescription('Empty the tables and read every file of data/ again'),
      Flag.withDefault(false)
    ),
  },
  Effect.fn(function* ({ rebuild }) {
    const summary = yield* Ingest.use((service) => service.run({ rebuild }))
    yield* Console.log(describe(summary))
    for (const error of summary.errors) {
      yield* Console.error(error)
    }
    if (summary.errors.length > 0) {
      process.exitCode = 1
    }
  })
).pipe(Command.withDescription('Ingest the files of DATA_DIR into DATABASE_PATH'))

if (import.meta.main) {
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- the entry point
  ingest.pipe(Command.run({ version: '1.0.0' }), Effect.provide(Storage), runMain)
}
