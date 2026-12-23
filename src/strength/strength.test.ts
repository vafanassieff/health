import { layer } from '@effect/vitest'
import { Array as Arr, Effect, FileSystem, Layer, Path, String as Str } from 'effect'
import { describe, expect, test } from 'vitest'

import { anatomyCatalog, dataDir, testLayer } from '../../test/fixtures.ts'
import { Anatomy } from '../anatomy/anatomy.ts'
import { Storage } from '../ingest.ts'
import { Statuses } from '../morning/statuses.ts'

import { Logbook } from './logbook.ts'
import { DEFAULT_PROGRAM, PROGRAM_PATH } from './program.ts'
import {
  labelFrom,
  proposalOf,
  proposeWeek,
  Strength,
  unknownStructures,
  weekDayOf,
} from './strength.ts'

const PAIN = [{ structure: 'rectus_femoris_r', day: '2026-11-22', pain: 3 }]

const propose = (week: string, change: Partial<Parameters<typeof proposeWeek>[0]> = {}) =>
  proposeWeek({
    program: DEFAULT_PROGRAM,
    week,
    today: '2026-11-24',
    variant: 'gym',
    days: [],
    lastBefore: () => null,
    pains: [],
    labelOf: (id) => id,
    ...change,
  })

describe('the week’s proposal', () => {
  test('follows the programme’s order after the last session named', () => {
    expect(Arr.map(propose('2026-11-30').sessions, (s) => [s.day, s.session])).toStrictEqual([
      ['2026-11-30', 'A'],
      ['2026-12-03', 'B'],
    ])
    expect(
      Arr.map(propose('2026-11-30', { lastBefore: () => 'A' }).sessions, (s) => s.session)
    ).toStrictEqual(['B', 'A'])
  })

  test('carries the pain rule into the session and onto the watch', () => {
    const [first] = propose('2026-11-30', {
      pains: PAIN,
      labelOf: (id) => (id === 'rectus_femoris_r' ? 'droit fémoral, côté droit' : id),
    }).sessions
    expect(Arr.map(first?.pain ?? [], (flag) => flag.exercise_id)).toStrictEqual([
      'split_squat',
      'step_down',
    ])
    expect(first?.workout.description).toContain(
      'Règle des 3/10 (droit fémoral, côté droit 3/10) : Fente bulgare → Fente statique au poids du corps'
    )
  })

  test('places nothing in the recovery week after the marathon', () => {
    const recovery = propose('2027-04-05', { today: '2027-04-01' })
    expect(recovery.placement.slots).toHaveLength(2)
    expect(recovery.sessions).toStrictEqual([])
  })

  test('answers the coach without the plans’ internals', () => {
    const answer = proposalOf(propose('2026-11-30', { variant: 'maison' }))
    expect(answer.sessions[0]).toMatchObject({
      day: '2026-11-30',
      session: 'A',
      phase: 'Base : réapprendre les mouvements',
      workout_name: 'Renfo A - lun 30/11 - Lourd et lent (maison)',
    })
    expect(answer.sessions[0]?.exercises[0]).toMatchObject({
      id: 'split_squat',
      name: 'Fente bulgare, pied arrière sur la chaise',
      sets: 3,
      reps: 12,
    })
  })
})

describe('a day for the scheduler', () => {
  const run = {
    name: "Plan - mar 24/11 - Reprise 25' EF < 150",
    description: null,
    sport: 'running',
    steps: 'interval 25:00 HR 125-150',
    minutes: 30,
    km: null,
  }

  test('warns of a calendar run still to do, not of one a run done replaced', () => {
    expect(weekDayOf('2026-11-24', [], [run], 160, null)).toMatchObject({
      type: 'easy',
      calendar: [run.name],
      strength: false,
    })
    const treadmill = { sport: 'treadmill_running', minutes: 33, km: 4.3, z45_minutes: 0 }
    expect(weekDayOf('2026-11-24', [treadmill], [run], 160, null)).toMatchObject({
      type: 'easy',
      calendar: [],
    })
  })

  test('says what illness or injury covers the day', () => {
    expect(weekDayOf('2026-11-24', [], [run], 160, 'malade ce jour-là')).toMatchObject({
      blocked: 'malade ce jour-là',
    })
  })

  test('judges the runs alone, and marks a strength session done or planned', () => {
    const renfo = { ...run, name: 'Renfo A', sport: 'strength_training', steps: null }
    expect(weekDayOf('2026-11-30', [], [renfo], 160, null)).toMatchObject({
      type: 'rest',
      calendar: ['Renfo A'],
      strength: true,
    })
    expect(
      weekDayOf(
        '2026-11-30',
        [{ sport: 'strength_training', minutes: 50, km: null, z45_minutes: 0 }],
        [],
        160,
        null
      )
    ).toMatchObject({ type: 'rest', strength: true })
  })
})

describe('the live anatomy model', () => {
  test('refuses a programme muscle its catalog lacks, with the closest ids; none without it', () => {
    expect(unknownStructures(DEFAULT_PROGRAM, anatomyCatalog)).toContain(
      'split_squat : vastus_medialis_l inconnu'
    )
    expect(unknownStructures(DEFAULT_PROGRAM, null)).toBeNull()
    const knee = {
      ...DEFAULT_PROGRAM,
      exercises: [
        {
          ...DEFAULT_PROGRAM.exercises[0],
          id: 'split_squat',
          primary: ['vastus_lateralis_l', 'vastus_lateralis_r'],
          secondary: [],
        },
      ],
    }
    expect(unknownStructures(knee as typeof DEFAULT_PROGRAM, anatomyCatalog)).toBeNull()
  })

  test('names a structure in French when it can', () => {
    expect(labelFrom(anatomyCatalog)('vastus_lateralis_r')).toContain('côté droit')
    expect(labelFrom(null)('vastus_lateralis_r')).toBe('vastus_lateralis_r')
  })
})

const TestLayer = testLayer(
  Strength.layer.pipe(
    Layer.provideMerge(Statuses.layer),
    Layer.provideMerge(Logbook.layer),
    Layer.provideMerge(Anatomy.layer),
    Layer.provideMerge(Storage)
  )
)

layer(TestLayer)('the programme’s file', (test) => {
  test.effect('is written indented by two spaces with a final newline, and read back', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const strength = yield* Strength
      yield* strength.setProgram(DEFAULT_PROGRAM)
      const text = yield* fs.readFileString(path.join(yield* dataDir, PROGRAM_PATH))
      const head =
        '{\n  "agreed": "2026-11-24",\n  "sessions_per_week": 2,\n  "min_hours_apart": 48,\n  "pain_rule": {\n    "threshold": 3,\n    "days": 14\n  },\n  "phases": [\n    {\n      "kind": "base",\n'
      const tail = '\n      "maison": null\n    }\n  ]\n}\n'
      expect(Str.slice(text, 0, head.length)).toBe(head)
      expect(Str.slice(text, -tail.length)).toBe(tail)
      expect(yield* strength.program).toStrictEqual({ program: DEFAULT_PROGRAM, saved: true })
    })
  )
})
