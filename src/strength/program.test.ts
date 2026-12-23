import * as NodeServices from '@effect/platform-node/NodeServices'
import { layer } from '@effect/vitest'
import {
  Array as Arr,
  Config,
  Effect,
  FileSystem,
  Option,
  Order,
  Record as Rec,
  Result,
  Schema,
  String as Str,
  pipe,
} from 'effect'
import { describe, expect, test } from 'vitest'

import { buildWorkout, EXERCISES } from '../garmin/workout-builder.ts'
import { dayType } from '../nutrition/day-type.ts'

import {
  DEFAULT_PROGRAM,
  nextSession,
  phaseOn,
  sessionPlan,
  StrengthProgramJson,
  placeOf,
} from './program.ts'
import type { SessionPlan, StrengthProgram } from './program.ts'
import { MODEL_MUSCLES_AND_TENDONS } from './structures.ts'
import { strengthWorkout, workoutName } from './workout.ts'

const decode = Schema.decodeUnknownResult(StrengthProgramJson)
const refusal = (program: unknown) =>
  Result.match(decode(program), { onSuccess: () => null, onFailure: (error) => error.message })

// The anatomy model's catalog, as much as the snapshot reads of it, and where it is when given
const decodeCatalog = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Struct({ kind: Schema.String })))
)
const structuresPath = Effect.runSync(Config.option(Config.String('ANATOMY_STRUCTURES')))

const exerciseOf = (plan: SessionPlan | null, id: string) =>
  Option.getOrUndefined(Arr.findFirst(plan?.exercises ?? [], (exercise) => exercise.id === id))

const withExercise = (change: Partial<StrengthProgram['exercises'][number]>) => ({
  ...DEFAULT_PROGRAM,
  exercises: Arr.map(DEFAULT_PROGRAM.exercises, (exercise, index) =>
    index === 0 ? { ...exercise, ...change } : exercise
  ),
})

describe('the programme', () => {
  test('holds together: its default decodes, every muscle a structure of the model', () => {
    expect(Result.getOrThrow(decode(DEFAULT_PROGRAM))).toStrictEqual(DEFAULT_PROGRAM)
    const ids = new Set<string>(MODEL_MUSCLES_AND_TENDONS)
    for (const exercise of DEFAULT_PROGRAM.exercises) {
      for (const id of [...exercise.primary, ...exercise.secondary]) {
        expect(ids).toContain(id)
      }
    }
  })

  test('refuses a muscle the anatomy model does not have', () => {
    expect(refusal(withExercise({ primary: ['quadriceps_r'] }))).toContain(
      'quadriceps_r : pas un muscle ni un tendon du modèle anatomique'
    )
    expect(refusal(withExercise({ secondary: ['rectus_femoris_x'] }))).toContain('rectus_femoris_x')
    expect(refusal(withExercise({ primary: [] }))).not.toBeNull()
  })

  test('names Garmin catalog entries only, exact or closest', () => {
    const keys = new Set(Arr.map(EXERCISES, (entry) => `${entry.category}/${entry.exercise}`))
    for (const exercise of DEFAULT_PROGRAM.exercises) {
      expect(keys).toContain(`${exercise.garmin.category}/${exercise.garmin.exercise_name}`)
      if (exercise.maison !== null) {
        expect(keys).toContain(
          `${exercise.maison.garmin.category}/${exercise.maison.garmin.exercise_name}`
        )
      }
    }
    // The catalog has no step-down, Copenhagen plank, Nordic curl, Pallof press nor pogo hop
    expect(
      pipe(
        DEFAULT_PROGRAM.exercises,
        Arr.filter((e) => e.garmin.match === 'closest'),
        Arr.map((e) => e.id)
      )
    ).toStrictEqual(['step_down', 'copenhagen_plank', 'nordic_curl', 'pallof_press', 'pogo_hops'])
    expect(
      refusal(
        withExercise({
          garmin: { category: 'LUNGE', exercise_name: 'NOT_AN_EXERCISE', match: 'exact' },
        })
      )
    ).toContain('LUNGE/NOT_AN_EXERCISE : pas dans le catalogue Garmin')
  })

  test('refuses a dose of both reps and seconds, or of neither', () => {
    expect(refusal(withExercise({ dose: { sets: 3, reps: 8, seconds: 20, load: 'x' } }))).toContain(
      'exactement un de reps ou seconds'
    )
    expect(refusal(withExercise({ dose: { sets: 3, load: 'x' } }))).toContain('exactement un')
  })

  test('refuses overlapping phases, a twice-defined exercise, an unknown one in a session', () => {
    const [base, build] = DEFAULT_PROGRAM.phases
    expect(refusal({ ...DEFAULT_PROGRAM, phases: [build, base] })).toContain(
      'dans l’ordre des dates'
    )
    expect(
      refusal({
        ...DEFAULT_PROGRAM,
        exercises: [...DEFAULT_PROGRAM.exercises, DEFAULT_PROGRAM.exercises[0]],
      })
    ).toContain('split_squat deux fois')
    expect(
      refusal({
        ...DEFAULT_PROGRAM,
        sessions: [{ id: 'A', name: 'x', focus: 'x', exercises: ['squat_jump'] }],
      })
    ).toContain('A → squat_jump')
  })

  // Run with ANATOMY_STRUCTURES=<DATA_DIR>/anatomy/structures.json: the snapshot is the model's
  layer(NodeServices.layer)((test) => {
    test.effect.skipIf(Option.isNone(structuresPath))(
      "keeps a snapshot of the model's own muscles and tendons",
      () =>
        Effect.gen(function* () {
          const path = Option.getOrElse(structuresPath, () => '')
          const fs = yield* FileSystem.FileSystem
          expect(yield* fs.exists(path)).toBe(true)
          const catalog = yield* decodeCatalog(yield* fs.readFileString(path))
          const real = pipe(
            Rec.toEntries(catalog),
            Arr.filter(
              ([, structure]) => structure.kind === 'muscle' || structure.kind === 'tendon'
            ),
            Arr.map(([id]) => id),
            Arr.sortBy(Order.String)
          )
          expect([...MODEL_MUSCLES_AND_TENDONS]).toStrictEqual(real)
        })
    )
  })
})

describe('the phases', () => {
  test('ties the doses to the races: base, build, taper, a recovery week, Mont-Blanc', () => {
    const kind = (day: string) => phaseOn(DEFAULT_PROGRAM.phases, day)?.kind ?? null
    expect(kind('2026-11-30')).toBe('base')
    expect(kind('2026-12-06')).toBe('base')
    expect(kind('2026-12-07')).toBe('build')
    expect(kind('2027-03-21')).toBe('taper')
    expect(kind('2027-04-04')).toBe('taper')
    expect(kind('2027-04-07')).toBeNull()
    expect(kind('2027-04-12')).toBe('mont-blanc')
    expect(kind('2027-06-20')).toBe('taper')
    expect(kind('2027-06-28')).toBeNull()
  })

  test('goes heavier in the build, halves the sets in the taper, adds eccentric work for Mont-Blanc', () => {
    const dose = (day: string, id: string) =>
      exerciseOf(sessionPlan(DEFAULT_PROGRAM, 'A', day, 'gym'), id)
    expect(dose('2026-11-30', 'split_squat')).toMatchObject({ sets: 3, reps: 10, tempo: '3-0-3' })
    expect(dose('2026-12-08', 'split_squat')).toMatchObject({ sets: 4, reps: 6, tempo: '3-0-3' })
    expect(dose('2027-03-25', 'split_squat')).toMatchObject({ sets: 2, reps: 6 })
    expect(dose('2027-04-20', 'step_down')).toMatchObject({ sets: 4, reps: 10, tempo: '5-0-1' })
    // Without a dose of its own, the base one; a taper never drops an exercise to 0 sets
    expect(dose('2027-04-20', 'calf_raise_straight')).toMatchObject({ sets: 3, reps: 12 })
    const taper = sessionPlan(DEFAULT_PROGRAM, 'A', '2027-03-25', 'gym')
    expect(taper === null ? null : Arr.every(taper.exercises, (e) => e.sets >= 1)).toBe(true)
    expect(sessionPlan(DEFAULT_PROGRAM, 'A', '2027-04-07', 'gym')).toBeNull()
    expect(sessionPlan(DEFAULT_PROGRAM, 'Z', '2026-11-30', 'gym')).toBeNull()
  })

  test('keeps the pogo hops out of the base phase', () => {
    const ids = (day: string) => {
      const plan = sessionPlan(DEFAULT_PROGRAM, 'B', day, 'gym')
      return plan === null ? undefined : Arr.map(plan.exercises, (e) => e.id)
    }
    expect(ids('2026-11-30')).not.toContain('pogo_hops')
    expect(ids('2026-12-10')).toContain('pogo_hops')
  })

  test('swaps in the home variant with a chair: its name, key, load, dose and cue, the muscles kept', () => {
    const home = sessionPlan(DEFAULT_PROGRAM, 'A', '2026-12-10', 'maison')
    const split = exerciseOf(home, 'split_squat')
    expect(split).toMatchObject({
      name: 'Fente bulgare, pied arrière sur la chaise',
      instead_of: 'Fente bulgare',
      equipment: 'bodyweight',
      // The build's 4 sets, the home's own reps and tempo
      sets: 4,
      reps: 12,
      tempo: '4-1-2',
    })
    expect(split?.cue).toContain('Chaise calée')
    expect(split?.primary).toContain('vastus_medialis_r')
    // The same exercise at home: its own dose, as the gym's
    const deadBug = exerciseOf(home, 'dead_bug')
    expect(deadBug?.instead_of).toBeNull()
    // A copenhagen at home keeps the phase's load and dose, the chair in its cue
    const copenhagen = exerciseOf(
      sessionPlan(DEFAULT_PROGRAM, 'B', '2026-12-10', 'maison'),
      'copenhagen_plank'
    )
    expect(copenhagen).toMatchObject({
      seconds: 30,
      reps: null,
      load: 'Levier long : cheville sur le banc',
    })
    // Nothing at home needs more than a chair
    for (const id of ['A', 'B']) {
      for (const exercise of sessionPlan(DEFAULT_PROGRAM, id, '2026-12-10', 'maison')?.exercises ??
        []) {
        expect(['bodyweight'], exercise.name).toContain(exercise.equipment)
      }
    }
  })

  test('says where each session is best done: A at the gym for its loads, B anywhere', () => {
    const [sessionA, sessionB] = DEFAULT_PROGRAM.sessions
    if (sessionA === undefined || sessionB === undefined) {
      throw new Error('no sessions')
    }
    const at = (session: typeof sessionA) =>
      placeOf(
        session,
        sessionPlan(DEFAULT_PROGRAM, session.id, '2026-12-10', 'gym'),
        sessionPlan(DEFAULT_PROGRAM, session.id, '2026-12-10', 'maison')
      )
    expect(at(sessionA).best).toBe('gym')
    expect(at(sessionB).best).toBe('either')
    // Without the programme's word, from the exercises: A loses its loads at home
    const { place: _, ...unsaid } = sessionA
    const computed = placeOf(
      unsaid,
      sessionPlan(DEFAULT_PROGRAM, 'A', '2026-12-10', 'gym'),
      sessionPlan(DEFAULT_PROGRAM, 'A', '2026-12-10', 'maison')
    )
    expect(computed.best).toBe('gym')
    expect(computed.why).toContain('Fente bulgare')
  })

  test('alternates the sessions', () => {
    expect(nextSession(DEFAULT_PROGRAM, null)).toBe('A')
    expect(nextSession(DEFAULT_PROGRAM, 'A')).toBe('B')
    expect(nextSession(DEFAULT_PROGRAM, 'B')).toBe('A')
    expect(nextSession(DEFAULT_PROGRAM, 'Q')).toBe('A')
  })
})

describe('the session on the watch', () => {
  test('builds a Garmin strength workout: a repeat group per exercise, each side, then the rest', () => {
    const plan = sessionPlan(DEFAULT_PROGRAM, 'A', '2026-11-30', 'gym')
    if (plan === null) {
      throw new Error('no plan')
    }
    const input = strengthWorkout(plan, '2026-11-30', [])
    expect(input.name).toBe('Renfo A - lun 30/11 - Lourd et lent')
    const built = buildWorkout(input)
    if (!built.ok) {
      throw new Error(Arr.join(built.errors, '\n'))
    }
    expect(built.payload.sportType.sportTypeKey).toBe('strength_training')
    expect(built.steps[0]).toBe(
      '3× [interval DUMBBELL_BULGARIAN_SPLIT_SQUAT 10 reps (gauche · tempo 3-0-3 · RPE 7 : 3 répétitions en réserve), interval DUMBBELL_BULGARIAN_SPLIT_SQUAT 10 reps (droite · tempo 3-0-3 · RPE 7 : 3 répétitions en réserve), rest 2:00]'
    )
    // The catalog's closest entry on the watch, the real exercise in its note
    expect(built.steps[1]).toContain(
      'PARTIAL_SINGLE_LEG_SQUAT 8 reps (Step-down lent (excentrique) · gauche'
    )
    expect(built.steps).toHaveLength(plan.exercises.length)
  })

  test('times a held exercise, and builds every session of every phase and variant', () => {
    const plan = sessionPlan(DEFAULT_PROGRAM, 'B', '2026-12-10', 'maison')
    if (plan === null) {
      throw new Error('no plan')
    }
    expect(workoutName(plan, '2026-12-10')).toBe(
      'Renfo B - jeu 10/12 - Hanches et chaîne postérieure (maison)'
    )
    const input = strengthWorkout(plan, '2026-12-10', [])
    // No bike or rower at home
    expect(input.description).toContain('marche genoux hauts')
    expect(input.description).not.toMatch(/vélo|rameur/u)
    const built = buildWorkout(input)
    expect(
      built.ok &&
        Option.getOrUndefined(
          Arr.findFirst(built.steps, (step) => Str.includes(step, 'SIDE_PLANK_WITH_FEET_ON_BENCH'))
        )
    ).toContain('SIDE_PLANK_WITH_FEET_ON_BENCH 0:30')
    for (const day of ['2026-11-30', '2026-12-10', '2027-03-25', '2027-04-20', '2027-06-20']) {
      for (const id of ['A', 'B']) {
        for (const variant of ['gym', 'maison'] as const) {
          const each = sessionPlan(DEFAULT_PROGRAM, id, day, variant)
          if (each === null) {
            throw new Error(`no plan ${id} ${day}`)
          }
          const result = buildWorkout(strengthWorkout(each, day, []))
          expect(result.ok ? [] : result.errors).toStrictEqual([])
        }
      }
    }
  })
})

// day-type.ts (the nutrition's) counts a strength day as easy: the scheduler relies on it
describe('a strength day for the day type', () => {
  test('is easy, planned or done, even with a quality word nowhere near', () => {
    const planned = {
      name: 'Renfo A - lun 30/11 - Lourd et lent',
      description: 'Base. Tendon rotulien et quadriceps.',
      sport: 'strength_training',
      steps: '3× [interval DUMBBELL_BULGARIAN_SPLIT_SQUAT 10 reps (gauche), rest 2:00]',
      minutes: 50,
      km: null,
    }
    expect(dayType([], [planned], 150)).toMatchObject({ type: 'easy', from: 'planned' })
    expect(
      dayType([{ sport: 'strength_training', minutes: 55, km: null, z45_minutes: 0 }], [], 150)
    ).toMatchObject({ type: 'easy', from: 'done' })
  })
})
