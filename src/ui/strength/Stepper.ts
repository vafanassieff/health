import { String as Str } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'

import { stepped, typedNumber } from './run.ts'

// A number typed or stepped one tap at a time: a load, the reps done, a machine's steps
export const Stepper = <M>(
  h: Html.H<M>,
  options: {
    readonly label: string
    readonly value: number | null
    readonly step: number
    readonly unit: string
    readonly onChange: (value: number | null) => M
  }
) => {
  const { label, value, step, unit, onChange } = options
  return h.div.class('stepper').children(
    h.span.class('stepper-label').children(label),
    h.div.class('stepper-row').children(
      h.button
        .attrs({ type: 'button', 'aria-label': `${label} : moins ${fmt(step, 2)}` })
        .class('secondary')
        .on('click', onChange(stepped(value, -step)))
        .children('−'),
      h.input
        .attrs({ inputmode: 'decimal', 'aria-label': label })
        .value(value === null ? '' : Str.replace(String(value), '.', ','))
        .on('input', ({ value: typed }) => onChange(typedNumber(typed))),
      h.span.class('stepper-unit').children(unit),
      h.button
        .attrs({ type: 'button', 'aria-label': `${label} : plus ${fmt(step, 2)}` })
        .class('secondary')
        .on('click', onChange(stepped(value, step)))
        .children('+')
    )
  )
}
