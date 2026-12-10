import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { CaffeineView } from '../../api/views.ts'
import { BEDTIME_LEFT_MG, HALF_LIFE_H } from '../../caffeine/kinetics.ts'
import {
  type CaffeineVsSleep,
  HIGH_MG,
  type MetricGap,
  type MetricKey,
  MIN_NIGHTS,
} from '../../caffeine/sleep.ts'
import { clock, dayLabel, fmt } from '../../components/format.ts'
import { CafeCard } from '../caffeine/CafeCard.ts'
import { LineChart } from '../charts/LineChart.ts'
import { shortDay } from '../charts/shared.ts'
import { StackedColumns } from '../charts/StackedColumns.ts'
import { GetCaffeine } from '../queries/GetCaffeine.ts'

// Caffeine: today's card, its curve in the body to bedtime, 30 days of mg and of last coffees
// against the cut-off, and the nights compared once there are enough. The mg left are estimates
// (caffeine/kinetics.ts), the comparison an association (caffeine/sleep.ts).

// Minutes after midnight as 13:52 (format.ts's clock counts from noon)
const atMinute = (minutes: number) => clock(minutes - 720)

const DAY_SERIES = [{ key: 'mg', label: 'Caféine', color: 'var(--series-1)' }]

const METRICS: Record<MetricKey, { readonly label: string; readonly unit: string }> = {
  sleep_score: { label: 'Score de sommeil', unit: '' },
  hrv: { label: 'HRV', unit: ' ms' },
  resting_hr: { label: 'FC au repos', unit: ' bpm' },
  deep_min: { label: 'Sommeil profond', unit: ' min' },
}

const signed = (value: number, unit: string) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${fmt(Math.abs(value), 1)}${unit}`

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

const SleepComparison = <M>(h: Html.H<M>, sleep: CaffeineVsSleep) =>
  h.section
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
        : h.div
            .class('table-wrap')
            .children(
              h.table(
                h.caption
                  .class('sr-only')
                  .children(
                    `Plus de ${HIGH_MG} mg à l'endormissement est associé à : ${sleep.metrics
                      .flatMap((gap) =>
                        gap.kind === 'compared'
                          ? [`${METRICS[gap.key].label} ${signed(gap.diff, METRICS[gap.key].unit)}`]
                          : []
                      )
                      .join(', ')}`
                  ),
                h.thead(
                  h.tr(
                    h.th('Mesure'),
                    h.th.class('num').children(`> ${HIGH_MG} mg (${sleep.high} nuits)`),
                    h.th.class('num').children(`≤ ${HIGH_MG} mg (${sleep.low} nuits)`),
                    h.th.class('num').children('Écart')
                  )
                ),
                h.tbody(sleep.metrics.map((gap) => GapRow(h, gap)))
              )
            )
    )

const Loaded = <M>(h: Html.H<M>, page: CaffeineView) => {
  const { today } = page
  const lastDays = page.days.filter((day) => day.last_min !== null)
  const late = lastDays.filter((day) => (day.last_min ?? 0) > page.cutoff_min).length
  return [
    h.p
      .class('sub')
      .children(
        `Ce que tu bois, ce qu'il en reste au coucher (${today.bedtime.clock}) et tes nuits. Les mg restants sont une estimation (demi-vie moyenne de ${HALF_LIFE_H} h selon l'EFSA 2015, entre ~2 et ~10 h selon les personnes), pas une mesure.`
      ),

    h.div.class('grid cols-2').children(
      CafeCard(h, { props: { today } }),
      h.div.class('card').children(
        h.h2("Aujourd'hui dans le corps"),
        h.figure(
          h.figcaption
            .class('note')
            .children(
              `~${fmt(today.now_mg)} mg maintenant, ~${fmt(today.bedtime_mg)} mg au coucher (${today.bedtime.clock}) ; la bande : ${BEDTIME_LEFT_MG} mg ou moins.`
            ),
          LineChart(h, {
            key: 'curve',
            props: {
              points: page.curve.map((point) => ({
                key: point.at,
                label: point.clock,
                tick: point.clock,
                value: point.mg,
                lo: 0,
                hi: BEDTIME_LEFT_MG,
              })),
              color: 'var(--series-1)',
              format: { kind: 'number', unit: 'mg' },
              title: 'Caféine estimée',
              bandLabel: `${BEDTIME_LEFT_MG} mg ou moins`,
              height: 160,
            },
          })
        )
      )
    ),

    h.section.class('card').children(
      h.h2('30 jours'),
      h.figure(
        h.figcaption
          .class('note')
          .children(
            `${fmt(page.days.reduce((sum, day) => sum + day.mg, 0))} mg en 30 jours ; dernier café après le seuil (${atMinute(page.cutoff_min)}) ${late} jour${late > 1 ? 's' : ''} sur ${lastDays.length}.`
          ),
        StackedColumns(h, {
          key: 'days',
          props: {
            columns: page.days.map((day) => ({
              key: day.day,
              label: dayLabel(day.day),
              tick: shortDay(day.day),
              values: [day.mg],
            })),
            series: DAY_SERIES,
            unit: 'mg',
            title: 'Caféine par jour (mg)',
            digits: 0,
            height: 180,
          },
        })
      ),
      h.figure(
        h.figcaption
          .class('note')
          .children("L'heure du dernier café de chaque jour ; la bande : après le seuil."),
        LineChart(h, {
          key: 'last',
          props: {
            dots: true,
            points: page.days.map((day) => ({
              key: day.day,
              label: dayLabel(day.day),
              tick: shortDay(day.day),
              value: day.last_min,
              lo: page.cutoff_min,
              hi: page.bedtime_min,
            })),
            color: 'var(--series-3)',
            format: { kind: 'minuteOfDay' },
            title: 'Dernière prise',
            bandLabel: `après le seuil (${atMinute(page.cutoff_min)}–${atMinute(page.bedtime_min)})`,
            height: 140,
          },
        })
      )
    ),

    SleepComparison(h, page.sleep),
  ]
}

export const CaffeinePageNoDeps = Html.component({
  name: 'CaffeinePage',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { page: { query: GetCaffeine, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Café')],
  view: (h) =>
    h.main.class('cafe-page').children(
      h.h1('Café'),
      AsyncResult.match(h.queries.page, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () =>
          h.p.attr('role', 'alert').children('Le suivi de la caféine ne se charge pas.'),
        onSuccess: ({ value }) => Loaded(h, value),
      })
    ),
})

export const CaffeinePage = CaffeinePageNoDeps.pipe(Component.provide(GetCaffeine.layer))
