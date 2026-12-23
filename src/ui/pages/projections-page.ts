import { Layer, Schema, Array as Arr, Option, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import type { View } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { ProjectionsView } from '../../api/views.ts'
import { dayLabel, fmt, hours, longDay, sport } from '../../format.ts'
import { SAFE_HIGH, SAFE_LOW, SPIKE } from '../../vision/load.ts'
import type { TargetRace } from '../../vision/projections.ts'
import { FIT_WEEKS, MAX_AHEAD_WEEKS, MIN_WEEKS } from '../../vision/trend.ts'
import type { Projection } from '../../vision/trend.ts'
import { LineChart } from '../charts/line-chart.ts'
import type { LinePoint } from '../charts/line-chart.ts'
import { shortDay } from '../charts/shared.ts'
import type { ValueFormat } from '../charts/shared.ts'
import { GetProjections } from '../queries/get-projections.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { AppRoute } from '../routes.ts'

// Where the last weeks lead: Garmin's predicted time for the next race's distance and the weight,
// carried to the race day with their band, and the training load where the planned sessions take
// it. Trends, not forecasts: the page says so, and how they are drawn. The race is the races
// part's (see features.ts), the weight the nutrition part's: each shows while its part is on.

type Trend = Extract<Projection, { readonly kind: 'trend' }>

// "−1 min 30 / sem.", "+0,2 kg / sem.": a slope with its sign, none on one that reads zero
const signed = (value: number, text: (magnitude: number) => string) => {
  const magnitude = text(Math.abs(value))
  const sign = value < 0 ? '−' : '+'
  return `${magnitude === text(0) ? '' : sign}${magnitude} / sem.`
}
const minutes = (seconds: number) => {
  const whole = Math.round(seconds)
  return whole < 60
    ? `${whole} s`
    : `${Math.floor(whole / 60)} min ${Str.padStart(String(whole % 60), 2, '0')}`
}
const kg = (value: number) => `${fmt(value, 1)} kg`
const KG: ValueFormat = { kind: 'number', digits: 1, unit: 'kg' }
const ratio = (value: number | null | undefined) =>
  value === null || value === undefined ? '–' : fmt(value, 2)

// The weeks read, then the weeks ahead, dashed, in their band: the band opens at the last week
const trendPoints = (trend: Trend, race: TargetRace | null): Array<LinePoint> => {
  const last = trend.weeks.length - 1
  return [
    ...Arr.map(trend.weeks, (week, index) => ({
      key: week.day,
      label: `Semaine au ${shortDay(week.day)}`,
      tick: shortDay(week.day),
      value: week.value,
      ...(index === last ? { lo: week.value, hi: week.value } : {}),
    })),
    ...Arr.map(trend.ahead, (point) => ({
      key: point.day,
      label:
        race !== null && point.day === race.date
          ? `${race.name}, ${shortDay(point.day)}`
          : shortDay(point.day),
      tick: shortDay(point.day),
      value: point.value,
      lo: point.low,
      hi: point.high,
      projected: true,
    })),
  ]
}

// Why a trend carries nowhere: no race ahead, or one too far for the weeks read. Nothing to say
// while the races part is off: there is no race to carry it to.
const NoTarget = <M>(h: Html.H<M>, race: TargetRace | null, races: boolean) => {
  if (race === null) {
    return (
      races &&
      h.p
        .class('note muted')
        .children(
          'Aucune course à venir : ajoute un objectif pour voir où la tendance mène le jour J.'
        )
    )
  }
  return h.p
    .class('note muted')
    .children(
      `${race.name} est à plus de ${MAX_AHEAD_WEEKS} semaines : trop loin pour y prolonger ${FIT_WEEKS} semaines.`
    )
}

const TooFew = <M>(h: Html.H<M>, weeks: number, what: string) =>
  h.p
    .class('note muted')
    .children(
      `Pas encore assez de recul : ${weeks} semaine${weeks > 1 ? 's' : ''} sur les ${MIN_WEEKS} qu’il faut, avec ${what}.`
    )

const Fact = <M>(h: Html.H<M>, label: string, value: string, note?: View.Input<M>) =>
  h.div(
    h.div.class('label').children(label),
    h.div.class('value').children(value),
    note !== undefined && h.div.class('note muted').children(note)
  )

// A trend's card: the last reading, where it leads on race day, its slope, then its chart
const TrendCard = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string
    readonly heading: string
    readonly sub: string
    readonly now: string
    readonly last: { readonly day: string; readonly value: number } | null
    readonly projection: Projection
    readonly race: TargetRace | null
    readonly races: boolean
    readonly write: (value: number) => string
    readonly slope: (value: number) => string
    readonly format: ValueFormat
    readonly title: string
    readonly what: string
    readonly invert?: boolean
    // Beside the facts (the course's own prediction)
    readonly extra?: View.Input<M>
  }
) => {
  const { projection, race, write } = options
  const target =
    projection.kind === 'trend' ? Option.getOrUndefined(Arr.last(projection.ahead)) : undefined
  return h.section
    .key(options.key)
    .class('card')
    .children(
      h.h2(options.heading),
      h.p.class('sub').children(options.sub),
      h.div
        .class('facts')
        .children(
          Fact(
            h,
            options.now,
            options.last === null ? '–' : write(options.last.value),
            options.last === null ? '' : dayLabel(options.last.day)
          ),
          target !== undefined &&
            race !== null &&
            Fact(
              h,
              `Le ${shortDay(race.date)}, si ça continue`,
              write(target.value),
              `entre ${write(target.low)} et ${write(target.high)}`
            ),
          projection.kind === 'trend' &&
            Fact(
              h,
              'Tendance',
              signed(projection.slope, options.slope),
              `sur ${projection.weeks.length} semaines`
            ),
          options.extra
        ),
      projection.kind === 'too-few'
        ? TooFew(h, projection.weeks, options.what)
        : [
            LineChart(h, {
              key: options.key,
              props: {
                points: trendPoints(projection, race),
                color: 'var(--series-1)',
                format: options.format,
                title: options.title,
                projectionLabel: 'si la tendance continue',
                bandLabel: 'fourchette à 80 %',
                ...(options.invert === true ? { invert: true } : {}),
                height: 170,
              },
            }),
            target === undefined && NoTarget(h, race, options.races),
          ]
    )
}

const TimeCard = <M>(h: Html.H<M>, view: ProjectionsView, races: boolean) => {
  const { race, time } = view
  if (time === null) {
    return h.section
      .key('time')
      .class('card')
      .children(
        h.h2('Temps prédit'),
        h.p
          .class('note muted')
          .children(
            `${race?.name ?? 'La prochaine course'} est un trail : les prédictions de Garmin, sur route, ne s’y appliquent pas. La prévision du parcours est sur sa `,
            race === null
              ? 'page'
              : h.a
                  .attr('href', AppRoute.Race.href({ params: { slug: race.slug } }))
                  .children('page'),
            '.'
          )
      )
  }
  return TrendCard(h, {
    key: 'time',
    heading: `Temps prédit, ${time.label}`,
    sub: 'La prédiction de Garmin, semaine par semaine · plus haut, plus rapide',
    now: 'Garmin aujourd’hui',
    last: time.last,
    projection: time.projection,
    race,
    races,
    write: hours,
    slope: minutes,
    format: { kind: 'hours' },
    title: 'Prédiction Garmin',
    what: 'une prédiction Garmin',
    invert: true,
    extra:
      race !== null &&
      race.predicted_s !== null &&
      Fact(
        h,
        'Sur le parcours',
        hours(race.predicted_s),
        h.a
          .attr('href', AppRoute.Race.href({ params: { slug: race.slug } }))
          .children('prévision de la course')
      ),
  })
}

// Where a ratio stands against the safe zone
const zoneOf = (value: number | null | undefined) => {
  if (value === null || value === undefined) {
    return ''
  }
  if (value < SAFE_LOW) {
    return 'sous la zone : la charge retombe'
  }
  if (value <= SAFE_HIGH) {
    return 'dans la zone'
  }
  return value <= SPIKE ? 'au-dessus de la zone' : 'un pic : à éviter'
}

const LoadCard = <M>(h: Html.H<M>, load: ProjectionsView['load']) => {
  const { points, planned } = load
  const today = Option.getOrUndefined(Arr.findLast(points, (point) => !point.projected))
  const end = Option.getOrUndefined(Arr.last(points))
  const ahead = end?.projected === true ? end : undefined
  return h.section
    .key('load')
    .class('card')
    .children(
      h.h2('Charge et forme'),
      h.p
        .class('sub')
        .children(
          `La charge des 7 derniers jours (aiguë) sur celle d’une semaine moyenne des 28 (chronique) · entre ${fmt(SAFE_LOW, 1)} et ${fmt(SAFE_HIGH, 1)}, la forme se construit sans à-coup`
        ),
      today === undefined
        ? h.p
            .class('note muted')
            .children(
              'Pas encore 28 jours de séances : la charge chronique n’est pas encore connue.'
            )
        : [
            h.div
              .class('facts')
              .children(
                Fact(h, 'Aiguë, 7 jours', fmt(today.acute)),
                Fact(h, 'Chronique, par semaine', fmt(today.chronic)),
                Fact(h, 'Ratio aujourd’hui', ratio(today.ratio), zoneOf(today.ratio)),
                ahead !== undefined &&
                  Fact(
                    h,
                    `Le ${shortDay(ahead.day)}, avec le prévu`,
                    ratio(ahead.ratio),
                    zoneOf(ahead.ratio)
                  )
              ),
            LineChart(h, {
              key: 'load',
              props: {
                points: Arr.map(points, (point) => ({
                  key: point.day,
                  label: dayLabel(point.day),
                  tick: shortDay(point.day),
                  value: point.ratio,
                  lo: SAFE_LOW,
                  hi: SAFE_HIGH,
                  projected: point.projected,
                })),
                color: 'var(--series-1)',
                format: { kind: 'number', digits: 2 },
                title: 'Ratio aiguë / chronique',
                projectionLabel: 'avec les séances prévues',
                bandLabel: `zone ${fmt(SAFE_LOW, 1)}–${fmt(SAFE_HIGH, 1)}`,
                height: 170,
              },
            }),
          ],
      planned.length === 0
        ? h.p
            .class('note muted')
            .children(
              'Rien de prévu au calendrier Garmin dans les 4 semaines, donc pas de projection. Elle viendra avec les séances du plan.'
            )
        : [
            h.p
              .class('note')
              .children(
                `Les séances prévues${ahead === undefined ? ', aucune estimable : pas de projection' : ''}`
              ),
            h.ul
              .class('note')
              .attr('aria-label', 'Séances prévues')
              .children(
                Arr.map(planned, (session, index) =>
                  h.li
                    .key(`${session.day}-${index}`)
                    .children(
                      `${dayLabel(session.day)} · ${session.name}`,
                      h.span
                        .class('muted')
                        .children(
                          ` · ${
                            session.load === null
                              ? `non estimée, pas de séance récente de ${session.sport === null ? 'ce sport' : sport(session.sport)}`
                              : `charge ${fmt(session.load)} estimée`
                          }`
                        )
                    )
                )
              ),
          ]
    )
}

const Loaded = <M>(
  h: Html.H<M>,
  view: ProjectionsView,
  parts: { readonly races: boolean; readonly nutrition: boolean }
) => {
  const { race } = view
  return [
    h.p
      .key('sub')
      .class('sub')
      .children(
        `Où mènent les ${FIT_WEEKS} dernières semaines si rien ne change${race === null ? '' : `, jusqu’au ${race.name} le ${longDay(race.date)}`}. Une tendance, pas une promesse.`
      ),
    TimeCard(h, view, parts.races),
    parts.nutrition &&
      TrendCard(h, {
        key: 'weight',
        heading: 'Poids',
        sub: 'La médiane de tes pesées, semaine par semaine',
        now: 'Dernière pesée',
        last: view.weight.last,
        projection: view.weight.projection,
        race,
        races: parts.races,
        write: kg,
        slope: kg,
        format: KG,
        title: 'Poids',
        what: 'une pesée',
      }),
    LoadCard(h, view.load),
    h.p
      .key('method')
      .class('note muted')
      .children(
        'Méthode : la médiane de chaque semaine, puis la pente de Theil–Sen, la médiane des pentes entre toutes les paires de semaines, qu’une semaine à part ne fait pas pencher. La fourchette vient de l’intervalle à 80 % de cette pente. Le bruit d’une semaine à l’autre s’y ajoute. La charge d’une séance prévue est sa durée fois la charge par minute de tes séances récentes du même sport.'
      ),
  ]
}

const ProjectionsPageNoDeps = Html.component({
  name: 'ProjectionsPage',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    projections: { query: GetProjections, args: () => ({}) },
    settings: { query: GetSettings, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Projections')],
  view: (h) => {
    // Off until the settings say so, as the shell's nav
    const on = (feature: 'races' | 'nutrition') =>
      AsyncResult.isSuccess(h.queries.settings) &&
      h.queries.settings.value.features.includes(feature)
    return h.main(
      h.h1('Projections'),
      AsyncResult.match(h.queries.projections, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Les projections ne se chargent pas.'),
        onSuccess: ({ value }) =>
          Loaded(h, value, { races: on('races'), nutrition: on('nutrition') }),
      })
    )
  },
})

export const ProjectionsPage = ProjectionsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetProjections.layer, GetSettings.layer))
)
