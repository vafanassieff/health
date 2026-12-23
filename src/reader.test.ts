import { expect, layer } from '@effect/vitest'
import { Array as Arr, Effect, Fiber, FileSystem, Layer, Order, Path } from 'effect'

import { rows, sql, testLayer } from '../test/fixtures.ts'

import { capRows } from './api/public.ts'
import { Database } from './db.ts'
import { Reader } from './reader.ts'

const withTimeout = (reader: typeof Reader.layer) =>
  testLayer(reader.pipe(Layer.provideMerge(Database.layer)))

// SQLite's message, as the MCP returns it
const failure = (statement: string) =>
  Effect.gen(function* () {
    const reader = yield* Reader
    return (yield* Effect.flip(reader.query(statement))).message
  })

const dailyCount = rows(sql`SELECT count(*) AS count FROM daily`)

// The directory of the database
const directory = Effect.gen(function* () {
  const database = yield* Database
  const path = yield* Path.Path
  return path.dirname(database.path)
})

// Only the database and its WAL files, whatever the queries tried
const files = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  return Arr.sort(yield* fs.readDirectory(yield* directory), Order.String)
})

const denied = /not authorized|authorization denied|readonly/u

layer(withTimeout(Reader.layer), { excludeTestServices: true })('Reader', (test) => {
  test.effect('reads tables and views, one statement at a time', () =>
    Effect.gen(function* () {
      const reader = yield* Reader
      expect(yield* reader.query('SELECT count(*) AS n FROM activity_summary')).toStrictEqual({
        rows: [{ n: 0 }],
        total: 1,
      })
      expect((yield* reader.query('PRAGMA table_info(samples)')).total).toBe(10)
      expect(yield* failure('SELECT 1; SELECT 2')).toBe('Only one statement per query.')
      expect(yield* failure('SELECT 1; DELETE FROM daily')).toBe('Only one statement per query.')
      expect((yield* reader.query('SELECT 1 AS one; -- done\n;')).rows).toStrictEqual([{ one: 1 }])
    })
  )

  test.effect('cannot write, open a transaction, change a pragma or touch other files', () =>
    Effect.gen(function* () {
      const before = yield* files
      const beside = yield* directory
      for (const statement of [
        `INSERT INTO daily (day) VALUES ('2026-01-01')`,
        `UPDATE activities SET name = 'x'`,
        'DELETE FROM samples',
        'DROP TABLE samples',
        'CREATE TEMP TABLE notes (a)',
        'BEGIN',
        'PRAGMA query_only = OFF',
        'PRAGMA foreign_keys = OFF',
        `ATTACH '${beside}/other.db' AS other`,
        `VACUUM INTO '${beside}/copy.db'`,
        `SELECT load_extension('/tmp/evil')`,
      ]) {
        expect(yield* failure(statement), statement).toMatch(denied)
      }
      expect(yield* dailyCount).toStrictEqual([{ count: 0 }])
      expect(yield* files).toStrictEqual(before)
    })
  )

  test.effect('caps the rows, counting them all', () =>
    Effect.gen(function* () {
      const reader = yield* Reader
      const capped = capRows(
        yield* reader.query(
          'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001) SELECT i FROM n'
        )
      )
      expect(capped.note).toBe('Truncated to 5000 of 5001 rows. Aggregate or add a LIMIT.')
      expect(capped.rows).toHaveLength(5000)
    })
  )

  test.effect('refuses a huge value or a huge answer', () =>
    Effect.gen(function* () {
      expect(yield* failure('SELECT zeroblob(100000000) AS b')).toMatch(/too big/u)
      expect(
        yield* failure(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20)
           SELECT hex(zeroblob(1000000)) AS h FROM n`
        )
      ).toBe('The result is over 16 MB: select fewer rows or columns.')
    })
  )

  test.effect('lists the tables and views', () =>
    Effect.gen(function* () {
      const reader = yield* Reader
      const columns = yield* reader.columns
      expect([...new Set(Arr.map(columns, (column) => column.table_name))]).toStrictEqual([
        'activities',
        'activity_summary',
        'body',
        'caffeine',
        'daily',
        'food',
        'journal',
        'laps',
        'meals',
        'planned_workouts',
        'raw_files',
        'samples',
        'strength_log',
        'strength_sets',
        'sync_runs',
        'weekly',
      ])
    })
  )
})

layer(withTimeout(Reader.layerWithTimeout('1 second')), { excludeTestServices: true })(
  'Reader, past its timeout',
  (test) => {
    test.effect('kills the query, without blocking the app', () =>
      Effect.gen(function* () {
        const reader = yield* Reader
        const runaway = yield* Effect.forkChild(
          failure(
            'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n'
          )
        )
        expect(yield* dailyCount).toStrictEqual([{ count: 0 }])
        expect(yield* Fiber.join(runaway)).toBe('Query cancelled after 1s.')
        expect((yield* reader.query('SELECT 1 AS one')).rows).toStrictEqual([{ one: 1 }])
      })
    )
  }
)
