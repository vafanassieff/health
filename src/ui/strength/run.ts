import { Option, Schema } from 'effect'

import { instantOf, InstantSchema } from '../../caffeine/intake.ts'
import { EFFORTS, nextSetKg } from '../../strength/loads.ts'
import type { LoggedSet } from '../../strength/log.ts'
import type { Step } from '../../strength/steps.ts'
import type { RunExercise, SessionRun } from '../../strength/strength.ts'

// A session's run in the player, without I/O: where it is (the step, working or resting), what
// was typed for each set, the load of each exercise as it moves set by set. Every move is a
// function of the run and the clock's time, so the player's update stays pure; the run is what
// this browser keeps to survive a reload.

export const Entry = Schema.Struct({
  reps: Schema.NullOr(Schema.Number),
  kg: Schema.NullOr(Schema.Number),
  seconds: Schema.NullOr(Schema.Number),
  effort: Schema.NullOr(Schema.Literals(EFFORTS)),
})
export type Entry = typeof Entry.Type

export const Run = Schema.Struct({
  key: Schema.String,
  started: Schema.NullOr(InstantSchema),
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  phase: Schema.Literals(['overview', 'work', 'rest', 'done']),
  // A timed step's clock: when it started (epoch ms)
  clockFrom: Schema.NullOr(Schema.Number),
  restEnds: Schema.NullOr(Schema.Number),
  entries: Schema.Record(Schema.String, Entry),
  // The working load of each exercise, moved set by set
  kg: Schema.Record(Schema.String, Schema.NullOr(Schema.Number)),
  note: Schema.String,
})
export type Run = typeof Run.Type

export const keyOf = (session: SessionRun) =>
  `${session.source}/${session.session}/${session.variant ?? ''}`

export const fresh = (session: SessionRun): Run => ({
  key: keyOf(session),
  started: null,
  index: 0,
  phase: 'overview',
  clockFrom: null,
  restEnds: null,
  entries: {},
  kg: Object.fromEntries(
    Object.values(session.exercises).map((exercise) => [exercise.id, exercise.advice.kg])
  ),
  note: '',
})

const decodeRun = Schema.decodeUnknownOption(Schema.fromJsonString(Run))

// The run this browser kept for this session, else a new one
export const restored = (stored: string | null, session: SessionRun): Run =>
  Option.fromNullishOr(stored).pipe(
    Option.flatMap(decodeRun),
    Option.filter((run) => run.key === keyOf(session) && run.index < session.steps.length),
    Option.getOrElse(() => fresh(session))
  )

// What is kept of a run: nothing until it starts
export const kept = (run: Run) =>
  run.phase === 'overview' ? null : Schema.encodeSync(Schema.fromJsonString(Run))(run)

// --- The current step

export interface Current {
  readonly step: Step
  readonly exercise: RunExercise | undefined
  // A hold or a drill: it counts down
  readonly timed: boolean
  // Its seconds, 0 when it is counted in reps
  readonly target: number
  // What its inputs hold: its entry once typed, else the target and the load
  readonly entry: Entry
}

export const currentOf = (session: SessionRun, run: Run): Current | undefined => {
  const step = session.steps[run.index]
  if (step === undefined) return undefined
  const exercise = session.exercises[step.exercise]
  return {
    step,
    exercise,
    timed: step.reps === null,
    target: exercise?.advice.seconds ?? step.seconds ?? 0,
    entry: run.entries[step.key] ?? {
      reps: exercise?.advice.reps ?? step.reps,
      kg: step.logged ? (run.kg[step.exercise] ?? null) : null,
      seconds: exercise?.advice.seconds ?? step.seconds,
      effort: null,
    },
  }
}

// A timed step's seconds so far
export const elapsedOf = (run: Run, now: number) =>
  run.clockFrom === null ? 0 : Math.max(0, (now - run.clockFrom) / 1000)

// The seconds left on the clock shown: the rest's, else the timed step's
export const secondsLeft = (session: SessionRun, run: Run, now: number) => {
  if (run.phase === 'rest' && run.restEnds !== null) {
    return Math.max(0, Math.ceil((run.restEnds - now) / 1000))
  }
  const target = currentOf(session, run)?.target ?? 0
  return Math.max(0, Math.ceil(target - elapsedOf(run, now)))
}

// --- Its moves

// The first step, its clock started at once when it is a drill
export const begin = (session: SessionRun, run: Run, now: number): Run => ({
  ...run,
  started: run.started ?? instantOf(now),
  phase: 'work',
  clockFrom: session.steps[run.index]?.logged === false ? now : null,
})

export const startClock = (run: Run, now: number): Run => ({ ...run, clockFrom: now })

// The step done: its entry kept, the load moved, then the rest or the next step
export const finish = (session: SessionRun, run: Run, done: Entry, now: number): Run => {
  const current = currentOf(session, run)
  if (current === undefined) return run
  const { step, exercise } = current
  const entries = step.logged ? { ...run.entries, [step.key]: done } : run.entries
  const lastSide = step.side !== 'left'
  const kg =
    step.logged && lastSide && exercise !== undefined && done.kg !== null
      ? {
          ...run.kg,
          [step.exercise]: nextSetKg(
            done.kg,
            done,
            exercise.advice.reps ?? step.reps,
            exercise.advice.step_kg
          ),
        }
      : step.logged && step.side === 'left' && done.kg !== null
        ? { ...run.kg, [step.exercise]: done.kg }
        : run.kg
  const next = run.index + 1
  if (next >= session.steps.length) {
    return { ...run, entries, kg, phase: 'done', clockFrom: null, restEnds: null }
  }
  if (step.rest_s <= 0) {
    return { ...run, entries, kg, index: next, phase: 'work', clockFrom: null, restEnds: null }
  }
  return {
    ...run,
    entries,
    kg,
    phase: 'rest',
    clockFrom: null,
    restEnds: now + step.rest_s * 1000,
  }
}

// The rest over: the next step, its clock started at once when it is a drill
export const advance = (session: SessionRun, run: Run, now: number): Run => {
  const next = run.index + 1
  if (next >= session.steps.length) return { ...run, phase: 'done', restEnds: null }
  return {
    ...run,
    index: next,
    phase: 'work',
    restEnds: null,
    clockFrom: session.steps[next]?.logged === false ? now : null,
  }
}

export const edit = (session: SessionRun, run: Run, patch: Partial<Entry>): Run => {
  const current = currentOf(session, run)
  if (current === undefined) return run
  return {
    ...run,
    entries: { ...run.entries, [current.step.key]: { ...current.entry, ...patch } },
    ...(patch.kg === undefined ? {} : { kg: { ...run.kg, [current.step.exercise]: patch.kg } }),
  }
}

export const back = (run: Run): Run => ({
  ...run,
  index: Math.max(0, run.index - 1),
  phase: 'work',
  clockFrom: null,
  restEnds: null,
})

export const skip = (session: SessionRun, run: Run): Run => {
  const next = run.index + 1
  return next >= session.steps.length
    ? { ...run, phase: 'done', clockFrom: null, restEnds: null }
    : { ...run, index: next, phase: 'work', clockFrom: null, restEnds: null }
}

export const addRest = (run: Run, now: number): Run => ({
  ...run,
  restEnds: (run.restEnds ?? now) + 15_000,
})

// The session ended before its last step, and taken up again from the summary
export const end = (run: Run): Run => ({ ...run, phase: 'done', restEnds: null })
export const resume = (run: Run): Run => ({
  ...run,
  phase: 'work',
  clockFrom: null,
  restEnds: null,
})

// --- The clocks' ends and their beeps

// A beep, named so that it sounds once however many ticks see it due
export interface Ping {
  readonly what: string
  readonly frequency: number
  readonly ms: number
}

export interface Ticked {
  readonly run: Run
  readonly ping: Ping | null
  // A vibration's pattern (ms), at a clock's end
  readonly buzz: ReadonlyArray<number> | null
}

const countdown = (what: string): Ping => ({ what, frequency: 660, ms: 120 })
const over = (what: string): Ping => ({ what, frequency: 990, ms: 400 })

// The clock's time against the run: three beeps before a rest or a timed step ends, then its end
// (the next step after a rest; the step done, its seconds the target's, after a hold)
export const tick = (session: SessionRun, run: Run, now: number): Ticked => {
  if (run.phase === 'rest' && run.restEnds !== null) {
    const remaining = Math.ceil((run.restEnds - now) / 1000)
    if (remaining > 3) return { run, ping: null, buzz: null }
    return remaining > 0
      ? { run, ping: countdown(`rest-${run.index}-${remaining}`), buzz: null }
      : {
          run: advance(session, run, now),
          ping: over(`rest-${run.index}-end`),
          buzz: [200, 100, 200],
        }
  }
  const current = currentOf(session, run)
  if (run.phase === 'work' && run.clockFrom !== null && current?.timed === true) {
    const remaining = Math.ceil(current.target - (now - run.clockFrom) / 1000)
    if (remaining > 3) return { run, ping: null, buzz: null }
    return remaining > 0
      ? { run, ping: countdown(`work-${run.index}-${remaining}`), buzz: null }
      : {
          run: finish(session, run, { ...current.entry, seconds: Math.round(current.target) }, now),
          ping: over(`work-${run.index}-end`),
          buzz: [300],
        }
  }
  return { run, ping: null, buzz: null }
}

// --- What goes to the logbook

export const loggedSets = (session: SessionRun, entries: Run['entries']): Array<LoggedSet> =>
  session.steps.flatMap((step) => {
    const done = entries[step.key]
    const exercise = session.exercises[step.exercise]
    if (!step.logged || done === undefined || exercise === undefined) return []
    return [
      {
        exercise: step.exercise,
        name: step.name,
        set: step.round ?? step.set,
        side: step.side,
        reps: step.reps === null ? null : done.reps,
        weight_kg: exercise.advice.step_kg === null ? null : done.kg,
        seconds: step.reps === null ? done.seconds : null,
        effort: done.effort,
        target_reps: exercise.advice.reps ?? step.reps,
        target_seconds: exercise.advice.seconds ?? step.seconds,
        target_kg: exercise.advice.kg,
        equipment: exercise.advice.equipment,
      },
    ]
  })

// The kilos lifted, every rep counted
export const volumeOf = (sets: ReadonlyArray<LoggedSet>) =>
  sets.reduce((sum, set) => sum + (set.weight_kg ?? 0) * (set.reps ?? 0), 0)

// The sets by exercise in the order done: an exercise may come back in a circuit
export const byExercise = (sets: ReadonlyArray<LoggedSet>) => {
  const groups: Array<{ readonly name: string; readonly sets: Array<LoggedSet> }> = []
  for (const set of sets) {
    const current = groups.at(-1)
    if (current?.sets[0]?.exercise === set.exercise) current.sets.push(set)
    else groups.push({ name: set.name, sets: [set] })
  }
  return groups
}

// --- A stepper's number

// What was typed, a comma or a point for the decimals; null when it is no number
export const typedNumber = (text: string): number | null => {
  const trimmed = text.replace(',', '.').trim()
  const parsed = Number(trimmed)
  return trimmed === '' || !Number.isFinite(parsed) ? null : Math.max(0, parsed)
}

export const stepped = (value: number | null, by: number) =>
  Math.max(0, Math.round(((value ?? 0) + by) * 100) / 100)
