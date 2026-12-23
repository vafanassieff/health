import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'
import type { Decision } from '../../morning/decision.ts'
import type { Morning } from '../../morning/morning.ts'
import { MEASURE_LABELS } from '../../today.ts'
import type { Light, Measure, Verdict } from '../../today.ts'

import { isOff, measureFraction, shownLimit, shownReasons } from './gauge.ts'
import { StatusLine, statusKey } from './status-line.ts'

// The verdict on the night (the `today` part of the home page): the light and the morning's
// decision (what to do today, the line the MCP's morning_check says too) with its reasons, beside a
// gauge of the two measures against their normal

// The light as words too, never as a color alone; what to do is the decision's
const LIGHTS: Record<Light, { readonly label: string; readonly status: string }> = {
  green: { label: 'Feu vert', status: 'good' },
  orange: { label: 'Facile seulement', status: 'wait' },
  red: { label: 'Repos ou très facile', status: 'bad' },
}

type Judged = Extract<Verdict, { kind: 'judged' }>

// The gauge's measures, in ring order, outer first: the legend lists them in that order
const MEASURES = [
  { key: 'hrv', label: MEASURE_LABELS.hrv, unit: 'ms', r: 66, color: 'var(--series-1)' },
  {
    key: 'resting_hr',
    label: MEASURE_LABELS.resting_hr,
    unit: 'bpm',
    r: 50,
    color: 'var(--series-3)',
  },
] as const

// Garmin's recovery when it does not hold the day back (over 12 h it is one of the reasons)
const recoveryLine = (left: number | null) => {
  if (left === null || left > 12) {
    return null
  }
  return left === 0
    ? 'récupération Garmin terminée'
    : `récupération Garmin : encore ${fmt(left)} h, sous les 12 h qui retiennent`
}

// One measure's ring: its track, its arc and two ticks, where its normal and its limit fall
const MeasureArc = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string
    readonly measure: Measure
    readonly r: number
    readonly color: string
  }
) => {
  const { color, measure, r } = options
  const length = 2 * Math.PI * r
  const fraction = measureFraction(measure)
  const circle = { cx: '90', cy: '90', r: String(r), fill: 'none', 'stroke-width': '8' }
  return h.g.key(options.key).children(
    h.circle.attrs({ ...circle, stroke: 'var(--grid)' }),
    fraction > 0 &&
      h.circle.attrs({
        ...circle,
        stroke: color,
        'stroke-dasharray': `${fraction * length} ${length}`,
        transform: 'rotate(-90 90 90)',
      }),
    pipe(
      [measure.limit, measure.normal],
      Arr.map((at) => measureFraction({ ...measure, value: at })),
      Arr.map((tick) =>
        h.line.key(String(tick)).attrs({
          x1: '90',
          y1: String(90 - r - 5),
          x2: '90',
          y2: String(90 - r - 10),
          stroke: 'var(--ink-2)',
          'stroke-width': '2',
          transform: `rotate(${tick * 360} 90 90)`,
        })
      )
    )
  )
}

// The verdict as rings: the light's color around, each measured value's arc inside (a missing one
// draws no ring; the legend beside it carries the words and the values)
const Gauge = <M>(h: Html.H<M>, verdict: Pick<Judged, 'light' | 'hrv' | 'resting_hr'>) =>
  h.svg
    .class('gauge status', LIGHTS[verdict.light].status)
    .attrs({ viewBox: '-8 -8 196 196', 'aria-hidden': 'true' })
    .children(
      h.circle.class('ring').attrs({
        cx: '90',
        cy: '90',
        r: '84',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '6',
      }),
      Arr.map(MEASURES, (m) => {
        const measure = verdict[m.key]
        return measure !== null && MeasureArc(h, { key: m.key, measure, r: m.r, color: m.color })
      })
    )

// What to do today, and why: `before`, the night's own reasons the legend does not give
const DecisionLines = <M>(h: Html.H<M>, decision: Decision, before: ReadonlyArray<string>) => {
  const why = [...before, ...decision.why]
  return [
    h.p.class('decision').children(decision.text),
    why.length > 0 &&
      h.ul.class('decision-why').children(Arr.map(why, (line) => h.li.key(line).children(line))),
  ]
}

// The night's light and the morning's decision; the status period the morning reads, and its end,
// close the card
export const VerdictCard = <M>(
  h: Html.H<M>,
  morning: Pick<Morning, 'day' | 'verdict' | 'decision' | 'status'>
) => {
  const { verdict, decision } = morning
  const status =
    morning.status !== null &&
    StatusLine(h, {
      key: statusKey(morning.status),
      props: { status: morning.status, today: morning.day },
    })
  if (verdict.kind === 'no-night') {
    return h.div
      .class('card')
      .children(
        h.span.class('status wait').children('Nuit pas encore synchronisée'),
        DecisionLines(h, decision, []),
        h.p.class('note').children('Synchronise ta montre : la décision se fera sur ta nuit.'),
        status
      )
  }
  if (verdict.kind === 'too-few') {
    return h.div
      .class('card')
      .children(
        h.span.class('status wait').children('Pas assez de données'),
        DecisionLines(h, decision, []),
        h.p
          .class('note')
          .children(
            `Il faut 7 nuits sur les 28 derniers jours pour connaître ta normale : HRV ${verdict.nights.hrv}, FC au repos ${verdict.nights.resting_hr}.`
          ),
        status
      )
  }
  const light = LIGHTS[verdict.light]
  const recovery = recoveryLine(verdict.recovery_h)
  return h.div.class('card').children(
    h.div.class('row verdict').children(
      Gauge(h, verdict),
      h.div.class('verdict-text').children(
        h.span.class('status', light.status).children(light.label),
        DecisionLines(h, decision, shownReasons(verdict)),
        h.p.class('legend').children(
          Arr.map(MEASURES, (m) => {
            const measure = verdict[m.key]
            return h.span
              .key(m.key)
              .children(
                h.i.style({ background: m.color }),
                measure === null
                  ? `${m.label} –`
                  : `${m.label} ${fmt(measure.value)} ${m.unit}${isOff(measure) ? ', hors normale' : ''} (normale ${fmt(measure.normal)}, seuil ${fmt(shownLimit(measure), 1)})`
              )
          }),
          recovery !== null && h.span(recovery)
        )
      )
    ),
    status
  )
}
