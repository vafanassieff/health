import { Layer, Number as Num, Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { INSIGHT_MIN_DAYS, SLEEP_PERIODS } from '../../api/periods.ts'
import { clock, dayLabel, fmt, hours, longDay } from '../../format.ts'
import type { SleepAverages, SleepNight, SleepSpan, SleepView } from '../../stats.ts'
import { LineChart } from '../charts/line-chart.ts'
import { STAGES, stageParts } from '../charts/parts.ts'
import { RangeColumns } from '../charts/range-columns.ts'
import { SegmentedBar } from '../charts/segmented-bar.ts'
import { shortDay } from '../charts/shared.ts'
import { StackedColumns } from '../charts/stacked-columns.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { GetSleep } from '../queries/get-sleep.ts'
import { AppRoute } from '../routes.ts'
import { columns } from '../sleep/columns.ts'
import { Insights } from '../sleep/insights.ts'

// Sleep: the last night in detail (its stages, its HRV against Garmin's baseline), the period's
// averages against the period before, the stages and the schedule night by night, the score, HRV,
// resting HR and body battery at wake time. With the sleep analysis on (see features.ts), what the
// nights say too, and the meal log: sleep/insights.ts.

const PERIOD_LABEL: Record<SleepSpan, string> = {
  30: '30 nuits',
  90: '90 nuits',
  365: '1 an',
  all: 'Tout',
}
const AVERAGE_LABEL: Record<SleepSpan, string> = {
  30: '30 nuits',
  90: '90 nuits',
  365: '1 an',
  all: 'tout l’historique',
}
// Nothing before the whole history: no comparison
const BEFORE_LABEL: Record<SleepSpan, string | null> = {
  30: 'aux 30 nuits d’avant',
  90: 'aux 90 nuits d’avant',
  365: 'à l’année d’avant',
  all: null,
}

const HRV_STATUS: Record<string, string> = {
  BALANCED: 'équilibrée',
  UNBALANCED: 'déséquilibrée',
  LOW: 'basse',
  POOR: 'faible',
  NONE: '–',
}

const Change = <M>(
  h: Html.H<M>,
  options: {
    readonly now: number | null
    readonly before: number | null
    readonly format: (value: number) => string
    // Under this difference, the two are the same (half a point; 30 s for a duration)
    readonly same?: number
  }
) => {
  const { now, before, format, same = 0.5 } = options
  if (now === null || before === null) {
    return h.div.class('delta').children('–')
  }
  const diff = now - before
  if (Math.abs(diff) < same) {
    return h.div.class('delta').children("= la période d'avant")
  }
  return h.div
    .class('delta')
    .children(`${diff > 0 ? '▲' : '▼'} ${format(Math.abs(diff))} vs la période d'avant`)
}

const Averages = <M>(h: Html.H<M>, now: SleepAverages, before: SleepAverages) =>
  h.div.class('grid cols-4').children(
    h.div.class('card tile').children(
      h.div.class('label').children('Durée moyenne'),
      h.div.class('value').children(hours(now.sleep_s)),
      Change(h, {
        now: now.sleep_s,
        before: before.sleep_s,
        format: (value) => hours(value),
        same: 30,
      })
    ),
    h.div.class('card tile').children(
      h.div.class('label').children('Score moyen'),
      h.div.class('value').children(fmt(now.sleep_score), h.small('/ 100')),
      Change(h, {
        now: now.sleep_score,
        before: before.sleep_score,
        format: (value) => fmt(value),
      })
    ),
    h.div
      .class('card tile')
      .children(
        h.div.class('label').children('Coucher · lever moyens'),
        h.div
          .class('value')
          .children(
            now.bed_min === null ? '–' : clock(now.bed_min),
            h.small(`→ ${now.wake_min === null ? '–' : clock(now.wake_min)}`)
          ),
        h.div
          .class('delta')
          .children(
            now.bed_spread_min === null
              ? '–'
              : `coucher à ± ${fmt(now.bed_spread_min)} min près${now.bed_spread_min <= 30 ? ', régulier' : ''}`
          )
      ),
    h.div
      .class('card tile')
      .children(
        h.div.class('label').children('Profond · paradoxal'),
        h.div
          .class('value')
          .children(fmt(now.deep_pct), h.small('%'), ` · ${fmt(now.rem_pct)}`, h.small('%')),
        h.div.class('delta').children(`du temps endormi · ${fmt(now.nights)} nuits mesurées`)
      )
  )

// The last night measured, whatever the period
const LastNight = <M>(h: Html.H<M>, night: SleepNight) => {
  const low = night.hrv_baseline_low
  const high = night.hrv_baseline_high
  const fact = (label: string, value: string, unit: string) =>
    h.div(h.div.class('label').children(label), h.div.class('value').children(value, h.small(unit)))
  return [
    h.p.class('sub').children(longDay(night.day)),
    h.div.class('hero').children(hours(night.sleep_s)),
    h.div
      .class('facts')
      .children(
        fact('Score', fmt(night.sleep_score), '/ 100'),
        h.div(
          h.div.class('label').children('Coucher → lever'),
          h.div
            .class('value')
            .children(
              `${night.bed_min === null ? '–' : clock(night.bed_min)} → ${night.wake_min === null ? '–' : clock(night.wake_min)}`
            )
        ),
        h.div(
          h.div.class('label').children('HRV de la nuit'),
          h.div.class('value').children(fmt(night.hrv), h.small('ms')),
          h.div
            .class('note muted')
            .children(
              low !== null && high !== null
                ? `plage habituelle ${fmt(low)}–${fmt(high)}${night.hrv !== null && !Num.between(night.hrv, { minimum: low, maximum: high }) ? ', en dehors' : ''}`
                : (HRV_STATUS[night.hrv_status ?? 'NONE'] ?? night.hrv_status)
            )
        ),
        fact('FC au repos', fmt(night.resting_hr), 'bpm'),
        fact('Respiration', fmt(night.respiration_avg), '/min'),
        fact('SpO2', fmt(night.spo2_avg), '%'),
        fact('Body battery au réveil', fmt(night.body_battery_wake), '/ 100'),
        night.nap_s !== null &&
          night.nap_s > 0 &&
          h.div(
            h.div.class('label').children('Siestes'),
            h.div.class('value').children(hours(night.nap_s))
          )
      ),
    h.div.style({ marginTop: '16px' }).children(
      SegmentedBar(h, {
        key: 'stages',
        props: {
          parts: stageParts(night),
          format: { kind: 'hours' },
          title: 'Phases de la nuit',
        },
      })
    ),
  ]
}

// One of the four measures night by night
const Measure = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string
    readonly heading: string
    readonly sub: string
    readonly title: string
    readonly nights: ReadonlyArray<SleepNight>
    readonly value: (night: SleepNight) => number | null
    // Garmin's usual range behind the line, and its name
    readonly band?: string
  }
) =>
  h.section
    .key(options.key)
    .class('card')
    .style({ marginTop: '0' })
    .children(
      h.h2(options.heading),
      h.p.class('sub').children(options.sub),
      LineChart(h, {
        key: options.key,
        props: {
          points: Arr.map(options.nights, (night) => ({
            key: night.day,
            label: dayLabel(night.day),
            tick: shortDay(night.day),
            value: options.value(night),
            ...(options.band === undefined
              ? {}
              : { lo: night.hrv_baseline_low, hi: night.hrv_baseline_high }),
          })),
          color: 'var(--series-1)',
          format: { kind: 'number' },
          title: options.title,
          ...(options.band === undefined ? {} : { bandLabel: options.band }),
          height: 140,
        },
      })
    )

// The period's sections, the analysis among them when it is on. Their words follow the period the
// data was read for, which is the one asked once the query has caught up with the link. Each is
// keyed: the analysis comes and goes between them.
const Sections = <M>(h: Html.H<M>, view: SleepView, analysis: boolean) => {
  const night = view.last
  const weekly = view.days > 120
  const cols = columns(view.nights, weekly)
  const before = BEFORE_LABEL[view.span]
  return [
    h.section
      .key('last')
      .class('card')
      .style({ marginTop: '0' })
      .children(
        h.h2('Dernière nuit'),
        night === null
          ? h.p
              .class('note muted')
              .children(
                'Pas encore de nuit en base : connecte Garmin sur la page ',
                h.a.attr('href', AppRoute.Garmin.href()).children('Connexion Garmin'),
                '.'
              )
          : LastNight(h, night)
      ),

    h.section
      .key('averages')
      .children(
        h.h2(`Moyennes, ${AVERAGE_LABEL[view.span]}`),
        h.p
          .class('sub')
          .children(before === null ? 'Depuis la première nuit mesurée' : `Comparées ${before}`),
        Averages(h, view.averages, view.previous)
      ),

    ...(analysis
      ? Insights(h, {
          insights: view.insights,
          floored: view.days < INSIGHT_MIN_DAYS,
          today: view.today,
          meals: view.meals,
        })
      : []),

    h.section
      .key('stages')
      .class('card')
      .children(
        h.h2(`Phases ${weekly ? 'par semaine (moyenne par nuit)' : 'par nuit'} (h)`),
        h.p.class('sub').children('Le temps passé dans chaque phase, de bas en haut'),
        StackedColumns(h, {
          key: 'stages',
          props: {
            columns: Arr.map(cols, (column) => ({
              key: column.key,
              label: column.label,
              values: Arr.map(STAGES, (stage) => column[`${stage.key}_s`] / 3600),
            })),
            series: Arr.map(STAGES, ({ key, label, color }) => ({ key, label, color })),
            unit: 'h',
            title: 'Phases de sommeil',
          },
        })
      ),

    h.section
      .key('schedule')
      .class('card')
      .children(
        h.h2('Horaires'),
        h.p
          .class('sub')
          .children(
            `De l'endormissement au réveil${weekly ? ', moyenne de chaque semaine' : ''} · le soir en haut`
          ),
        RangeColumns(h, {
          key: 'schedule',
          props: {
            rows: Arr.map(cols, (column) => ({
              key: column.key,
              label: column.label,
              from: column.bed_min,
              to: column.wake_min,
              minutes: column.span_min,
            })),
            color: 'var(--series-1)',
            title: 'Heures de coucher et de lever',
          },
        })
      ),

    h.div
      .key('measures')
      .class('grid cols-2')
      .style({ marginTop: '14px' })
      .children(
        Measure(h, {
          key: 'hrv',
          heading: 'HRV (ms)',
          sub: 'La bande : la plage habituelle selon Garmin',
          title: 'HRV',
          nights: view.nights,
          value: (n) => n.hrv,
          band: 'plage habituelle',
        }),
        Measure(h, {
          key: 'score',
          heading: 'Score de sommeil',
          sub: 'Sur 100',
          title: 'Score',
          nights: view.nights,
          value: (n) => n.sleep_score,
        }),
        Measure(h, {
          key: 'resting-hr',
          heading: 'FC au repos (bpm)',
          sub: 'Plus bas, mieux récupéré',
          title: 'FC au repos',
          nights: view.nights,
          value: (n) => n.resting_hr,
        }),
        Measure(h, {
          key: 'body-battery',
          heading: 'Body battery au réveil',
          sub: 'Sur 100',
          title: 'Body battery au réveil',
          nights: view.nights,
          value: (n) => n.body_battery_wake,
        })
      ),
  ]
}

const SleepPageNoDeps = Html.component({
  name: 'SleepPage',
  props: Schema.Struct({ route: AppRoute.subset(['Sleep']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    sleep: { query: GetSleep, args: ({ props }) => ({ days: props.route.search.days }) },
    settings: { query: GetSettings, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Sommeil')],
  view: (h) => {
    const { days } = h.props.route.search
    // Off until the settings say so, as the shell's nav
    const analysis =
      AsyncResult.isSuccess(h.queries.settings) &&
      h.queries.settings.value.features.includes('sleep')
    return h.main(
      h.div.class('heading').children(
        h.div(
          h.h1('Sommeil'),
          h.p
            .class('sub')
            .children('La nuit compte pour le jour où elle finit, comme dans Garmin Connect')
        ),
        h.nav
          .class('periods')
          .attr('aria-label', 'Période')
          .children(
            Arr.map(SLEEP_PERIODS, (period) =>
              h.a
                .key(String(period))
                .attr('href', AppRoute.Sleep.href({ search: { days: period } }))
                .class(period === days && 'on')
                .attr('aria-current', period === days ? 'page' : undefined)
                .children(PERIOD_LABEL[period])
            )
          )
      ),
      AsyncResult.match(h.queries.sleep, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Le sommeil ne se charge pas.'),
        onSuccess: ({ value }) => Sections(h, value, analysis),
      })
    )
  },
})

export const SleepPage = SleepPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetSleep.layer, GetSettings.layer))
)
