import { expect, layer } from '@effect/vitest'
import {
  Effect,
  Exit,
  FileSystem,
  Layer,
  Order,
  Path,
  Schema,
  String as Str,
  Array as Arr,
} from 'effect'

import { anatomyCatalog, dataDir, put, rows, sql, testLayer } from '../../test/fixtures.ts'
import { Anatomy } from '../anatomy/anatomy.ts'
import type { Instant } from '../caffeine/intake.ts'
import { Storage } from '../ingest.ts'

import { Journal } from './log.ts'

const TestLayer = testLayer(
  Journal.layer.pipe(Layer.provideMerge(Anatomy.layer), Layer.provideMerge(Storage))
)

const files = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.join(yield* dataDir, 'journal', '1970')
  return (yield* fs.exists(directory))
    ? Arr.sort(yield* fs.readDirectory(directory), Order.String)
    : []
})
const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

// The test clock: frozen at 1970-01-01T00:00:00Z
layer(TestLayer)('Journal', (test) => {
  test.effect('writes each note to its own file, then ingests it', () =>
    Effect.gen(function* () {
      const journal = yield* Journal
      // A day or a text the schema refuses: nothing written
      for (const note of [
        { day: '23/11', text: 'Genou' },
        { text: '' },
        { text: Str.repeat('x', 2001) },
      ]) {
        expect(Exit.isFailure(yield* journal.log(note).pipe(Effect.exit))).toBe(true)
      }
      expect(yield* files).toStrictEqual([])

      const first = yield* journal.log({ text: 'Pointes au milieu du quadri' })
      expect(first).toStrictEqual({
        time: '1970-01-01T00:00:00.000Z',
        day: '1970-01-01',
        text: 'Pointes au milieu du quadri',
      })
      // The same millisecond: the next one, never over the first
      const second = yield* journal.log({ day: '1969-12-31', text: 'Ampoule' })
      expect(second.time).toBe('1970-01-01T00:00:00.001Z')
      expect(yield* files).toStrictEqual([
        '1970-01-01T00-00-00.000Z.json',
        '1970-01-01T00-00-00.001Z.json',
      ])
      expect(yield* rows(sql`SELECT time, day, text FROM journal ORDER BY time`)).toStrictEqual([
        first,
        second,
      ])
    })
  )

  test.effect('writes a pinned pain the anatomy model takes, refuses one it does not', () =>
    Effect.gen(function* () {
      const journal = yield* Journal
      const body = {
        structure: 'vastus_lateralis_r',
        side: 'right',
        point: [-0.12, 0.62, 0.03],
        pain: 6,
        kind: 'vive',
        when: ['descente'],
      } as const
      const refused = (note: Parameters<typeof journal.log>[0]) =>
        journal.log(note).pipe(
          Effect.flip,
          Effect.map((error) => [error._tag, error.message])
        )
      const before = yield* files

      // Without the model: any id the schema takes, but never a point off the model
      const blind = yield* journal.log({ text: 'Sans modèle', body: { ...body, structure: 'x' } })
      expect(blind.body?.structure).toBe('x')
      expect(
        yield* refused({ text: 'Loin', body: { ...body, point: [1.9, 1.9, 1.9] } })
      ).toStrictEqual(['BodyRefused', 'The point [1.9,1.9,1.9] is outside the anatomy model.'])

      // With it: a known structure on its side
      yield* put('anatomy/structures.json', anatomyCatalog)
      const saved = yield* journal.log({ day: '1970-01-01', text: 'Quadri', body })
      expect(saved).toStrictEqual({
        time: expect.any(String),
        day: '1970-01-01',
        text: 'Quadri',
        body,
      })
      expect(yield* rows(sql`SELECT body FROM journal WHERE time = ${saved.time}`)).toStrictEqual([
        { body: yield* toJson(body) },
      ])
      expect(
        yield* refused({ text: 'Typo', body: { ...body, structure: 'vastus_lateralis_right' } })
      ).toStrictEqual([
        'BodyRefused',
        'Unknown structure "vastus_lateralis_right"; closest: vastus_lateralis_r, vastus_lateralis_proximal_tendon_r, vastus_lateralis_l.',
      ])
      expect(yield* refused({ text: 'Côté', body: { ...body, side: 'left' } })).toStrictEqual([
        'BodyRefused',
        'vastus_lateralis_r is on the right side, not left.',
      ])

      // A model there but unreadable: no pain is checked against it, so none is written
      yield* put('anatomy/structures.json', '{"vastus_lateralis_r": {}')
      expect((yield* refused({ text: 'Cassé', body }))[0]).toBe('BodyRefused')
      // A note without a body does not need the model
      yield* journal.log({ text: 'Bien dormi' })
      expect((yield* files).length).toBe(before.length + 3)
    })
  )

  test.effect('deletes a note by its time: its file, then its row', () =>
    Effect.gen(function* () {
      const journal = yield* Journal
      const saved = yield* journal.log({ day: '1970-01-01', text: 'Douleur notée par erreur' })
      const time = saved.time as Instant
      const file = `${Str.replaceAll(time, ':', '-')}.json`
      expect(yield* files).toContain(file)
      expect(yield* journal.remove(time)).toStrictEqual(saved)
      expect(yield* files).not.toContain(file)
      expect(yield* rows(sql`SELECT time FROM journal WHERE time = ${time}`)).toStrictEqual([])
      expect(yield* journal.remove(time).pipe(Effect.flip)).toMatchObject({
        _tag: 'NoteNotFound',
        message: `No note at ${time}.`,
      })
    })
  )

  test.effect('never writes two notes at once over each other', () =>
    Effect.gen(function* () {
      const journal = yield* Journal
      const notes = yield* Effect.all(
        [journal.log({ text: Str.repeat('x', 2000) }), journal.log({ text: 'b' })],
        { concurrency: 'unbounded' }
      )
      expect(new Set(Arr.map(notes, (note) => note.time)).size).toBe(2)
      expect(yield* files).toStrictEqual(
        expect.arrayContaining(
          Arr.map(notes, (note) => `${Str.replaceAll(note.time, ':', '-')}.json`)
        )
      )
    })
  )
})
