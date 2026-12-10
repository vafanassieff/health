import { Array as Arr, pipe } from 'effect'

import { EQUIPMENT_LABEL, kgLabel } from '../../strength/loads.ts'
import type { Step } from '../../strength/steps.ts'
import type { RunExercise } from '../../strength/strength.ts'

// The player's words for a step: which set it is, what it asks, the load to put on

const SIDE = { left: 'côté gauche', right: 'côté droit' } as const
const BLOCK = { warmup: 'Échauffement', main: 'Séance', cooldown: 'Étirements' } as const

const joined = (parts: ReadonlyArray<string | null>) =>
  pipe(
    parts,
    Arr.filter((part) => part !== null),
    Arr.join(' · ')
  )

// "Série 2 sur 3 · côté gauche", a circuit's "Tour 2 sur 3"; a drill's block
export const setLabel = (step: Step) =>
  step.block === 'main'
    ? joined([
        step.round === null
          ? `Série ${step.set} sur ${step.sets}`
          : `Tour ${step.round} sur ${step.sets}`,
        step.side === null ? null : SIDE[step.side],
      ])
    : BLOCK[step.block]

// "10 répétitions · tempo 3-0-3", "30 s"
export const targetLabel = (step: Step, exercise: RunExercise | undefined) => {
  const reps = exercise?.advice.reps ?? step.reps
  const seconds = exercise?.advice.seconds ?? step.seconds
  return joined([
    reps === null ? `${seconds ?? 0} s` : `${reps} répétitions`,
    step.tempo === null ? null : `tempo ${step.tempo}`,
  ])
}

// "3 × 10 par côté · tempo 3-0-3"
export const doseText = (step: Step, exercise: RunExercise) => {
  const reps = exercise.advice.reps ?? step.reps
  const seconds = exercise.advice.seconds ?? step.seconds
  return joined([
    `${step.sets} × ${reps ?? `${seconds ?? 0} s`}${step.side === null ? '' : ' par côté'}`,
    step.tempo === null ? null : `tempo ${step.tempo}`,
  ])
}

// "12 kg par main · haltères", the equipment alone without a load
export const loadLabel = (exercise: RunExercise, kg: number | null) =>
  kg === null
    ? EQUIPMENT_LABEL[exercise.advice.equipment]
    : `${kgLabel(kg)}${exercise.advice.per_hand ? ' par main' : ''} · ${EQUIPMENT_LABEL[exercise.advice.equipment]}`
