import { DatabaseSync } from 'node:sqlite'

import * as NodeServices from '@effect/platform-node/NodeServices'
import { describe, expect, it as test } from '@effect/vitest'
import { Array as Arr, Effect, FileSystem, Option, Order, Path, String as Str, pipe } from 'effect'

import { over } from '../test/over.ts'

import { connect, migrationsOf } from './db.ts'

const migrations = migrationsOf('app')

// The app's migrations as drizzle named them, in its own table, before effect/sql
const DRIZZLE = [
  '20261031123614_init',
  '20261031131031_sync_runs',
  '20261123165223_journal_recovery_hours',
  '20261123202752_journal_body',
  '20261124154710_strength_sets',
  '20261124162155_caffeine',
  '20261127130926_meals',
  '20261129230900_strength_log',
]

// The ids and names effect/sql files them under
const MIGRATED = [
  { migration_id: 1, name: 'init' },
  { migration_id: 2, name: 'sync_runs' },
  { migration_id: 3, name: 'journal_recovery_hours' },
  { migration_id: 4, name: 'journal_body' },
  { migration_id: 5, name: 'strength_sets' },
  { migration_id: 6, name: 'caffeine' },
  { migration_id: 7, name: 'meals' },
  { migration_id: 8, name: 'strength_log' },
  { migration_id: 9, name: 'running_dynamics' },
]

const TABLES = [
  'activities',
  'body',
  'caffeine',
  'daily',
  'journal',
  'laps',
  'meals',
  'planned_workouts',
  'raw_files',
  'samples',
  'strength_log',
  'strength_sets',
  'sync_runs',
]

// A SQLite file's path in a fresh directory, removed with the scope
const freshPath = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  return path.join(yield* fs.makeTempDirectoryScoped({ prefix: 'health-db-' }), 'health.db')
})

// The statements of the migration file drizzle named `<timestamp>_<name>`
const statementsOf = Effect.fn(function* (legacyName: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = yield* migrations
  const name = Str.replace(legacyName, /^\d+_/u, '')
  const file = yield* Option.match(
    Arr.findFirst(
      yield* fs.readDirectory(directory),
      (entry) => Str.replace(entry, /^\d+_/u, '') === `${name}.sql`
    ),
    { onNone: () => Effect.die(`No migration ${name}`), onSome: Effect.succeed }
  )
  return pipe(
    yield* fs.readFileString(path.join(directory, file)),
    Str.split('--> statement-breakpoint'),
    Arr.filter((statement) => Str.trim(statement) !== '')
  )
})

// A database as drizzle left it after these migrations, by hand: its own migrations table, each
// one's statements, then `seed`'s rows
const legacy = Effect.fn(function* (path: string, applied: ReadonlyArray<string>, seed: string) {
  const migrated = yield* Effect.forEach(applied, (name) =>
    Effect.map(statementsOf(name), (statements) => ({ name, statements }))
  )
  yield* Effect.acquireUseRelease(
    Effect.sync(() => new DatabaseSync(path)),
    (db) =>
      Effect.sync(() => {
        db.exec(`CREATE TABLE __drizzle_migrations (
          id INTEGER PRIMARY KEY, hash text NOT NULL, created_at numeric, name text, applied_at TEXT)`)
        const record = db.prepare(
          'INSERT INTO __drizzle_migrations (hash, created_at, name, applied_at) VALUES (?, ?, ?, ?)'
        )
        for (const { name, statements } of migrated) {
          for (const statement of statements) {
            db.exec(statement)
          }
          record.run(`hash of ${name}`, 1_793_000_000_000, name, '2026-11-01T08:00:00.000Z')
        }
        db.exec(seed)
      }),
    (db) => Effect.sync(() => db.close())
  )
})

// What a connection finds once the file is migrated: its tables, the migrations filed, the rows
const stateOf = Effect.fn(function* (path: string) {
  const { sql } = yield* connect(path, yield* migrations)
  return {
    tables: Arr.map(
      yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
      (row) => row.name
    ),
    migrated: yield* sql<{
      readonly migration_id: number
      readonly name: string
      readonly created_at: string
    }>`SELECT migration_id, name, created_at FROM effect_sql_migrations ORDER BY migration_id`,
    daily: yield* sql`SELECT day, recovery_time_h, steps FROM daily ORDER BY day`,
    syncRuns: yield* sql`SELECT id, started_at, ok, logged_out, account FROM sync_runs ORDER BY id`,
  }
}, Effect.scoped)

describe('Database.connect', () => {
  test.effect('runs every migration on a fresh file', () =>
    Effect.gen(function* () {
      const path = yield* freshPath
      const state = yield* stateOf(path)
      expect(state.tables).toStrictEqual(
        Arr.sort([...TABLES, 'effect_sql_migrations', 'sqlite_sequence'], Order.String)
      )
      expect(state.migrated).toMatchObject(MIGRATED)
      expect(state.daily).toStrictEqual([])

      // Again: nothing left to run
      expect(yield* stateOf(path)).toStrictEqual(state)
    }).pipe(over(NodeServices.layer))
  )

  test.effect(
    'adopts a database drizzle migrated: only the later migrations run, the rows stay',
    () =>
      Effect.gen(function* () {
        const path = yield* freshPath
        // Before journal_recovery_hours, recovery_time_h held Garmin's minutes
        yield* legacy(
          path,
          DRIZZLE.slice(0, 2),
          `INSERT INTO daily (day, recovery_time_h, steps) VALUES ('2026-10-31', 4886, 8420);
         INSERT INTO sync_runs (started_at, ok, logged_out, account)
           VALUES ('2026-10-31T06:00:00.000Z', 1, 0, 'runner');`
        )

        const state = yield* stateOf(path)
        expect(state.tables).toStrictEqual(
          Arr.sort(
            [...TABLES, '__drizzle_migrations', 'effect_sql_migrations', 'sqlite_sequence'],
            Order.String
          )
        )
        expect(state.migrated).toMatchObject(MIGRATED)
        // The migration that came next turned the minutes into hours, once
        expect(state.daily).toStrictEqual([{ day: '2026-10-31', recovery_time_h: 81, steps: 8420 }])
        expect(state.syncRuns).toStrictEqual([
          {
            id: 1,
            started_at: '2026-10-31T06:00:00.000Z',
            ok: 1,
            logged_out: 0,
            account: 'runner',
          },
        ])

        // Again: adopted already, nothing left to run
        expect(yield* stateOf(path)).toStrictEqual(state)
      }).pipe(over(NodeServices.layer))
  )

  test.effect('runs nothing on a database drizzle migrated to the end', () =>
    Effect.gen(function* () {
      const path = yield* freshPath
      // In hours already: journal_recovery_hours run again would make it 1
      yield* legacy(
        path,
        DRIZZLE,
        `INSERT INTO daily (day, recovery_time_h, steps) VALUES ('2026-11-30', 81, 9000);
         INSERT INTO journal (time, day, text) VALUES ('2026-11-30T07:00:00.000Z', '2026-11-30', 'kept');`
      )

      const state = yield* stateOf(path)
      expect(state.tables).toStrictEqual(
        Arr.sort(
          [...TABLES, '__drizzle_migrations', 'effect_sql_migrations', 'sqlite_sequence'],
          Order.String
        )
      )
      expect(state.migrated).toMatchObject(MIGRATED)
      expect(state.daily).toStrictEqual([{ day: '2026-11-30', recovery_time_h: 81, steps: 9000 }])

      expect(yield* stateOf(path)).toStrictEqual(state)
    }).pipe(over(NodeServices.layer))
  )

  test.effect(
    'forgets the FIT files when the stride’s columns arrive, so the next ingest fills them',
    () =>
      Effect.gen(function* () {
        const path = yield* freshPath
        // A database from before the stride, an activity ingested
        yield* legacy(
          path,
          DRIZZLE,
          `INSERT INTO raw_files (path, size, mtime_ms)
           VALUES ('fit/2026/101.fit', 1, 1), ('connect/activities/2026/101.json', 1, 1);
         INSERT INTO activities (id, sport, start_time, start_local, day, avg_cadence)
           VALUES (101, 'running', '2026-10-31T06:12:40.000Z', '2026-10-31T07:12:40', '2026-10-31', 161);
         INSERT INTO samples (activity_id, t, hr) VALUES (101, 0, 120);`
        )
        const { sql } = yield* connect(path, yield* migrations)
        // The FIT file is new again to the ingest; the rest is as it was
        expect(yield* sql`SELECT path FROM raw_files`).toStrictEqual([
          { path: 'connect/activities/2026/101.json' },
        ])
        expect(yield* sql`SELECT t, hr, step_length_m FROM samples`).toStrictEqual([
          { t: 0, hr: 120, step_length_m: null },
        ])
        expect(
          yield* sql`SELECT id, cadence, ground_contact_ms FROM activity_summary`
        ).toStrictEqual([{ id: 101, cadence: 161, ground_contact_ms: null }])
      }).pipe(Effect.scoped, over(NodeServices.layer))
  )
})
