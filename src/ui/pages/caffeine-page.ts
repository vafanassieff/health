import { Layer, Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { CaffeineView } from '../../api/views.ts'
import { BEDTIME_LEFT_MG, HALF_LIFE_H } from '../../caffeine/kinetics.ts'
import { clock, dayLabel, fmt } from '../../format.ts'
import { CafeCard } from '../caffeine/cafe-card.ts'
import { SleepComparison } from '../caffeine/sleep-comparison.ts'
import { LineChart } from '../charts/line-chart.ts'
import { shortDay } from '../charts/shared.ts'
import { StackedColumns } from '../charts/stacked-columns.ts'
import { GetCaffeine } from '../queries/get-caffeine.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { AppRoute } from '../routes.ts'

// Caffeine: today's card, its curve in the body to bedtime, 30 days of mg and of last coffees
// against the cut-off. The mg left are estimates (caffeine/kinetics.ts). The nights compared, an
// association (caffeine/sleep.ts), are on /analyses beside the rest of the nights' analysis while
// the sleep part is on, here otherwise.

// Minutes after midnight as 13:52 (format.ts's clock counts from noon)
const atMinute = (minutes: number) => clock(minutes - 720)

const DAY_SERIES = [{ key: 'mg', label: 'Caféine', color: 'var(--series-1)' }]

const Loaded = <M>(h: Html.H<M>, page: CaffeineView, analyses: boolean) => {
  const { today } = page
  const lastDays = Arr.filter(page.days, (day) => day.last_min !== null)
  const late = Arr.filter(lastDays, (day) => (day.last_min ?? 0) > page.cutoff_min).length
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
              points: Arr.map(page.curve, (point) => ({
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
            `${fmt(Arr.reduce(page.days, 0, (sum, day) => sum + day.mg))} mg en 30 jours ; dernier café après le seuil (${atMinute(page.cutoff_min)}) ${late} jour${late > 1 ? 's' : ''} sur ${lastDays.length}.`
          ),
        StackedColumns(h, {
          key: 'days',
          props: {
            columns: Arr.map(page.days, (day) => ({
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
            points: Arr.map(page.days, (day) => ({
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

    analyses
      ? h.p
          .key('analyses')
          .class('note')
          .children(
            h.a.attr('href', AppRoute.Analyses.href()).children('Caféine et sommeil'),
            ' : tes nuits avec et sans caféine au coucher, dans Analyses.'
          )
      : SleepComparison(h, page.sleep),
  ]
}

const CaffeinePageNoDeps = Html.component({
  name: 'CaffeinePage',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    page: { query: GetCaffeine, args: () => ({}) },
    settings: { query: GetSettings, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Café')],
  view: (h) => {
    // The nights compared are on /analyses while the sleep part is on (see the shell's nav)
    const analyses =
      AsyncResult.isSuccess(h.queries.settings) &&
      h.queries.settings.value.features.includes('sleep')
    return h.main.class('cafe-page').children(
      h.h1('Café'),
      AsyncResult.match(h.queries.page, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () =>
          h.p.attr('role', 'alert').children('Le suivi de la caféine ne se charge pas.'),
        onSuccess: ({ value }) => Loaded(h, value, analyses),
      })
    )
  },
})

export const CaffeinePage = CaffeinePageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetCaffeine.layer, GetSettings.layer))
)
