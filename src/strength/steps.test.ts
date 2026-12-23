import { Array as Arr, Number as Num, Order, Schema, pipe } from 'effect'
import { describe, expect, test } from 'vitest'

import { HOME_SESSIONS, homeSession } from './home.ts'
import { ExerciseId } from './log.ts'
import { DEFAULT_PROGRAM, sessionPlan } from './program.ts'
import {
  GYM_WARMUP,
  HOME_WARMUP,
  homeSteps,
  programSteps,
  SIDE_SWITCH_S,
  sessionMinutes,
} from './steps.ts'
import { MODEL_MUSCLES_AND_TENDONS } from './structures.ts'

const isExerciseId = Schema.is(ExerciseId)

describe('a programme session for the player', () => {
  test('warms up, then does every set of an exercise, each side, before the next', () => {
    const plan = sessionPlan(DEFAULT_PROGRAM, 'A', '2026-12-10', 'gym')
    if (plan === null) {
      throw new Error('no session A in the build')
    }
    const steps = programSteps(plan.exercises, 'gym')
    const warmup = Arr.filter(steps, (step) => step.block === 'warmup')
    expect(warmup).toHaveLength(GYM_WARMUP.length)
    expect(Arr.every(warmup, (step) => !step.logged)).toBe(true)
    const work = Arr.filter(steps, (step) => step.block === 'main')
    // Split squat: 4 × 6 per side in the build
    const split = Arr.filter(work, (step) => step.exercise === 'split_squat')
    expect(Arr.map(split, (step) => [step.set, step.side, step.rest_s])).toStrictEqual([
      [1, 'left', SIDE_SWITCH_S],
      [1, 'right', 120],
      [2, 'left', SIDE_SWITCH_S],
      [2, 'right', 120],
      [3, 'left', SIDE_SWITCH_S],
      [3, 'right', 120],
      [4, 'left', SIDE_SWITCH_S],
      [4, 'right', 120],
    ])
    expect(split[0]).toMatchObject({ reps: 6, tempo: '3-0-3', logged: true, sets: 4 })
    expect(work.at(-1)?.rest_s).toBe(0)
    expect(new Set(Arr.map(steps, (step) => step.key)).size).toBe(steps.length)
    expect(sessionMinutes(steps)).toBeGreaterThan(25)
    expect(sessionMinutes(steps)).toBeLessThan(75)
  })

  test('warms up at home without a machine, as long as at the gym', () => {
    const plan = sessionPlan(DEFAULT_PROGRAM, 'A', '2026-12-10', 'maison')
    if (plan === null) {
      throw new Error('no session A in the build')
    }
    const warmup = Arr.filter(
      programSteps(plan.exercises, 'maison'),
      (step) => step.block === 'warmup'
    )
    expect(Arr.map(warmup, (step) => step.name)).toStrictEqual(
      Arr.map(HOME_WARMUP, (drill) => drill.name)
    )
    expect(Arr.some(warmup, (step) => /vélo|rameur|elliptique/iu.test(step.name))).toBe(false)
    const seconds = (drills: ReadonlyArray<{ readonly seconds: number }>) =>
      Num.sumAll(Arr.map(drills, (drill) => drill.seconds))
    expect(Math.abs(seconds(HOME_WARMUP) - seconds(GYM_WARMUP))).toBeLessThanOrEqual(60)
  })
})

describe('the home sessions', () => {
  test('need a chair at most, and each runs through its warm-up, work and stretches', () => {
    expect(Arr.map(HOME_SESSIONS, (session) => session.id)).toStrictEqual([
      'chaise-jambes',
      'chaise-hanches',
      'chaise-express',
      'chaise-haut',
      'mobilite',
    ])
    for (const session of HOME_SESSIONS) {
      const steps = homeSteps(session)
      expect(new Set(Arr.map(steps, (step) => step.key)).size).toBe(steps.length)
      expect(steps.at(-1)?.rest_s).toBe(0)
      expect(sessionMinutes(steps), session.id).toBeGreaterThanOrEqual(8)
      expect(sessionMinutes(steps), session.id).toBeLessThanOrEqual(50)
      const blocks = Arr.map(steps, (step) => step.block)
      // In order: warm-up, work, stretches
      expect(blocks).toStrictEqual(
        Arr.sortWith(blocks, (block) => ['warmup', 'main', 'cooldown'].indexOf(block), Order.Number)
      )
      for (const exercise of session.exercises) {
        expect(isExerciseId(exercise.id), exercise.id).toBe(true)
        expect((exercise.reps === null) !== (exercise.seconds === null), exercise.id).toBe(true)
        for (const id of [...exercise.primary, ...exercise.secondary]) {
          expect(MODEL_MUSCLES_AND_TENDONS, id).toContain(id)
        }
      }
    }
  })

  test('keeps one movement under one id, so its logbook and next load follow it everywhere', () => {
    const byId = new Map<string, string>()
    for (const exercise of Arr.flatMap(HOME_SESSIONS, (session) => session.exercises)) {
      const known = byId.get(exercise.id)
      if (known !== undefined) {
        expect(exercise.name).toBe(known)
      }
      byId.set(exercise.id, exercise.name)
    }
    // The programme's own movements keep the programme's ids
    expect(byId.has('dead_bug')).toBe(true)
    expect(Arr.map(DEFAULT_PROGRAM.exercises, (exercise) => exercise.id)).toContain('dead_bug')
  })

  test('runs a circuit round after round, the long rest between rounds', () => {
    const circuit = homeSession('chaise-express')
    if (circuit === null) {
      throw new Error('no circuit')
    }
    const work = Arr.filter(homeSteps(circuit), (step) => step.block === 'main')
    const firstRound = Arr.filter(work, (step) => step.round === 1)
    expect(firstRound[0]?.exercise).toBe('chair_squat')
    expect(firstRound.at(-1)?.rest_s).toBe(circuit.round_rest_s)
    expect(
      pipe(
        work,
        Arr.filter((step) => step.exercise === 'chair_squat'),
        Arr.map((s) => s.round)
      )
    ).toStrictEqual([1, 2, 3])
    // The last set of the last round rests only the turn to the stretches
    expect(work.at(-1)?.rest_s).toBe(30)
  })
})
