import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { HIGH_MG, MIN_NIGHTS } from '../../caffeine/sleep.ts'
import type { CaffeineVsSleep, MetricGap, MetricKey } from '../../caffeine/sleep.ts'
import { fmt } from '../../format.ts'

// The nights with more than 50 mg left at sleep onset against the others, once there are enough
// of each (caffeine/sleep.ts): the caffeine part's, on /analyses beside the rest of the nights'
// analysis, on /cafe while the sleep part is off

const METRICS: Record<MetricKey, { readonly label: string; readonly unit: string }> = {
  sleep_score: { label: 'Score de sommeil', unit: '' },
  hrv: { label: 'HRV', unit: ' ms' },
  resting_hr: { label: 'FC au repos', unit: ' bpm' },
  deep_min: { label: 'Sommeil profond', unit: ' min' },
}

const signOf = (value: number) => {
  if (value > 0) {
    return '+'
  }
  return value < 0 ? '−' : ''
}

const signed = (value: number, unit: string) => `${signOf(value)}${fmt(Math.abs(value), 1)}${unit}`

const GapRow = <M>(h: Html.H<M>, gap: MetricGap) => {
  const { label, unit } = METRICS[gap.key]
  if (gap.kind === 'too-few') {
    return h.tr
      .key(gap.key)
      .children(
        h.td(label),
        h.td
          .attr('colspan', '3')
          .class('muted')
          .children(`pas assez de nuits mesurées (${gap.high_n} et ${gap.low_n} sur ${MIN_NIGHTS})`)
      )
  }
  return h.tr
    .key(gap.key)
    .children(
      h.td(label),
      h.td
        .class('num')
        .children(
          `${fmt(gap.high.mean, 1)}${unit} `,
          h.small.class('muted').children(`n=${gap.high.n}`)
        ),
      h.td
        .class('num')
        .children(
          `${fmt(gap.low.mean, 1)}${unit} `,
          h.small.class('muted').children(`n=${gap.low.n}`)
        ),
      h.td.class('num').children(signed(gap.diff, unit))
    )
}

export const SleepComparison = <M>(h: Html.H<M>, sleep: CaffeineVsSleep) =>
  h.section
    .key('caffeine')
    .class('card')
    .children(
      h.h2('Caféine et sommeil'),
      h.p
        .class('sub')
        .children(
          `Les nuits avec plus de ${HIGH_MG} mg encore dans le corps à l'endormissement (estimé au début de la nuit selon Garmin) contre les autres. Une association, jamais une cause. Le temps d'endormissement n'est pas dans les données Garmin : il n'est pas comparé.`
        ),
      sleep.kind === 'too-few'
        ? h.p
            .class('note')
            .children(
              `Pas encore assez de nuits : ${sleep.high} / ${sleep.needed} avec plus de ${HIGH_MG} mg, ${sleep.low} / ${sleep.needed} avec ${HIGH_MG} mg ou moins. Les nuits comptent à partir du surlendemain de ton premier café noté.`
            )
        : h.div.class('table-wrap').children(
            h.table(
              h.caption.class('sr-only').children(
                `Plus de ${HIGH_MG} mg à l'endormissement est associé à : ${pipe(
                  sleep.metrics,
                  Arr.flatMap((gap) =>
                    gap.kind === 'compared'
                      ? [`${METRICS[gap.key].label} ${signed(gap.diff, METRICS[gap.key].unit)}`]
                      : []
                  ),
                  Arr.join(', ')
                )}`
              ),
              h.thead(
                h.tr(
                  h.th('Mesure'),
                  h.th.class('num').children(`> ${HIGH_MG} mg (${sleep.high} nuits)`),
                  h.th.class('num').children(`≤ ${HIGH_MG} mg (${sleep.low} nuits)`),
                  h.th.class('num').children('Écart')
                )
              ),
              h.tbody(Arr.map(sleep.metrics, (gap) => GapRow(h, gap)))
            )
          )
    )
