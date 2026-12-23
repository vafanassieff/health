import { Array as Arr, Number as Num } from 'effect'

import { MEASURE_LABELS, offReason } from '../../today.ts'
import type { Measure, Verdict } from '../../today.ts'

// The Today gauge's numbers, without I/O: where tonight's value sits on the verdict's own scale,
// and the limit as the legend shows it

// 0.5 on the normal, 0.25 on the verdict's limit, toward 0 worse, toward 1 better, clamped. The
// limit is at least 2.5 from the rounded normal, never on it.
export const measureFraction = ({ value, normal, limit }: Measure) =>
  Num.clamp(0.5 - (0.25 * (value - normal)) / (limit - normal), { minimum: 0, maximum: 1 })

// The limit to 0.1, rounded away from the normal: a whole-number reading is past the shown limit
// exactly when it is past the real one, so the legend never contradicts the light
export const shownLimit = ({ limit, normal }: Pick<Measure, 'limit' | 'normal'>) =>
  (limit < normal ? Math.floor : Math.ceil)(limit * 10) / 10

// Past its limit, on its worse side: where the verdict calls it off
export const isOff = (measure: Measure) => measureFraction(measure) <= 0.25

// The verdict's reasons the legend does not already give: a measure off its normal is there, with
// its value, its normal and its limit
export const shownReasons = (
  verdict: Pick<Extract<Verdict, { kind: 'judged' }>, 'reasons' | 'hrv' | 'resting_hr'>
): Array<string> => {
  const inLegend = Arr.flatMap(['hrv', 'resting_hr'] as const, (key) => {
    const measure = verdict[key]
    return measure === null ? [] : [offReason(MEASURE_LABELS[key], measure)]
  })
  return Arr.filter(verdict.reasons, (reason) => !Arr.contains(inLegend, reason))
}
