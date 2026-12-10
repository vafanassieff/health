import { Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { RUNS_SPANS } from '../../api/periods.ts'
import { dayLabel, duration, fmt, localTime, pace, sport } from '../../format.ts'
import type { RunPeriod, RunRow, RunsSpan, RunsView } from '../../stats.ts'
import { LineChart } from '../charts/line-chart.ts'
import { zoneParts } from '../charts/parts.ts'
import { SegmentedBar } from '../charts/segmented-bar.ts'
import { shortDay } from '../charts/shared.ts'
import { StackedColumns } from '../charts/stacked-columns.ts'
import { GetRuns } from '../queries/get-runs.ts'
import { AppRoute } from '../routes.ts'

// Running: the last 4 weeks against the 4 before, 26 weeks of distance, each run's pace, the time
// per HR zone, the records and Garmin's race predictions, every run of the period

const SPAN_LABEL: Record<RunsSpan, string> = { 26: '26 semaines', 52: '1 an', all: 'Tout' }
const SPAN_TEXT: Record<RunsSpan, string> = {
  26: '26 dernières semaines',
  52: '52 dernières semaines',
  all: 'depuis la première course',
}

// The change against the 4 weeks before, worded for its direction
const Change = <M>(
  h: Html.H<M>,
  options: {
    readonly now: number | null
    readonly before: number | null
    readonly format: (value: number) => string
    readonly lowerIsBetter?: boolean
  }
) => {
  const { now, before, format, lowerIsBetter = false } = options
  if (now === null || before === null) {
    return h.div.class('delta').children('–')
  }
  const diff = now - before
  if (Math.abs(diff) < 0.05) {
    return h.div.class('delta').children("= les 4 semaines d'avant")
  }
  const word = lowerIsBetter ? (diff < 0 ? 'plus rapide' : 'plus lent') : ''
  return h.div
    .class('delta')
    .children(`${diff > 0 ? '▲' : '▼'} ${format(Math.abs(diff))} ${word} vs les 4 semaines d'avant`)
}

const name = (run: RunRow) => run.name ?? sport(run.sport)

const activityHref = (run: RunRow) => AppRoute.Activity.href({ params: { id: String(run.id) } })

const Last28 = <M>(h: Html.H<M>, now: RunPeriod, before: RunPeriod) =>
  h.section(
    h.h2('4 dernières semaines'),
    h.p.class('sub').children("Comparées aux 4 semaines d'avant"),
    h.div.class('grid cols-4').children(
      h.div.class('card tile').children(
        h.div.class('label').children('Distance'),
        h.div.class('value').children(fmt(now.distance_km, 1), h.small('km')),
        Change(h, {
          now: now.distance_km,
          before: before.distance_km,
          format: (value) => `${fmt(value, 1)} km`,
        })
      ),
      h.div
        .class('card tile')
        .children(
          h.div.class('label').children('Sorties'),
          h.div.class('value').children(fmt(now.runs)),
          Change(h, { now: now.runs, before: before.runs, format: (value) => fmt(value) })
        ),
      h.div.class('card tile').children(
        h.div.class('label').children('Allure moyenne'),
        h.div.class('value').children(pace(now.pace_s), h.small('/km')),
        Change(h, {
          now: now.pace_s,
          before: before.pace_s,
          format: (value) => `${duration(value)} /km`,
          lowerIsBetter: true,
        })
      ),
      h.div.class('card tile').children(
        h.div.class('label').children('FC moyenne'),
        h.div.class('value').children(fmt(now.avg_hr), h.small('bpm')),
        Change(h, {
          now: now.avg_hr,
          before: before.avg_hr,
          format: (value) => `${fmt(value)} bpm`,
        })
      )
    )
  )

const Records = <M>(h: Html.H<M>, view: RunsView) => {
  const { longest, vo2max, predictions } = view
  const predicted = (label: string, seconds: number | null | undefined) =>
    h.div(h.div.class('label').children(label), h.div.class('value').children(duration(seconds)))
  return h.section
    .class('card')
    .children(
      h.h2('Records et prédictions'),
      h.div
        .class('facts')
        .children(
          h.div(
            h.div.class('label').children('Plus longue sortie'),
            h.div
              .class('value')
              .children(
                longest === null
                  ? '–'
                  : h.a
                      .attr('href', activityHref(longest))
                      .children(`${fmt(longest.distance_km, 1)} km`)
              ),
            h.div.class('note muted').children(longest === null ? '' : dayLabel(longest.day))
          ),
          h.div(
            h.div.class('label').children('VO2max'),
            h.div.class('value').children(fmt(vo2max?.value, 1)),
            h.div.class('note muted').children(vo2max === null ? '' : dayLabel(vo2max.day))
          ),
          predicted('5 km prédit', predictions?.race_5k_s),
          predicted('10 km prédit', predictions?.race_10k_s),
          predicted('Semi prédit', predictions?.race_half_s),
          predicted('Marathon prédit', predictions?.race_marathon_s)
        ),
      predictions !== null &&
        h.p.class('note muted').children(`Prédictions Garmin du ${dayLabel(predictions.day)}`)
    )
}

const RunsTable = <M>(h: Html.H<M>, runs: ReadonlyArray<RunRow>) =>
  h.div
    .class('table-wrap')
    .children(
      h.table(
        h.thead(
          h.tr(
            h.th('Jour'),
            h.th('Nom'),
            h.th.class('num').children('km'),
            h.th.class('num').children('Durée'),
            h.th.class('num').children('Allure'),
            h.th.class('num').children('FC moy.'),
            h.th.class('num').children('D+'),
            h.th.class('num').children('Charge')
          )
        ),
        h.tbody(
          Arr.map(runs, (run) =>
            h.tr
              .key(String(run.id))
              .children(
                h.td(
                  dayLabel(run.day),
                  ' ',
                  h.span.class('muted').children(localTime(run.start_local))
                ),
                h.td(h.a.attr('href', activityHref(run)).children(name(run))),
                h.td.class('num').children(fmt(run.distance_km, 1)),
                h.td.class('num').children(duration(run.moving_s)),
                h.td.class('num').children(pace(run.pace_s)),
                h.td.class('num').children(fmt(run.avg_hr)),
                h.td.class('num').children(fmt(run.ascent_m)),
                h.td.class('num').children(fmt(run.training_load))
              )
          )
        )
      )
    )

// The period's sections. Their words follow the span the data was read for, which is the one
// asked once the query has caught up with the link.
const Sections = <M>(h: Html.H<M>, view: RunsView) => {
  const text = SPAN_TEXT[view.span]
  const oldestFirst = Arr.reverse(view.runs)
  return [
    Last28(h, view.last28, view.previous28),
    h.section.class('card').children(
      h.h2('Distance par semaine (km)'),
      h.p.class('sub').children(text),
      StackedColumns(h, {
        key: 'distance',
        props: {
          columns: Arr.map(view.weeks, (week) => ({ key: week.week, values: [week.distance_km] })),
          series: [{ key: 'km', label: 'Distance', color: 'var(--series-1)' }],
          unit: 'km',
          title: 'Kilomètres courus par semaine',
        },
      })
    ),
    h.div
      .class('grid cols-2')
      .style({ marginTop: '14px' })
      .children(
        h.section
          .class('card')
          .style({ marginTop: '0' })
          .children(
            h.h2('Allure de chaque sortie (min/km)'),
            h.p.class('sub').children(`Plus haut, plus rapide · ${text}`),
            LineChart(h, {
              key: 'pace',
              props: {
                points: Arr.map(oldestFirst, (run) => ({
                  key: String(run.id),
                  label: `${dayLabel(run.day)} · ${name(run)}`,
                  tick: shortDay(run.day),
                  // Over 15 min/km is a walk or a watch left running: it would flatten the others
                  value: run.pace_s !== null && run.pace_s < 900 ? run.pace_s : null,
                })),
                color: 'var(--series-1)',
                format: { kind: 'pace' },
                title: 'Allure',
                invert: true,
                dots: true,
                height: 160,
              },
            })
          ),
        h.section
          .class('card')
          .style({ marginTop: '0' })
          .children(
            h.h2('Temps par zone de FC'),
            h.p.class('sub').children('Toutes les courses des 28 derniers jours'),
            SegmentedBar(h, {
              key: 'zones',
              props: {
                parts: zoneParts(view.zones),
                format: { kind: 'hours' },
                title: 'Temps par zone de FC',
              },
            })
          )
      ),
    Records(h, view),
    h.section
      .class('card')
      .children(
        h.h2('Toutes les sorties'),
        h.p.class('sub').children(`${fmt(view.runs.length)} · ${text}`),
        view.runs.length === 0
          ? h.p.class('note muted').children('Aucune course sur la période.')
          : RunsTable(h, view.runs)
      ),
  ]
}

const RunsPageNoDeps = Html.component({
  name: 'RunsPage',
  props: Schema.Struct({ route: AppRoute.subset(['Runs']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    runs: { query: GetRuns, args: ({ props }) => ({ span: props.route.search.span }) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Courses')],
  view: (h) => {
    const { span } = h.props.route.search
    const runs = h.queries.runs
    return h.main(
      h.div.class('heading').children(
        h.div(
          h.h1('Courses'),
          AsyncResult.isSuccess(runs) &&
            h.p
              .class('sub')
              .children(
                `${fmt(runs.value.year.runs)} sorties depuis le 1er janvier · ${fmt(runs.value.year.distance_km)} km · ${fmt(runs.value.year.moving_h)} h · ${fmt(runs.value.year.ascent_m)} m de D+`
              )
        ),
        h.nav
          .class('periods')
          .attr('aria-label', 'Période')
          .children(
            Arr.map(RUNS_SPANS, (option) =>
              h.a
                .key(String(option))
                .attr('href', AppRoute.Runs.href({ search: { span: option } }))
                .class(option === span && 'on')
                .attr('aria-current', option === span ? 'page' : undefined)
                .children(SPAN_LABEL[option])
            )
          )
      ),
      AsyncResult.match(runs, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Les courses ne se chargent pas.'),
        onSuccess: ({ value }) => Sections(h, value),
      })
    )
  },
})

export const RunsPage = RunsPageNoDeps.pipe(Component.provide(GetRuns.layer))
