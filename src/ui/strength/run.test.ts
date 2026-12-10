import { assert, describe, test } from '@effect/vitest'
import { Array as Arr } from 'effect'

import { instantOf } from '../../caffeine/intake.ts'
import type { SessionRun } from '../../strength/strength.ts'

import {
  addRest,
  advance,
  back,
  begin,
  byExercise,
  currentOf,
  edit,
  end,
  finish,
  fresh,
  kept,
  loggedSets,
  restored,
  resume,
  secondsLeft,
  skip,
  startClock,
  stepped,
  tick,
  typedNumber,
  volumeOf,
} from './run.ts'
import type { Run } from './run.ts'
import { exerciseOf, jsonOf, SESSION, stepOf } from './testing.ts'
import { doseText, loadLabel, setLabel, targetLabel } from './words.ts'

// The session player's run without the player: each move from a run and a time

const T0 = Date.parse('2026-03-10T18:00:00.000Z')

// The run at the first set of squats, the warm-up behind
const atSquats = (): Run => ({ ...fresh(SESSION), started: null, index: 1, phase: 'work' })

// A set per side, then a hold: the load carried from the left to the right
const SIDES: SessionRun = {
  ...SESSION,
  session: 'B',
  steps: [
    stepOf({ key: 'lunge-0-1-left', exercise: 'lunge', name: 'Fente', side: 'left', rest_s: 10 }),
    stepOf({ key: 'lunge-0-1-right', exercise: 'lunge', name: 'Fente', side: 'right' }),
    stepOf({ key: 'plank-0-1', exercise: 'plank', name: 'Gainage', reps: null, seconds: 30 }),
  ],
  exercises: {
    lunge: exerciseOf({ id: 'lunge', name: 'Fente' }),
    plank: exerciseOf({
      id: 'plank',
      name: 'Gainage',
      advice: { equipment: 'bodyweight', per_hand: false, step_kg: null, kg: null, reps: null },
    }),
  },
}

describe('a fresh run', () => {
  test('opens on the overview with each exercise at its advised load', () => {
    assert.deepStrictEqual(fresh(SESSION), {
      key: 'program/A/gym',
      started: null,
      index: 0,
      phase: 'overview',
      clockFrom: null,
      restEnds: null,
      entries: {},
      kg: { squat: 10 },
      note: '',
    })
  })

  test('is kept only once started', () => {
    assert.isNull(kept(fresh(SESSION)))
    const run = begin(SESSION, fresh(SESSION), T0)
    assert.deepStrictEqual(restored(kept(run), SESSION), run)
  })
})

describe('the run this browser kept', () => {
  const run: Run = { ...atSquats(), started: instantOf(T0) }

  test('comes back for its own session', () => {
    assert.deepStrictEqual(restored(jsonOf(run), SESSION), run)
  })

  test('is left aside for another session, variant or a programme that got shorter', () => {
    const text = jsonOf(run)
    assert.deepStrictEqual(restored(text, { ...SESSION, session: 'B' }), {
      ...fresh(SESSION),
      key: 'program/B/gym',
    })
    assert.strictEqual(restored(text, { ...SESSION, variant: 'maison' }).phase, 'overview')
    assert.strictEqual(restored(text, { ...SESSION, steps: SESSION.steps.slice(0, 1) }).index, 0)
  })

  test('is left aside when it is not a run', () => {
    for (const text of [null, '', 'not json', '{"key":"program/A/gym"}', '[]']) {
      assert.deepStrictEqual(restored(text, SESSION), fresh(SESSION))
    }
    const broken = jsonOf({ ...run, started: 'yesterday' })
    assert.deepStrictEqual(restored(broken, SESSION), fresh(SESSION))
  })
})

describe('the current step', () => {
  test('holds the target and the load until something is typed', () => {
    const current = currentOf(SESSION, atSquats())
    assert.isDefined(current)
    assert.deepStrictEqual(current.entry, { reps: 10, kg: 10, seconds: null, effort: null })
    assert.isFalse(current.timed)
  })

  test('counts a drill in seconds, without a load', () => {
    const current = currentOf(SESSION, fresh(SESSION))
    assert.isDefined(current)
    assert.deepStrictEqual(current.entry, { reps: null, kg: null, seconds: 30, effort: null })
    assert.isTrue(current.timed)
    assert.strictEqual(current.target, 30)
  })

  test('is none past the last one', () => {
    assert.isUndefined(currentOf(SESSION, { ...fresh(SESSION), index: 3 }))
  })
})

describe('starting', () => {
  test('stamps the session and starts a drill clock at once', () => {
    const run = begin(SESSION, fresh(SESSION), T0)
    assert.strictEqual(run.started, '2026-03-10T18:00:00.000Z')
    assert.strictEqual(run.phase, 'work')
    assert.strictEqual(run.clockFrom, T0)
  })

  test('keeps the first start and leaves a set clock alone', () => {
    const run = begin(SESSION, { ...atSquats(), started: instantOf(T0 - 3_600_000) }, T0)
    assert.strictEqual(run.started, '2026-03-10T17:00:00.000Z')
    assert.isNull(run.clockFrom)
  })
})

describe('a step done', () => {
  test('keeps its entry and rests', () => {
    const run = finish(
      SESSION,
      atSquats(),
      { reps: 10, kg: 10, seconds: null, effort: 'right' },
      T0
    )
    assert.strictEqual(run.phase, 'rest')
    assert.strictEqual(run.index, 1)
    assert.strictEqual(run.restEnds, T0 + 60_000)
    assert.deepStrictEqual(run.entries, {
      'squat-0-1': { reps: 10, kg: 10, seconds: null, effort: 'right' },
    })
    assert.strictEqual(run.kg['squat'], 10)
  })

  test('moves the load with how the set went', () => {
    const easy = finish(
      SESSION,
      atSquats(),
      { reps: 10, kg: 10, seconds: null, effort: 'easy' },
      T0
    )
    assert.strictEqual(easy.kg['squat'], 12)
    const short = finish(SESSION, atSquats(), { reps: 7, kg: 10, seconds: null, effort: null }, T0)
    assert.strictEqual(short.kg['squat'], 8)
  })

  test('does not write a drill in the logbook', () => {
    const run = finish(
      SESSION,
      begin(SESSION, fresh(SESSION), T0),
      { reps: null, kg: null, seconds: 30, effort: null },
      T0 + 30_000
    )
    assert.deepStrictEqual(run.entries, {})
    assert.strictEqual(run.restEnds, T0 + 35_000)
  })

  test('ends the session after the last step, whatever its rest', () => {
    const run = finish(
      SESSION,
      { ...atSquats(), index: 2 },
      { reps: 10, kg: 10, seconds: null, effort: null },
      T0
    )
    assert.strictEqual(run.phase, 'done')
    assert.isNull(run.restEnds)
  })

  test('goes straight to the next step without a rest', () => {
    const [first, ...rest] = SIDES.steps
    assert.isDefined(first)
    const session = { ...SIDES, steps: [{ ...first, rest_s: 0 }, ...rest] }
    const run = finish(
      session,
      { ...fresh(session), phase: 'work' },
      { reps: 10, kg: 10, seconds: null, effort: null },
      T0
    )
    assert.strictEqual(run.phase, 'work')
    assert.strictEqual(run.index, 1)
  })

  test('carries the left side’s load to the right, and moves it after the right', () => {
    const left = finish(
      SIDES,
      { ...fresh(SIDES), phase: 'work' },
      { reps: 10, kg: 14, seconds: null, effort: 'easy' },
      T0
    )
    assert.strictEqual(left.kg['lunge'], 14)
    assert.strictEqual(left.restEnds, T0 + 10_000)
    const right = finish(
      SIDES,
      advance(SIDES, left, T0),
      { reps: 10, kg: 14, seconds: null, effort: 'easy' },
      T0
    )
    assert.strictEqual(right.kg['lunge'], 16)
  })
})

describe('the rest over', () => {
  test('opens the next set without a clock', () => {
    const run = advance(SESSION, { ...atSquats(), phase: 'rest', restEnds: T0 }, T0)
    assert.strictEqual(run.index, 2)
    assert.strictEqual(run.phase, 'work')
    assert.isNull(run.clockFrom)
    assert.isNull(run.restEnds)
  })

  test('starts a drill clock at once', () => {
    const drills = { ...SESSION, steps: [...SESSION.steps, ...SESSION.steps.slice(0, 1)] }
    const run = advance(drills, { ...fresh(drills), index: 2, phase: 'rest' }, T0)
    assert.strictEqual(run.index, 3)
    assert.strictEqual(run.clockFrom, T0)
  })

  test('ends the session past the last step', () => {
    assert.strictEqual(advance(SESSION, { ...atSquats(), index: 2 }, T0).phase, 'done')
  })
})

describe('the other moves', () => {
  test('edits the current step from what its inputs hold', () => {
    const run = edit(SESSION, atSquats(), { reps: 8 })
    assert.deepStrictEqual(run.entries['squat-0-1'], {
      reps: 8,
      kg: 10,
      seconds: null,
      effort: null,
    })
    assert.strictEqual(run.kg['squat'], 10)
  })

  test('moves the working load with the load typed', () => {
    const run = edit(SESSION, atSquats(), { kg: 12 })
    assert.strictEqual(run.kg['squat'], 12)
    assert.strictEqual(run.entries['squat-0-1']?.kg, 12)
    assert.isNull(edit(SESSION, run, { kg: null }).kg['squat'])
  })

  test('goes back, never before the first step', () => {
    assert.strictEqual(back({ ...atSquats(), phase: 'rest', restEnds: T0 }).index, 0)
    assert.strictEqual(back(back(atSquats())).index, 0)
    assert.strictEqual(back({ ...atSquats(), phase: 'rest', restEnds: T0 }).phase, 'work')
  })

  test('skips a step without an entry, to the end after the last', () => {
    const run = skip(SESSION, atSquats())
    assert.strictEqual(run.index, 2)
    assert.deepStrictEqual(run.entries, {})
    assert.strictEqual(skip(SESSION, run).phase, 'done')
  })

  test('adds fifteen seconds to a rest', () => {
    assert.strictEqual(addRest({ ...atSquats(), restEnds: T0 }, T0 - 5000).restEnds, T0 + 15_000)
  })

  test('ends early and comes back to the step it left', () => {
    const ended = end({ ...atSquats(), phase: 'rest', restEnds: T0 })
    assert.strictEqual(ended.phase, 'done')
    assert.strictEqual(resume(ended).phase, 'work')
    assert.strictEqual(resume(ended).index, 1)
  })

  test('starts a hold’s clock on demand', () => {
    assert.strictEqual(startClock(atSquats(), T0).clockFrom, T0)
  })
})

describe('the clock', () => {
  const resting: Run = { ...atSquats(), phase: 'rest', restEnds: T0 + 60_000 }

  test('says nothing far from an end', () => {
    assert.deepStrictEqual(tick(SESSION, resting, T0), { run: resting, ping: null, buzz: null })
    assert.strictEqual(secondsLeft(SESSION, resting, T0), 60)
  })

  test('beeps each of the last three seconds of a rest', () => {
    const whats = Arr.map(
      [57_100, 58_100, 59_100],
      (after) => tick(SESSION, resting, T0 + after).ping?.what
    )
    assert.deepStrictEqual(whats, ['rest-1-3', 'rest-1-2', 'rest-1-1'])
    assert.strictEqual(tick(SESSION, resting, T0 + 57_100).ping?.frequency, 660)
    assert.strictEqual(tick(SESSION, resting, T0 + 57_100).run, resting)
  })

  test('ends a rest: a longer beep, a vibration, the next step', () => {
    const ticked = tick(SESSION, resting, T0 + 60_000)
    assert.deepStrictEqual(ticked.ping, { what: 'rest-1-end', frequency: 990, ms: 400 })
    assert.deepStrictEqual(ticked.buzz, [200, 100, 200])
    assert.strictEqual(ticked.run.index, 2)
    assert.strictEqual(ticked.run.phase, 'work')
  })

  test('counts a drill down and writes it done at its end', () => {
    const drill = begin(SESSION, fresh(SESSION), T0)
    assert.strictEqual(secondsLeft(SESSION, drill, T0 + 10_250), 20)
    assert.strictEqual(tick(SESSION, drill, T0 + 28_500).ping?.what, 'work-0-2')
    const ticked = tick(SESSION, drill, T0 + 30_000)
    assert.strictEqual(ticked.ping?.what, 'work-0-end')
    assert.deepStrictEqual(ticked.buzz, [300])
    assert.strictEqual(ticked.run.phase, 'rest')
    assert.strictEqual(ticked.run.restEnds, T0 + 35_000)
  })

  test('logs a hold at its target when its clock runs out', () => {
    const hold = startClock({ ...fresh(SIDES), index: 2, phase: 'work' }, T0)
    const ticked = tick(SIDES, hold, T0 + 30_000)
    assert.strictEqual(ticked.run.phase, 'done')
    assert.strictEqual(ticked.run.entries['plank-0-1']?.seconds, 30)
  })

  test('leaves a set and a hold not started alone', () => {
    assert.isNull(tick(SESSION, atSquats(), T0 + 3_600_000).ping)
    const hold: Run = { ...fresh(SIDES), index: 2, phase: 'work' }
    assert.strictEqual(tick(SIDES, hold, T0 + 3_600_000).run, hold)
  })
})

describe('the logbook’s sets', () => {
  const entries = {
    'squat-0-1': { reps: 10, kg: 12, seconds: null, effort: 'easy' as const },
    'squat-0-2': { reps: 8, kg: 14, seconds: null, effort: 'hard' as const },
    // A drill typed by mistake is not a set
    'warmup-0': { reps: null, kg: null, seconds: 30, effort: null },
  }

  test('are the steps done, with what was asked of each', () => {
    assert.deepStrictEqual(loggedSets(SESSION, entries), [
      {
        exercise: 'squat',
        name: 'Squat gobelet',
        set: 1,
        side: null,
        reps: 10,
        weight_kg: 12,
        seconds: null,
        effort: 'easy',
        target_reps: 10,
        target_seconds: null,
        target_kg: 10,
        equipment: 'dumbbell',
      },
      {
        exercise: 'squat',
        name: 'Squat gobelet',
        set: 2,
        side: null,
        reps: 8,
        weight_kg: 14,
        seconds: null,
        effort: 'hard',
        target_reps: 10,
        target_seconds: null,
        target_kg: 10,
        equipment: 'dumbbell',
      },
    ])
  })

  test('carry seconds for a hold, no load without one to read, a circuit’s round as the set', () => {
    const circuit = {
      ...SIDES,
      steps: [
        stepOf({
          key: 'plank-2-2',
          exercise: 'plank',
          name: 'Gainage',
          reps: null,
          seconds: 30,
          set: 1,
          round: 2,
        }),
      ],
    }
    const [set] = loggedSets(circuit, {
      'plank-2-2': { reps: 12, kg: 5, seconds: 28, effort: null },
    })
    assert.isDefined(set)
    assert.strictEqual(set.set, 2)
    assert.isNull(set.reps)
    assert.isNull(set.weight_kg)
    assert.strictEqual(set.seconds, 28)
    assert.strictEqual(set.equipment, 'bodyweight')
  })

  test('add up to a volume, grouped by exercise in the order done', () => {
    const sets = loggedSets(SESSION, entries)
    assert.strictEqual(volumeOf(sets), 12 * 10 + 14 * 8)
    assert.deepStrictEqual(
      Arr.map(byExercise(sets), (group) => [group.name, group.sets.length]),
      [['Squat gobelet', 2]]
    )
    const [first, second] = sets
    assert.isDefined(first)
    assert.isDefined(second)
    const back = { ...second, exercise: 'lunge', name: 'Fente' }
    assert.deepStrictEqual(
      Arr.map(byExercise([first, back, first]), (group) => group.name),
      ['Squat gobelet', 'Fente', 'Squat gobelet']
    )
  })
})

describe('a stepper’s number', () => {
  test('reads a comma or a point, nothing else', () => {
    assert.strictEqual(typedNumber('12,5'), 12.5)
    assert.strictEqual(typedNumber(' 8.25 '), 8.25)
    assert.strictEqual(typedNumber('-3'), 0)
    assert.isNull(typedNumber(''))
    assert.isNull(typedNumber('dix'))
  })

  test('steps without rounding errors, never under zero', () => {
    assert.strictEqual(stepped(0.1, 0.2), 0.3)
    assert.strictEqual(stepped(null, 2.5), 2.5)
    assert.strictEqual(stepped(1, -2.5), 0)
  })
})

describe('the words of a step', () => {
  const [left] = SIDES.steps
  const lunge = SIDES.exercises['lunge']

  test('name the set, its side, a circuit’s round, a drill’s block', () => {
    assert.isDefined(left)
    assert.strictEqual(setLabel(left), 'Série 1 sur 1 · côté gauche')
    assert.strictEqual(setLabel({ ...left, side: null, round: 2, sets: 3 }), 'Tour 2 sur 3')
    assert.strictEqual(setLabel({ ...left, block: 'cooldown' }), 'Étirements')
  })

  test('say what is asked, the advice before the prescription', () => {
    assert.isDefined(left)
    assert.isDefined(lunge)
    assert.strictEqual(targetLabel(left, undefined), '10 répétitions')
    const advised = { ...lunge, advice: { ...lunge.advice, reps: 12 } }
    assert.strictEqual(
      targetLabel({ ...left, tempo: '3-0-3' }, advised),
      '12 répétitions · tempo 3-0-3'
    )
    assert.strictEqual(targetLabel({ ...left, reps: null, seconds: 45 }, undefined), '45 s')
    assert.strictEqual(doseText({ ...left, sets: 3 }, lunge), '3 × 10 par côté')
  })

  test('say the load to put on', () => {
    assert.isDefined(lunge)
    assert.strictEqual(loadLabel(lunge, 12.5), '12,5 kg par main · haltères')
    assert.strictEqual(loadLabel(lunge, null), 'haltères')
  })
})
