import { Array as Arr, Option, Record as Rec, Schema, String as Str } from 'effect'
import { describe, expect, test } from 'vitest'

import { fold } from '../words.ts'

import { isAnimated } from './demos.ts'
import { HOME, moveLibrary, movekitUrl, sessionVideo } from './library.ts'
import type { LibraryQuery } from './library.ts'
import movekit from './movekit.json' with { type: 'json' }
import { DEFAULT_PROGRAM } from './program.ts'
import { libraryOf } from './strength.ts'
import { isStudioMove } from './studio-moves.ts'

const ask = (query: Partial<LibraryQuery>) =>
  moveLibrary({ muscle: null, equipment: null, text: null, ...query })
const movesOf = (query: Partial<LibraryQuery>) => ask(query).found?.moves ?? []
const slugs = (query: Partial<LibraryQuery>) => Arr.map(movesOf(query), (move) => move.slug)
const everyMove = Arr.flatMap(Rec.keys(movekit.muscles), (muscle) => movesOf({ muscle }))
const bySlug = new Map(Arr.map(movekit.exercises, (exercise) => [exercise.slug, exercise]))
const json = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown))
const countOf = (choices: ReturnType<typeof ask>['muscles'], id: string) =>
  Arr.flatMap(choices, (choice) => (choice.id === id ? [choice.count] : []))

describe('the library', () => {
  test('lists nothing until something is asked, but counts each muscle', () => {
    const { total, found, muscles, home } = ask({})
    expect({ total, found }).toStrictEqual({ total: 697, found: null })
    expect(muscles).toContainEqual({ id: 'glutes', label: 'Fessiers', count: 153 })
    expect(home).toStrictEqual({ id: HOME, label: 'À la maison, avec une chaise', count: 124 })
    expect(ask({ text: ' … ' }).found).toBeNull()
  })

  test('names everything in French: a muscle, an equipment or a level without a label is a hole', () => {
    expect(new Set(Arr.map(everyMove, (move) => move.slug)).size).toBe(697)
    for (const move of everyMove) {
      for (const label of [...move.muscles, ...move.secondary, ...move.equipment, move.level]) {
        expect(label, move.slug).toMatch(/^\p{Lu}/u)
      }
      expect(move.how.length, move.slug).toBeGreaterThan(20)
    }
  })

  test('finds by muscle and equipment together, each count being what its choice would leave', () => {
    const both = ask({ muscle: 'calves', equipment: 'dumbbell' }).found
    expect(both?.moves.length).toBeGreaterThan(0)
    expect(both?.count).toBe(both?.moves.length)
    for (const move of both?.moves ?? []) {
      expect(bySlug.get(move.slug)?.muscles).toContain('calves')
      expect(bySlug.get(move.slug)?.equipment).toContain('dumbbell')
    }
    expect(countOf(ask({ muscle: 'calves' }).equipment, 'dumbbell')).toStrictEqual([both?.count])
    expect(countOf(ask({ equipment: 'dumbbell' }).muscles, 'calves')).toStrictEqual([both?.count])
  })

  test('keeps at home what a chair, a wall, a towel and the floor are enough for', () => {
    const home = slugs({ equipment: HOME })
    expect(home).toContain('wall-sit')
    expect(home).toContain('push-up')
    // A bench, a box, a band
    expect(home).not.toContain('bench-dips')
    expect(home).not.toContain('single-leg-step-down')
    expect(home).not.toContain('pallof-press')
    expect(ask({ muscle: 'calves' }).home.count).toBe(
      slugs({ muscle: 'calves', equipment: HOME }).length
    )
  })

  test('finds words without their accents, in French or in English, the names first', () => {
    expect(slugs({ text: 'developpe couche' })).toContain('barbell-bench-press')
    expect(slugs({ text: 'Développé couché' })).toStrictEqual(slugs({ text: 'developpe couche' }))
    expect(slugs({ text: 'bench press barbell' })).toContain('barbell-bench-press')
    expect(ask({ text: 'zzz' }).found).toStrictEqual({ count: 0, moves: [] })
    expect(slugs({ text: 'pompe' })[0]).toBe('push-up')
    // Those named so, then those that only work the calves
    const named = Arr.map(movesOf({ text: 'mollets' }), (move) =>
      Str.includes(fold(move.name), 'mollets')
    )
    const names = Arr.countBy(named, (isNamed) => isNamed)
    expect(names).toBeGreaterThan(0)
    expect(names).toBeLessThan(named.length)
    expect(Arr.every(Arr.take(named, names), (isNamed) => isNamed)).toBe(true)
  })

  test('answers an unknown muscle or equipment with nothing', () => {
    const nothing = { count: 0, moves: [] }
    expect(ask({ muscle: 'constructor' }).found).toStrictEqual(nothing)
    expect(ask({ equipment: '__proto__' }).found).toStrictEqual(nothing)
  })

  test('lists any muscle and any equipment whole', () => {
    const { muscles, home, equipment } = ask({})
    for (const { id, count } of muscles) {
      expect(slugs({ muscle: id }), id).toHaveLength(count)
    }
    for (const { id, count } of [home, ...equipment]) {
      expect(slugs({ equipment: id }), id).toHaveLength(count)
    }
  })
})

describe('what shows an exercise', () => {
  test('is a demonstration the app has, on an exercise the library has', () => {
    const shown = new Map(
      Arr.flatMap(everyMove, ({ slug, demo }) => (demo === null ? [] : [[slug, demo] as const]))
    )
    expect(shown.size).toBe(80)
    for (const [slug, { key, move, note }] of shown) {
      expect(key === null ? move !== null && isStudioMove(move) : isAnimated(key), slug).toBe(true)
      // The same movement: nothing to say of what differs
      expect(note, slug).toBeNull()
    }
  })

  test('never takes a video or a still of MoveKit’s, which its licence keeps out', () => {
    const text = Option.getOrElse(json(movekit), () => '')
    expect(text).toContain('MoveKit exercise database')
    expect(text).not.toMatch(/previews\.movekit|\.mp4|\.webp/u)
    for (const move of everyMove) {
      expect(move.url).toBe(movekitUrl(move.slug))
    }
  })

  test('sends a session’s exercise to the page of an exercise the library has', () => {
    const videos = Arr.flatMap(libraryOf(DEFAULT_PROGRAM, '2026-12-10'), (entry) =>
      entry.video === null ? [] : [entry.video]
    )
    expect(videos).toContain(movekitUrl('copenhagen-plank'))
    expect(videos).toHaveLength(25)
    const pages = new Set(Arr.map(movekit.exercises, (exercise) => movekitUrl(exercise.slug)))
    expect(Arr.filter(videos, (url) => !pages.has(url))).toStrictEqual([])
    expect(sessionVideo('constructor')).toBeNull()
  })
})
