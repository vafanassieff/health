import {
  Array as Arr,
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Order,
  Path,
  Record as Rec,
  Schema,
  Semaphore,
  String as Str,
  pipe,
} from 'effect'
import type { SqlError } from 'effect/sql'

import { Anatomy, readableCatalog } from '../anatomy/anatomy.ts'
import { closestIds, structureLabel, structureOf } from '../anatomy/catalog.ts'
import type { Catalog } from '../anatomy/catalog.ts'
import { addDays, mondayOf, parisToday } from '../days.ts'
import { Database } from '../db.ts'
import { writeAtomic } from '../files.ts'
import { EXERCISES } from '../garmin/workout-builder.ts'
import type { WorkoutInput } from '../garmin/workout-builder.ts'
import { bodyHistory } from '../journal/history.ts'
import type { BodyNote, BodyPin } from '../journal/history.ts'
import { NoteBodyJson } from '../journal/note.ts'
import { restingOn } from '../morning/status.ts'
import type { RestingKind, StatusPeriod } from '../morning/status.ts'
import { Statuses } from '../morning/statuses.ts'
import { dayType } from '../nutrition/day-type.ts'
import type { DoneSession, PlannedSession } from '../nutrition/day-type.ts'
import { sessionsOn, z4Floor } from '../nutrition/nutrition.ts'

import { demoOf, drillDemo } from './demos.ts'
import type { Demo } from './demos.ts'
import { doseLabel, runId } from './dose.ts'
import { lastSession, progressions, sessionIdOf, weeklyCounts } from './history.ts'
import type { LastSession, Progression, SetRow, StrengthActivity, WeekCount } from './history.ts'
import { HOME_EQUIPMENT_NOTE, HOME_SESSIONS, homeSession } from './home.ts'
import type { HomeExercise } from './home.ts'
import { lighterSession, lightSets } from './lighter.ts'
import type { StrengthMove, Swapped } from './lighter.ts'
import { adviseLoad, setsSummary, STEP_KG } from './loads.ts'
import type { DoneExercise, LoadAdvice } from './loads.ts'
import { doneOf, loggedKey, mergeLogged, sessionsOf } from './log.ts'
import type { LoggedSession, LogRow, LogSource, Machine, Machines } from './log.ts'
import { Logbook } from './logbook.ts'
import { painFlags, worstPains, workedStructures } from './pain.ts'
import type { PainFlag, RecentPain } from './pain.ts'
import {
  daysApart,
  DEFAULT_PROGRAM,
  nextSession,
  phaseOn,
  placeOf,
  PROGRAM_PATH,
  sessionPlan,
  StrengthProgramJson,
} from './program.ts'
import type {
  GarminKey,
  Phase,
  Place,
  Prescribed,
  SessionPlan,
  StrengthProgram,
  Variant,
} from './program.ts'
import { placeSessions } from './schedule.ts'
import type { WeekDay, WeekPlacement } from './schedule.ts'
import { GYM_WARMUP, HOME_WARMUP, homeSteps, programSteps, sessionMinutes } from './steps.ts'
import type { Step } from './steps.ts'
import { strengthWorkout } from './workout.ts'

// The Renfo page's and the coach's answer: the programme (its file in data/, read on each request,
// never in SQLite), the week's sessions placed around the runs of the calendar and the runs done,
// the sessions done (strength_sets), the pains of the journal against what the week loads.

const HISTORY_WEEKS = 12

export interface ProposedSession {
  readonly day: string
  // The programme's session: A, B…
  readonly session: string
  readonly reason: string
  readonly warning: string | null
  readonly plan: SessionPlan
  readonly pain: ReadonlyArray<PainFlag>
  // create_workout's input, for the watch
  readonly workout: WorkoutInput
}

export interface WeekProposal {
  readonly week: string
  readonly variant: Variant
  readonly placement: WeekPlacement
  readonly sessions: ReadonlyArray<ProposedSession>
}

export interface StrengthHistory {
  readonly target: number
  readonly weeks: ReadonlyArray<WeekCount>
  readonly total: number
  readonly progressions: ReadonlyArray<Progression>
  readonly last: LastSession | null
  // The logbook's last sessions (the session player's), newest first
  readonly logged: ReadonlyArray<LoggedView>
}

// A strength workout of the calendar, from today on
export interface PlannedStrength {
  readonly day: string
  readonly name: string
  readonly session: string | null
}

export interface NextSession {
  readonly day: string
  readonly title: string
  readonly from: 'calendar' | 'proposal'
  readonly session: string | null
}

interface PainView {
  readonly structure: string
  readonly label: string
  readonly pain: number
  readonly day: string
}

// One exercise as the session player shows it: how to do it, the load to put on and why, the
// machine's settings, the pain rule
export interface RunExercise {
  // The logbook's id: the programme's (its home variant's with _maison) or the home session's
  readonly id: string
  readonly name: string
  readonly cue: string
  // The programme's load cue, or the body weight
  readonly load: string
  readonly muscles: string
  readonly regression: string
  readonly harder: string | null
  readonly advice: LoadAdvice
  readonly machine: Machine | null
  readonly flag: PainFlag | null
  // In the morning's lighter version, done as its regression, and why (lighter.ts)
  readonly swap: Pick<Swapped, 'regression' | 'why'> | null
  // How it is done: Garmin's animation, or a video search
  readonly demo: Demo
}

// A session for the player: its steps in order and its exercises
export interface SessionRun {
  readonly source: LogSource
  // A, B… or the home session's id
  readonly session: string
  readonly title: string
  readonly subtitle: string
  readonly variant: Variant | null
  // A programme session: where it is best done; the other variant is a link away
  readonly place: Place | null
  readonly minutes: number
  // The morning's lighter version (sets halved, the heavy and painful exercises regressed): the
  // exercises it asked to regress; null for the session as planned
  readonly light: ReadonlyArray<string> | null
  // What to set up first (the chair)
  readonly note: string | null
  readonly steps: ReadonlyArray<Step>
  readonly exercises: Readonly<Record<string, RunExercise>>
}

// An exercise of the library: how it is done and shown, where it is done
export interface LibraryEntry {
  readonly id: string
  readonly name: string
  readonly cue: string
  readonly where: ReadonlyArray<string>
  readonly demo: Demo | null
}

// Every exercise the app runs, each once: the programme's at the gym and at home, the home
// sessions', the warm-ups' and stretches'
const libraryOf = (program: StrengthProgram, day: string): Array<LibraryEntry> => {
  const entries = new Map<
    string,
    { name: string; cue: string; where: Array<string>; demo: Demo | null }
  >()
  const add = (id: string, name: string, cue: string, where: string, demo: Demo | null) => {
    const known = entries.get(id)
    if (known === undefined) {
      entries.set(id, { name, cue, where: [where], demo })
    } else if (!known.where.includes(where)) {
      known.where.push(where)
    }
  }
  for (const variant of ['gym', 'maison'] as const) {
    for (const session of program.sessions) {
      for (const exercise of sessionPlan(program, session.id, day, variant)?.exercises ?? []) {
        add(
          runId(exercise),
          exercise.name,
          exercise.cue,
          `Séance ${session.id} · ${variant === 'gym' ? 'salle' : 'maison'}`,
          demoOf(
            runId(exercise),
            exercise.name,
            exercise.garmin.match === 'exact' ? exercise.garmin : null
          )
        )
      }
    }
  }
  for (const session of HOME_SESSIONS) {
    for (const exercise of session.exercises) {
      add(
        exercise.id,
        exercise.name,
        exercise.cue,
        session.name,
        demoOf(exercise.id, exercise.name, null)
      )
    }
  }
  for (const [where, drills] of [
    ['Échauffement à la salle', GYM_WARMUP],
    ['Échauffement à la maison', HOME_WARMUP],
    ...Arr.flatMap(HOME_SESSIONS, (session) => [
      [`Échauffement · ${session.name}`, session.warmup] as const,
      [`Étirements · ${session.name}`, session.cooldown] as const,
    ]),
  ] as const) {
    for (const drill of drills) {
      add(`drill:${drill.name}`, drill.name, drill.cue, where, drillDemo(drill.name))
    }
  }
  return Arr.map([...entries], ([id, entry]) => ({ id, ...entry }))
}

// A home session as the Renfo page lists it
export interface HomeSessionView {
  readonly id: string
  readonly name: string
  readonly focus: string
  readonly minutes: number
  readonly format: 'sets' | 'circuit'
  readonly rounds: number
  readonly exercises: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly dose: string
    readonly muscles: string
  }>
  readonly drills: number
  readonly flags: ReadonlyArray<PainFlag>
}

// A session of the logbook as the Renfo page lists it
export interface LoggedView {
  readonly time: string
  readonly day: string
  readonly title: string
  readonly minutes: number
  readonly source: LogSource
  readonly exercises: ReadonlyArray<{ readonly name: string; readonly summary: string }>
  // Σ load × reps, as typed (each hand's for dumbbells)
  readonly volume_kg: number
}

export interface StrengthView {
  readonly today: string
  readonly variant: Variant
  readonly program: StrengthProgram
  readonly saved: boolean
  readonly phase: Phase | null
  // Each session as the current phase asks it (the next phase's in a recovery week)
  readonly plans: ReadonlyArray<SessionPlan>
  readonly weeks: readonly [WeekProposal, WeekProposal]
  readonly calendar: ReadonlyArray<PlannedStrength>
  readonly next: NextSession | null
  readonly history: StrengthHistory
  // The window's worst pain per structure, the worst first
  readonly pains: ReadonlyArray<PainView>
  // The window's pains as the body map pins them
  readonly pins: ReadonlyArray<BodyPin>
  // The pain rule against the week's sessions (both sessions when none is placed)
  readonly flags: ReadonlyArray<PainFlag>
  // What the week's sessions load
  readonly worked: ReadonlyArray<{
    readonly structure: string
    readonly role: 'primary' | 'secondary'
  }>
  // French names of the structures above, for the lists
  readonly labels: Readonly<Record<string, string>>
  // The next load of each exercise of `plans`, by its logbook id (runId)
  readonly loads: Readonly<Record<string, LoadAdvice>>
  // Where each programme session is best done, by its id
  readonly places: Readonly<Record<string, Place>>
  readonly home: ReadonlyArray<HomeSessionView>
  // The logbook's last sessions, newest first
  readonly logged: ReadonlyArray<LoggedView>
  readonly machines: Machines
}

// What the home page shows of today's strength session: the calendar's, else the proposal's
export interface StrengthToday {
  readonly from: 'calendar' | 'proposal'
  readonly title: string
  readonly exercises: ReadonlyArray<string>
  readonly flags: number
  // The exercises as prescribed that day, for the morning's lighter version (lighter.ts), with the
  // structures each loads: the morning spares those in a painful region
  readonly moves: ReadonlyArray<TodayMove>
  // The programme's session (A, B…), for the player; null for a calendar entry that is none
  readonly session: string | null
  // Where it is best done; null without a session
  readonly place: Place | null
  // The days at least between two strength sessions: the programme's min_hours_apart, rounded up
  readonly min_days_apart: number
}

type TodayMove = StrengthMove & Pick<Prescribed, 'primary' | 'secondary'>

const movesOf = (
  exercises: ReadonlyArray<Prescribed>,
  flags: ReadonlyArray<PainFlag>
): Array<TodayMove> =>
  Arr.map(exercises, (exercise) => ({
    id: exercise.id,
    name: exercise.name,
    sets: exercise.sets,
    tempo: exercise.tempo,
    regression: exercise.regression,
    flagged: Arr.some(flags, (flag) => flag.exercise_id === exercise.id),
    primary: exercise.primary,
    secondary: exercise.secondary,
  }))

// The day whose phase the page shows: today, or in a recovery week the next phase's first day
const shownDayOf = (program: StrengthProgram, today: string) =>
  phaseOn(program.phases, today) === null
    ? pipe(
        program.phases,
        Arr.findFirst((phase) => phase.from > today),
        Option.match({ onNone: () => today, onSome: (phase) => phase.from })
      )
    : today

// The home sessions as the Renfo page lists them, the pain rule against each
export const homeViews = (
  pains: ReadonlyArray<RecentPain>,
  threshold: number
): Array<HomeSessionView> =>
  Arr.map(HOME_SESSIONS, (session) => ({
    id: session.id,
    name: session.name,
    focus: session.focus,
    minutes: sessionMinutes(homeSteps(session)),
    format: session.format,
    rounds: session.rounds,
    exercises: Arr.map(session.exercises, (exercise) => ({
      id: exercise.id,
      name: exercise.name,
      dose: doseLabel({
        ...exercise,
        sets: session.format === 'circuit' ? session.rounds : exercise.sets,
      }),
      muscles: exercise.muscles,
    })),
    drills: session.warmup.length + session.cooldown.length,
    flags: painFlags(session.exercises, pains, threshold),
  }))

// A logbook id with its Garmin key, when the key is the exercise itself
const exactKey = (id: string, garmin: GarminKey): Array<[string, string]> =>
  garmin.match === 'exact' ? [[id, `${garmin.category}/${garmin.exercise_name}`]] : []

// Each exercise's exact Garmin key by its logbook id: the watch's sets of it then follow on its line
const exactKeysOf = (program: StrengthProgram): ReadonlyMap<string, string> =>
  new Map(
    Arr.flatMap(program.exercises, (exercise) => [
      ...exactKey(exercise.id, exercise.garmin),
      ...(exercise.maison === null
        ? []
        : exactKey(`${exercise.id}_maison`, exercise.maison.garmin)),
    ])
  )

// The muscles in words: the structures' French names without their side, once each
const musclesOf = (ids: ReadonlyArray<string>, labelOf: (id: string) => string) =>
  Arr.join(
    [...new Set(Arr.map(ids, (id) => Str.replace(labelOf(id), /, côté (?:gauche|droit)$/u, '')))],
    ', '
  )

// A programme exercise as the player's steps run it: by its logbook id; in the lighter version
// (`light`) its sets halved, and when swapped its regression's words for the cue, without the
// tempo its own lowering set
const workOf = (
  exercise: Prescribed,
  light: { readonly swap: Swapped | null } | null
): Prescribed => {
  const id = runId(exercise)
  if (light === null) {
    return { ...exercise, id }
  }
  const sets = lightSets(exercise.sets)
  return light.swap === null
    ? { ...exercise, id, sets }
    : { ...exercise, id, sets, cue: light.swap.regression, tempo: null }
}

// The player's view of a programme exercise as prescribed that day
const programExercise = (
  exercise: Prescribed,
  context: {
    readonly done: ReadonlyArray<DoneExercise>
    readonly machine: Machine | null
    readonly body_kg: number | null
    readonly flag: PainFlag | null
    readonly swap: RunExercise['swap']
    readonly labelOf: (id: string) => string
  }
): RunExercise => ({
  id: runId(exercise),
  name: exercise.name,
  cue: exercise.cue,
  load: exercise.load,
  muscles: musclesOf(exercise.primary, context.labelOf),
  regression: exercise.regression,
  harder: null,
  advice: adviseLoad({
    reps: exercise.reps,
    seconds: exercise.seconds,
    load: exercise.load,
    per_side: exercise.per_side,
    equipment: exercise.equipment,
    step_kg: context.machine?.step_kg ?? STEP_KG[exercise.equipment],
    history: context.done,
    start_bw: exercise.start_bw,
    body_kg: context.body_kg,
    painful: context.flag !== null || context.swap !== null,
  }),
  machine: context.machine,
  flag: context.flag,
  swap: context.swap,
  demo: demoOf(
    runId(exercise),
    exercise.name,
    exercise.garmin.match === 'exact' ? exercise.garmin : null
  ),
})

// The player's view of a home exercise
const homeExercise = (
  exercise: HomeExercise,
  context: {
    readonly done: ReadonlyArray<DoneExercise>
    readonly flag: PainFlag | null
  }
): RunExercise => ({
  id: exercise.id,
  name: exercise.name,
  cue: exercise.cue,
  load: 'Au poids du corps.',
  muscles: exercise.muscles,
  regression: exercise.regression,
  harder: exercise.harder,
  advice: adviseLoad({
    reps: exercise.reps,
    seconds: exercise.seconds,
    load: 'Au poids du corps.',
    per_side: exercise.per_side,
    equipment: 'bodyweight',
    step_kg: null,
    history: context.done,
    start_bw: null,
    body_kg: null,
    painful: context.flag !== null,
  }),
  machine: null,
  flag: context.flag,
  swap: null,
  demo: demoOf(exercise.id, exercise.name, null),
})

// A logged session in a line per exercise: "Fente bulgare : 3 × 10 à 12 kg par côté"
const loggedView = (session: LoggedSession): LoggedView => {
  const exercises: Array<{ name: string; sets: Array<LogRow> }> = []
  for (const row of session.sets) {
    const current = exercises.at(-1)
    if (current?.sets[0]?.exercise === row.exercise) {
      current.sets.push(row)
    } else {
      exercises.push({ name: row.name, sets: [row] })
    }
  }
  return {
    time: session.time,
    day: session.day,
    title: session.title,
    minutes: Math.max(
      1,
      Math.round((Date.parse(session.finished) - Date.parse(session.time)) / 60_000)
    ),
    source: session.source,
    exercises: Arr.map(exercises, ({ name, sets }) => ({
      name,
      summary: setsSummary(
        sets,
        Arr.some(sets, (set) => set.side !== null)
      ),
    })),
    volume_kg: Math.round(
      Arr.reduce(session.sets, 0, (sum, set) => sum + (set.weight_kg ?? 0) * (set.reps ?? 0))
    ),
  }
}

// A structure in French when the catalog knows it, else its id
export const labelFrom =
  (catalog: Catalog | null) =>
  (id: string): string => {
    const structure = structureOf(catalog, id)
    return structure === undefined ? id : structureLabel(structure.french, structure.side)
  }

// A sport's family: every run one (a treadmill run replaces the run planned)
const familyOf = (sport: string | null) =>
  sport !== null && /running/u.test(sport) ? 'running' : sport

// A day as the scheduler reads it: its runs (and other sessions) judged by day-type.ts, the
// calendar's entries still to do (one a session done has replaced is done), a strength session
// done or planned, the illness or injury that covers it
export const weekDayOf = (
  day: string,
  done: ReadonlyArray<DoneSession>,
  planned: ReadonlyArray<PlannedSession>,
  z4FloorBpm: number | null,
  blocked: string | null
): WeekDay => {
  const judged = dayType(
    Arr.filter(done, (session) => session.sport !== STRENGTH),
    Arr.filter(planned, (session) => session.sport !== STRENGTH),
    z4FloorBpm
  )
  const doneFamilies = new Set(Arr.map(done, (session) => familyOf(session.sport)))
  return {
    day,
    type: judged.type,
    reason: judged.reason,
    calendar: pipe(
      planned,
      Arr.filter((session) => !doneFamilies.has(familyOf(session.sport))),
      Arr.map((session) => session.name)
    ),
    strength: Arr.some([...done, ...planned], (session) => session.sport === STRENGTH),
    blocked,
  }
}

// Why an illness or an injury keeps strength off a day (status.ts)
const RESTING: Record<RestingKind, string> = {
  ill: 'malade ce jour-là',
  injured: 'blessure déclarée ce jour-là',
}

// The worst pain first, the latest of two as bad
const worstFirst = Order.combine(
  Order.mapInput(Order.flip(Order.Number), (pain: RecentPain) => pain.pain),
  Order.mapInput(Order.flip(Order.String), (pain: RecentPain) => pain.day)
)

// The pains of the pinned notes
const painsOf = (notes: ReadonlyArray<BodyNote>): Array<RecentPain> =>
  Arr.map(notes, (note) => ({
    structure: note.body.structure,
    day: note.day,
    pain: note.body.pain,
  }))

// The pain rule's line on the watch: "Règle des 3/10 (droit fémoral, côté droit 3/10) : …"
const painNote = (flag: PainFlag, labelOf: (id: string) => string) => {
  const [worst] = flag.structures
  return `Règle des 3/10${worst === undefined ? '' : ` (${labelOf(worst.structure)} ${worst.pain}/10)`} : ${flag.exercise} → ${flag.regression}`
}

// The week's proposal from what was read: the placement, a session each slot in the programme's
// order after `lastBefore` (the last session named before a day), its plan, the pain rule, the
// workout for the watch. A slot on a day no phase covers is left out (a recovery week).
export const proposeWeek = (input: {
  readonly program: StrengthProgram
  readonly week: string
  readonly today: string
  readonly variant: Variant
  readonly days: ReadonlyArray<WeekDay>
  readonly lastBefore: (day: string) => string | null
  readonly pains: ReadonlyArray<RecentPain>
  readonly labelOf: (id: string) => string
}): WeekProposal => {
  const { program, week, variant } = input
  const placement = placeSessions({
    week,
    today: input.today,
    days: input.days,
    target: program.sessions_per_week,
    minDaysApart: daysApart(program),
  })
  let last: string | null = null
  const sessions = Arr.flatMap(placement.slots, (slot, index): Array<ProposedSession> => {
    const session = nextSession(program, index === 0 ? input.lastBefore(slot.day) : last)
    last = session
    const plan = sessionPlan(program, session, slot.day, variant)
    if (plan === null) {
      return []
    }
    const pain = painFlags(plan.exercises, input.pains, program.pain_rule.threshold)
    return [
      {
        day: slot.day,
        session,
        reason: slot.reason,
        warning: slot.warning,
        plan,
        pain,
        workout: strengthWorkout(
          plan,
          slot.day,
          Arr.map(pain, (flag) => painNote(flag, input.labelOf))
        ),
      },
    ]
  })
  return { week, variant, placement, sessions }
}

// The next session: the calendar's first from today, else the proposal's first slot from today
export const nextOf = (
  calendar: ReadonlyArray<PlannedStrength>,
  slot: Pick<ProposedSession, 'day' | 'session' | 'workout'> | undefined
): NextSession | null => {
  const [planned] = calendar
  if (planned !== undefined) {
    return { day: planned.day, title: planned.name, from: 'calendar', session: planned.session }
  }
  return slot === undefined
    ? null
    : { day: slot.day, title: slot.workout.name, from: 'proposal', session: slot.session }
}

// Why a programme cannot be saved against the anatomy model's catalog, or null: an unknown
// structure, with the nearest ids
export const unknownStructures = (program: StrengthProgram, catalog: Catalog | null) => {
  if (catalog === null) {
    return null
  }
  const unknown = Arr.flatMap(program.exercises, (exercise) =>
    pipe(
      [...exercise.primary, ...exercise.secondary],
      Arr.filter((id) => structureOf(catalog, id) === undefined),
      Arr.map((id) => {
        const close = closestIds(catalog, id, Str.endsWith(id, '_l') ? 'left' : 'right')
        return `${exercise.id} : ${id} inconnu${close.length === 0 ? '' : ` (proches : ${Arr.join(close, ', ')})`}`
      })
    )
  )
  return unknown.length === 0 ? null : Arr.join(unknown, ' ; ')
}

// The programme's file cannot be read or written (its message says why)
export class StrengthError extends Schema.TaggedError<StrengthError>()('StrengthError', {
  message: Schema.String,
}) {}

const ProgramFile = Schema.fromJsonString(StrengthProgramJson, { space: 2 })
const decodeProgram = Schema.decodeUnknownEffect(ProgramFile)
const encodeProgram = Schema.encodeEffect(ProgramFile)
const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(NoteBodyJson))

const STRENGTH = 'strength_training'

export class Strength extends Context.Service<
  Strength,
  {
    // The programme's file, the programme of 2026-11-24 without one; saved: whether the file exists
    readonly program: Effect.Effect<
      { readonly program: StrengthProgram; readonly saved: boolean },
      StrengthError
    >
    readonly setProgram: (program: StrengthProgram) => Effect.Effect<StrengthProgram, StrengthError>
    // The week of `day` (any of its days), placed and prescribed
    readonly week: (
      day: string,
      variant: Variant
    ) => Effect.Effect<WeekProposal, StrengthError | SqlError.SqlError>
    readonly history: (
      weeks: number
    ) => Effect.Effect<StrengthHistory, StrengthError | SqlError.SqlError>
    readonly view: (
      variant: Variant
    ) => Effect.Effect<StrengthView, StrengthError | SqlError.SqlError>
    // The home page's strength session on `day` (today; the MCP's morning_check may ask another)
    readonly today: (
      day: string
    ) => Effect.Effect<StrengthToday | null, StrengthError | SqlError.SqlError>
    // Every exercise the app runs, with how it is shown done
    readonly library: Effect.Effect<ReadonlyArray<LibraryEntry>, StrengthError>
    // A session for the player: the programme's (A, B… as the phase asks it that day, or the next
    // phase's in a recovery week) or a home session; null when there is none of that id.
    // `regress`: the morning's lighter version (lighter.ts), these exercises regressed with the
    // eccentric and plyometric ones and the pain rule's; null for the session as planned
    readonly run: (
      source: LogSource,
      id: string,
      variant: Variant,
      regress: ReadonlyArray<string> | null
    ) => Effect.Effect<SessionRun | null, StrengthError | SqlError.SqlError>
  }
>()('health/Strength') {
  static readonly layer = Layer.effect(
    Strength,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const database = yield* Database
      const anatomy = yield* Anatomy
      const logbook = yield* Logbook
      const statusStore = yield* Statuses
      const file = path.join(yield* Config.String('DATA_DIR'), PROGRAM_PATH)
      const lock = yield* Semaphore.make(1)
      const { sql } = database

      const broken = (why: string) => new StrengthError({ message: `${PROGRAM_PATH} : ${why}` })

      const program = fs.readFileString(file).pipe(
        Effect.flatMap((text) =>
          Effect.mapError(decodeProgram(text), (error) => broken(error.message))
        ),
        Effect.map((read) => ({ program: read, saved: true })),
        Effect.catchTag('PlatformError', (error) =>
          error.reason._tag === 'NotFound'
            ? Effect.succeed({ program: DEFAULT_PROGRAM, saved: false })
            : Effect.fail(broken(error.message))
        )
      )

      const setProgram = Effect.fn('Strength.setProgram')(function* (next: StrengthProgram) {
        const unknown = unknownStructures(next, yield* readableCatalog(anatomy))
        if (unknown !== null) {
          return yield* new StrengthError({ message: unknown })
        }
        yield* encodeProgram(next).pipe(
          Effect.flatMap((text) => lock.withPermits(1)(writeAtomic(fs, file, `${text}\n`))),
          Effect.mapError((error) => broken(error.message))
        )
        return next
      })

      // The logbook's sessions, newest first
      const loggedSessions = Effect.map(
        sql<LogRow>`
          SELECT session_time, idx, day, finished, source, session, title, exercise, name, set_no,
            side, reps, weight_kg, seconds, effort, target_reps, target_seconds, target_kg, equipment
          FROM strength_log ORDER BY session_time, idx`,
        sessionsOf
      )

      // The watch's sets with a catalog key, newest day first, for the next loads
      const watchSets = sql<{
        day: string
        key: string | null
        reps: number | null
        weight_kg: number | null
        duration_s: number | null
      }>`
        SELECT a.day, s.category || '/' || s.exercise_name AS key, s.reps, s.weight_kg,
          s.duration_s
        FROM strength_sets s JOIN activities a ON a.id = s.activity_id
        WHERE a.sport = ${STRENGTH} AND s.category IS NOT NULL AND s.exercise_name IS NOT NULL
        ORDER BY a.day DESC, s.activity_id, s.idx`

      // The latest weigh-in, for a first load
      const bodyKg = Effect.map(
        sql<{ weight_kg: number }>`
          SELECT weight_kg FROM body WHERE weight_kg IS NOT NULL ORDER BY time DESC LIMIT 1`,
        ([row]) => row?.weight_kg ?? null
      )

      // A day as the scheduler reads it; a session of the logbook the watch did not record is a
      // strength session done too
      const weekDay = Effect.fnUntraced(function* (
        day: string,
        floor: number | null,
        logged: ReadonlyArray<LoggedSession>,
        statuses: ReadonlyArray<StatusPeriod>
      ) {
        const { done, planned } = yield* sessionsOn(day).pipe(
          Effect.provideService(Database, database)
        )
        const typed = pipe(
          logged,
          Arr.filter((session) => session.day === day),
          Arr.map((session): DoneSession => ({
            sport: STRENGTH,
            minutes: (Date.parse(session.finished) - Date.parse(session.time)) / 60_000,
            km: null,
            z45_minutes: 0,
          }))
        )
        const watched = Arr.some(done, (session) => session.sport === STRENGTH)
        const resting = restingOn(statuses, day)
        return weekDayOf(
          day,
          watched ? done : [...done, ...typed],
          planned,
          floor,
          resting === null ? null : RESTING[resting.kind]
        )
      })

      // Every strength session named in the activities, the logbook and the calendar, newest first
      const namedSessions = Effect.map(
        sql<{ day: string; name: string | null; workout_name: string | null }>`
          SELECT day, name, workout_name FROM activities WHERE sport = ${STRENGTH}
          UNION ALL
          SELECT DISTINCT day, 'Renfo ' || session, NULL FROM strength_log
          WHERE source = 'program'
          UNION ALL
          SELECT day, name, NULL FROM planned_workouts WHERE sport = ${STRENGTH}
          ORDER BY day DESC`,
        (rows) =>
          Arr.flatMap(rows, (row) => {
            const id = sessionIdOf(row)
            return id === null ? [] : [{ day: row.day, id }]
          })
      )

      // The pains pinned on the body map in the pain rule's window, in day order
      const painNotes = (today: string, days: number) =>
        Effect.map(
          sql<{ time: string; day: string; text: string; body: string }>`
            SELECT time, day, text, body FROM journal
            WHERE body IS NOT NULL AND day BETWEEN ${addDays(today, -(days - 1))} AND ${today}
            ORDER BY day, time`,
          // The pinned pain is its JSON in the row (journal/note.ts's NoteBody); one the schema no
          // longer reads is left out
          (rows) =>
            pipe(
              rows,
              Arr.map((note) =>
                Option.map(decodeBody(note.body), (body): BodyNote => ({ ...note, body }))
              ),
              Arr.getSomes
            )
        )
      const recentPains = (today: string, days: number) =>
        Effect.map(painNotes(today, days), painsOf)

      const proposal = Effect.fnUntraced(function* (input: {
        readonly program: StrengthProgram
        readonly today: string
        readonly day: string
        readonly variant: Variant
        readonly pains: ReadonlyArray<RecentPain>
        readonly labelOf: (id: string) => string
      }) {
        const week = mondayOf(input.day)
        const floor = yield* z4Floor.pipe(Effect.provideService(Database, database))
        const logged = yield* loggedSessions
        const statuses = yield* statusStore.list
        const days = yield* Effect.forEach(
          Array.from({ length: 9 }, (_, index) => addDays(week, index - 1)),
          (day) => weekDay(day, floor, logged, statuses)
        )
        const named = yield* namedSessions
        return proposeWeek({
          ...input,
          week,
          days,
          lastBefore: (day) =>
            pipe(
              named,
              Arr.findFirst((session) => session.day < day),
              Option.match({ onNone: () => null, onSome: (session) => session.id })
            ),
        })
      })

      const week = Effect.fn('Strength.week')(function* (day: string, variant: Variant) {
        const today = yield* parisToday
        const current = (yield* program).program
        const catalog = yield* readableCatalog(anatomy)
        return yield* proposal({
          program: current,
          today,
          day,
          variant,
          pains: yield* recentPains(today, current.pain_rule.days),
          labelOf: labelFrom(catalog),
        })
      })

      // A catalog key's name: the programme's French one, else Garmin's catalog's; a logged
      // exercise's own (JARVIS/…) the logbook's
      const namer = (current: StrengthProgram, logged: ReadonlyArray<LoggedSession>) => {
        const names = new Map<string, string>()
        const exact = exactKeysOf(current)
        for (const session of logged) {
          for (const row of session.sets) {
            names.set(loggedKey(row.exercise, exact), row.name)
          }
        }
        for (const exercise of current.exercises) {
          names.set(loggedKey(exercise.id, exact), exercise.name)
        }
        for (const entry of EXERCISES) {
          names.set(`${entry.category}/${entry.exercise}`, entry.name)
        }
        for (const exercise of current.exercises) {
          if (exercise.maison !== null) {
            const { category, exercise_name } = exercise.maison.garmin
            names.set(`${category}/${exercise_name}`, exercise.maison.name)
          }
          if (exercise.garmin.match === 'exact') {
            names.set(`${exercise.garmin.category}/${exercise.garmin.exercise_name}`, exercise.name)
          }
        }
        return (key: string) => names.get(key) ?? key
      }

      const historyOf = Effect.fnUntraced(function* (
        current: StrengthProgram,
        today: string,
        weeks: number
      ) {
        const activities = yield* sql<StrengthActivity>`
          SELECT id, day, name, workout_name,
            coalesce(CASE WHEN moving_s > 0 THEN moving_s END, elapsed_s) / 60.0 AS minutes
          FROM activities WHERE sport = ${STRENGTH} ORDER BY day, id`
        const sets = yield* sql<SetRow>`
          SELECT s.activity_id, s.idx, s.category, s.exercise_name, s.reps, s.weight_kg,
            s.duration_s
          FROM strength_sets s JOIN activities a ON a.id = s.activity_id
          WHERE a.sport = ${STRENGTH} ORDER BY s.activity_id, s.idx`
        const logged = yield* loggedSessions
        const exact = exactKeysOf(current)
        const merged = mergeLogged({ activities, sets }, logged, exact)
        const allSets = [...merged.watchSets, ...merged.loggedSets]
        const nameOf = namer(current, logged)
        const keys = [
          ...new Set(
            Arr.flatMap(current.exercises, (exercise) => [
              `${exercise.garmin.category}/${exercise.garmin.exercise_name}`,
              loggedKey(exercise.id, exact),
            ])
          ),
        ]
        return {
          target: current.sessions_per_week,
          weeks: weeklyCounts(
            Arr.map(merged.activities, (activity) => activity.day),
            today,
            weeks
          ),
          total: merged.activities.length,
          progressions: progressions(allSets, merged.activities, keys, nameOf),
          last: lastSession(allSets, merged.activities, nameOf),
          logged: Arr.map(logged.slice(0, 10), (session) => loggedView(session)),
        } satisfies StrengthHistory
      })

      const history = Effect.fn('Strength.history')(function* (weeks: number) {
        return yield* historyOf((yield* program).program, yield* parisToday, weeks)
      })

      const calendarFrom = (today: string) =>
        Effect.map(
          sql<{ day: string; name: string }>`
            SELECT day, name FROM planned_workouts
            WHERE sport = ${STRENGTH} AND day >= ${today} ORDER BY day, id`,
          (rows) =>
            Arr.map(rows, (row) => ({
              ...row,
              session: sessionIdOf({ name: row.name, workout_name: null }),
            }))
        )

      // What the next loads are read from: the logbook, the watch's sets, the machines, the weight
      const runContext = Effect.fnUntraced(function* (current: StrengthProgram) {
        const logged = yield* loggedSessions
        const watch = yield* watchSets
        const exact = exactKeysOf(current)
        return {
          logged,
          machines: yield* logbook.machines,
          body: yield* bodyKg,
          doneFor: (id: string) => doneOf(id, logged, watch, exact.get(id) ?? null),
        }
      })

      const view = Effect.fn('Strength.view')(function* (variant: Variant) {
        const today = yield* parisToday
        const read = yield* program
        const current = read.program
        const catalog = yield* readableCatalog(anatomy)
        const labelOf = labelFrom(catalog)
        const notes = yield* painNotes(today, current.pain_rule.days)
        const pains = painsOf(notes)
        const pinned = bodyHistory(
          { from: addDays(today, -(current.pain_rule.days - 1)), to: today },
          notes,
          catalog
        )
        const propose = (day: string) =>
          proposal({ program: current, today, day, variant, pains, labelOf })
        const weeks = [yield* propose(today), yield* propose(addDays(mondayOf(today), 7))] as const
        const calendar = yield* calendarFrom(today)
        const slot = pipe(
          weeks,
          Arr.flatMap((proposed) => proposed.sessions),
          Arr.findFirst((s) => s.day >= today),
          Option.getOrUndefined
        )
        // The week's exercises; both sessions when the week places none
        const sessionsOfWeek = weeks[0].sessions.length > 0 ? weeks[0].sessions : weeks[1].sessions
        const exercises =
          sessionsOfWeek.length > 0
            ? Arr.flatMap(sessionsOfWeek, (session) => session.plan.exercises)
            : Arr.flatMap(
                current.sessions,
                (session) => sessionPlan(current, session.id, today, variant)?.exercises ?? []
              )
        const flags = painFlags(
          [...new Map(Arr.map(exercises, (exercise) => [exercise.id, exercise])).values()],
          pains,
          current.pain_rule.threshold
        )
        const worked = Arr.map([...workedStructures(exercises)], ([structure, role]) => ({
          structure,
          role,
        }))
        const worst = Arr.sort([...worstPains(pains).values()], worstFirst)
        const shownDay = shownDayOf(current, today)
        const plans = Arr.flatMapNullishOr(current.sessions, (session) =>
          sessionPlan(current, session.id, shownDay, variant)
        )
        const places = Rec.fromEntries(
          Arr.map(current.sessions, (session) => [
            session.id,
            placeOf(
              session,
              sessionPlan(current, session.id, shownDay, 'gym'),
              sessionPlan(current, session.id, shownDay, 'maison')
            ),
          ])
        )
        const context = yield* runContext(current)
        const loads = Rec.fromEntries(
          Arr.map(
            [
              ...new Map(
                pipe(
                  plans,
                  Arr.flatMap((plan) => plan.exercises),
                  Arr.map((exercise) => [runId(exercise), exercise])
                )
              ).values(),
            ],
            (exercise) => {
              const id = runId(exercise)
              const advice = programExercise(exercise, {
                done: context.doneFor(id),
                machine: context.machines[id] ?? null,
                body_kg: context.body,
                flag:
                  Option.getOrUndefined(
                    Arr.findFirst(flags, (flag) => flag.exercise_id === exercise.id)
                  ) ?? null,
                swap: null,
                labelOf,
              }).advice
              return [id, advice]
            }
          )
        )
        const labels = Rec.fromEntries(
          Arr.map(
            [
              ...new Set([
                ...Arr.flatMap(current.exercises, (exercise) => [
                  ...exercise.primary,
                  ...exercise.secondary,
                ]),
                ...Arr.map(worst, (p) => p.structure),
              ]),
            ],
            (id) => [id, labelOf(id)]
          )
        )
        return {
          today,
          variant,
          program: current,
          saved: read.saved,
          phase: phaseOn(current.phases, today),
          plans,
          weeks,
          calendar,
          next: nextOf(calendar, slot),
          history: yield* historyOf(current, today, HISTORY_WEEKS),
          pains: Arr.map(worst, (pain) => ({ ...pain, label: labelOf(pain.structure) })),
          pins: pinned.pins,
          flags,
          worked,
          labels,
          loads,
          places,
          home: homeViews(pains, current.pain_rule.threshold),
          logged: Arr.map(context.logged.slice(0, 10), (session) => loggedView(session)),
          machines: context.machines,
        } satisfies StrengthView
      })

      const today = Effect.fn('Strength.today')(function* (day: string) {
        const planned = Option.getOrUndefined(
          Arr.findFirst(yield* calendarFrom(day), (entry) => entry.day === day)
        )
        const current = (yield* program).program
        const pains = yield* recentPains(day, current.pain_rule.days)
        const where = (id: string | null) => {
          const session = Option.getOrUndefined(
            Arr.findFirst(current.sessions, (known) => known.id === id)
          )
          return session === undefined
            ? null
            : placeOf(
                session,
                sessionPlan(current, session.id, day, 'gym'),
                sessionPlan(current, session.id, day, 'maison')
              )
        }
        if (planned !== undefined) {
          const plan =
            planned.session === null ? null : sessionPlan(current, planned.session, day, 'gym')
          const flags =
            plan === null ? [] : painFlags(plan.exercises, pains, current.pain_rule.threshold)
          return {
            from: 'calendar',
            title: planned.name,
            exercises: Arr.map(plan?.exercises ?? [], (exercise) => exercise.name),
            flags: flags.length,
            moves: movesOf(plan?.exercises ?? [], flags),
            session: plan === null ? null : planned.session,
            place: plan === null ? null : where(planned.session),
            min_days_apart: daysApart(current),
          } satisfies StrengthToday
        }
        const proposed = Option.getOrUndefined(
          Arr.findFirst(
            (yield* proposal({
              program: current,
              today: day,
              day,
              variant: 'gym',
              pains,
              labelOf: labelFrom(null),
            })).sessions,
            (session) => session.day === day
          )
        )
        return proposed === undefined
          ? null
          : ({
              from: 'proposal',
              title: proposed.workout.name,
              exercises: Arr.map(proposed.plan.exercises, (exercise) => exercise.name),
              flags: proposed.pain.length,
              moves: movesOf(proposed.plan.exercises, proposed.pain),
              session: proposed.session,
              place: where(proposed.session),
              min_days_apart: daysApart(current),
            } satisfies StrengthToday)
      })

      const run = Effect.fn('Strength.run')(function* (
        source: LogSource,
        id: string,
        variant: Variant,
        regress: ReadonlyArray<string> | null
      ) {
        const today = yield* parisToday
        const current = (yield* program).program
        const pains = yield* recentPains(today, current.pain_rule.days)
        const threshold = current.pain_rule.threshold
        const context = yield* runContext(current)
        if (source === 'program') {
          const day = shownDayOf(current, today)
          const plan = sessionPlan(current, id, day, variant)
          if (plan === null) {
            return null
          }
          const place = placeOf(
            plan.session,
            sessionPlan(current, id, day, 'gym'),
            sessionPlan(current, id, day, 'maison')
          )
          const labelOf = labelFrom(yield* readableCatalog(anatomy))
          const flags = painFlags(plan.exercises, pains, threshold)
          const lighter =
            regress === null
              ? null
              : lighterSession(
                  Arr.map(movesOf(plan.exercises, flags), (move) => ({
                    ...move,
                    flagged: move.flagged || Arr.contains(regress, move.id),
                  }))
                )
          const swapOf = (exercise: Prescribed) =>
            lighter === null
              ? null
              : Option.getOrNull(Arr.findFirst(lighter.swapped, (swap) => swap.id === exercise.id))
          const exercises = Arr.map(plan.exercises, (exercise) =>
            programExercise(exercise, {
              done: context.doneFor(runId(exercise)),
              machine: context.machines[runId(exercise)] ?? null,
              body_kg: context.body,
              flag:
                Option.getOrUndefined(
                  Arr.findFirst(flags, (flag) => flag.exercise_id === exercise.id)
                ) ?? null,
              swap: swapOf(exercise),
              labelOf,
            })
          )
          const steps = programSteps(
            Arr.map(plan.exercises, (exercise) =>
              workOf(exercise, lighter === null ? null : { swap: swapOf(exercise) })
            ),
            variant
          )
          return {
            source,
            session: plan.session.id,
            title: `Séance ${plan.session.id} · ${plan.session.name}`,
            subtitle: `${plan.phase.label} · ${variant === 'gym' ? 'à la salle' : 'à la maison'}${lighter === null ? '' : ' · version allégée'}`,
            variant,
            place,
            minutes: sessionMinutes(steps),
            light: regress,
            note: null,
            steps,
            exercises: Rec.fromEntries(Arr.map(exercises, (exercise) => [exercise.id, exercise])),
          } satisfies SessionRun
        }
        const session = homeSession(id)
        if (session === null) {
          return null
        }
        const flags = painFlags(session.exercises, pains, threshold)
        const steps = homeSteps(session)
        return {
          source,
          session: session.id,
          title: session.name,
          subtitle: session.focus,
          variant: null,
          place: null,
          minutes: sessionMinutes(steps),
          light: null,
          note: HOME_EQUIPMENT_NOTE,
          steps,
          exercises: Rec.fromEntries(
            Arr.map(session.exercises, (exercise) => [
              exercise.id,
              homeExercise(exercise, {
                done: context.doneFor(exercise.id),
                flag:
                  Option.getOrUndefined(
                    Arr.findFirst(flags, (flag) => flag.exercise_id === exercise.id)
                  ) ?? null,
              }),
            ])
          ),
        } satisfies SessionRun
      })

      const library = Effect.gen(function* () {
        const today = yield* parisToday
        const current = (yield* program).program
        return libraryOf(current, shownDayOf(current, today))
      })

      return Strength.of({ program, setProgram, week, history, view, today, run, library })
    })
  )
}

// For the MCP: a proposal without the plans' internals, its workouts as the watch will show them
export const proposalOf = (proposal: WeekProposal) => ({
  week: proposal.week,
  variant: proposal.variant,
  already: proposal.placement.already,
  missing: proposal.placement.missing,
  rejected: proposal.placement.rejected,
  sessions: Arr.map(proposal.sessions, (session) => ({
    day: session.day,
    session: session.session,
    phase: session.plan.phase.label,
    reason: session.reason,
    warning: session.warning,
    pain_rule: session.pain,
    workout_name: session.workout.name,
    exercises: Arr.map(session.plan.exercises, (exercise) => ({
      id: exercise.id,
      name: exercise.name,
      sets: exercise.sets,
      reps: exercise.reps,
      seconds: exercise.seconds,
      per_side: exercise.per_side,
      tempo: exercise.tempo,
      load: exercise.load,
      garmin: exercise.garmin,
    })),
  })),
})
