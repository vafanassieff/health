import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'
import type { Light, Measure, Verdict } from '../../today.ts'

import { measureFraction, shownLimit } from './gauge.ts'

// The verdict on the night (the `today` part of the home page): the light, its advice and its
// reasons, beside a gauge of the two measures against their normal

// The light as words too, never as a color alone
const LIGHTS: Record<
  Light,
  { readonly label: string; readonly status: string; readonly advice: string }
> = {
  green: { label: 'Feu vert', status: 'good', advice: 'La séance prévue peut se faire.' },
  orange: {
    label: 'Facile seulement',
    status: 'wait',
    advice: "Pas d'intensité aujourd'hui : footing facile, vélo, renforcement léger.",
  },
  red: {
    label: 'Repos ou très facile',
    status: 'bad',
    advice: 'Récupère : repos, marche ou vélo très tranquille.',
  },
}

type Judged = Extract<Verdict, { kind: 'judged' }>

// The gauge's measures, in ring order, outer first: the legend lists them in that order
const MEASURES = [
  { key: 'hrv', label: 'HRV', unit: 'ms', r: 66, color: 'var(--series-1)' },
  { key: 'resting_hr', label: 'FC au repos', unit: 'bpm', r: 50, color: 'var(--series-3)' },
] as const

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

export const VerdictCard = <M>(h: Html.H<M>, verdict: Verdict) => {
  if (verdict.kind === 'no-night') {
    return h.div
      .class('card')
      .children(
        h.span.class('status wait').children('Nuit pas encore synchronisée'),
        h.p.class('note').children("Pas encore de nuit aujourd'hui : synchronise ta montre.")
      )
  }
  if (verdict.kind === 'too-few') {
    return h.div
      .class('card')
      .children(
        h.span.class('status wait').children('Pas assez de données'),
        h.p
          .class('note')
          .children(
            `Il faut 7 nuits sur les 28 derniers jours pour connaître ta normale : HRV ${verdict.nights.hrv}, FC au repos ${verdict.nights.resting_hr}.`
          )
      )
  }
  const light = LIGHTS[verdict.light]
  return h.div.class('card').children(
    h.div.class('row verdict').children(
      Gauge(h, verdict),
      h.div.class('verdict-text').children(
        h.span.class('status', light.status).children(light.label),
        h.p.class('note').children(light.advice),
        verdict.reasons.length > 0 &&
          h.ul(Arr.map(verdict.reasons, (reason) => h.li.key(reason).children(reason))),
        h.p.class('legend').children(
          Arr.map(MEASURES, (m) => {
            const measure = verdict[m.key]
            return h.span
              .key(m.key)
              .children(
                h.i.style({ background: m.color }),
                measure === null
                  ? `${m.label} –`
                  : `${m.label} ${fmt(measure.value)} ${m.unit} (normale ${fmt(measure.normal)}, seuil ${fmt(shownLimit(measure), 1)})`
              )
          }),
          h.span(`récupération ${fmt(verdict.recovery_h)} h`)
        )
      )
    )
  )
}
