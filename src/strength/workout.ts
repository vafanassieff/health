import { Array as Arr, DateTime, Option, String as Str, pipe } from 'effect'

import type { StepInput, TopStepInput, WorkoutInput } from '../garmin/workout-builder.ts'

import type { Prescribed, SessionPlan } from './program.ts'

// A programme session as a Garmin strength workout, without I/O: the input workout-builder.ts
// turns into Garmin's JSON (create_workout's), one repeat group per exercise (its sets: each side,
// then the rest), the tempo and the load in each step's note, the real exercise named there when
// the watch shows the catalog's closest one

const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'] as const

// "Renfo A - lun 30/11 - Lourd et lent", as the run plans are named
export const workoutName = (plan: Pick<SessionPlan, 'session' | 'variant'>, day: string) => {
  const weekday = Option.match(DateTime.make(`${day}T00:00:00Z`), {
    onNone: () => '',
    onSome: (date) => WEEKDAYS[DateTime.getPartUtc(date, 'weekDay')] ?? '',
  })
  const date = `${Str.slice(day, 8, 10)}/${Str.slice(day, 5, 7)}`
  const home = plan.variant === 'maison' ? ' (maison)' : ''
  return `Renfo ${plan.session.id} - ${weekday} ${date} - ${plan.session.name}${home}`
}

const noteOf = (exercise: Prescribed, side: string | null) =>
  pipe(
    [
      exercise.garmin.match === 'closest' ? exercise.name : null,
      side,
      exercise.tempo === null ? null : `tempo ${exercise.tempo}`,
      exercise.load,
    ],
    Arr.filter((part) => part !== null),
    Arr.join(' · ')
  )

const stepsOf = (exercise: Prescribed): TopStepInput => {
  const sides = exercise.per_side ? ['gauche', 'droite'] : [null]
  const work = Arr.map(sides, (side): StepInput => ({
    category: exercise.garmin.category,
    exercise_name: exercise.garmin.exercise_name,
    ...(exercise.reps === null ? { duration: exercise.seconds ?? 30 } : { reps: exercise.reps }),
    note: noteOf(exercise, side),
  }))
  const rest: Array<StepInput> =
    exercise.rest_s > 0 ? [{ kind: 'rest', duration: exercise.rest_s }] : []
  return { repeat: exercise.sets, steps: [...work, ...rest] }
}

// `painNotes`: the pain rule's regressions that day, read on the watch before starting
export const strengthWorkout = (
  plan: SessionPlan,
  day: string,
  painNotes: ReadonlyArray<string>
): WorkoutInput => ({
  name: workoutName(plan, day),
  sport: 'strength_training',
  description: pipe(
    [
      `${plan.phase.label}. ${plan.session.focus}.`,
      plan.variant === 'maison'
        ? 'Échauffement 5 min (marche genoux hauts, jumping jacks, squats) avant ; douleur ≤ 3/10 pendant et le lendemain.'
        : 'Échauffement 5–10 min (vélo, rameur) avant ; douleur ≤ 3/10 pendant et le lendemain.',
      ...painNotes,
    ],
    Arr.join(' '),
    Str.slice(0, 1000)
  ),
  steps: Arr.map(plan.exercises, stepsOf),
})
