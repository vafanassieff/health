import { Schema, Array as Arr, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { ActivitiesView } from '../../api/views.ts'
import { dayLabel, duration, fmt, localTime, pace, sport } from '../../format.ts'
import { GetActivities } from '../queries/get-activities.ts'
import { AppRoute } from '../routes.ts'

// Séances, Entraînement's list: every session, any sport, newest first, by year; one sport at a
// time when the URL asks. The only list of them (Sorties has the running trends, home the last
// ones). On a phone each row is a card, tappable as a whole: the name, the day and the sport, then
// km, time and pace (the themes' .sessions)

type Activity = ActivitiesView['activities'][number]

// A sport of the filter: a link to this page with its search
const SportLink = <M>(h: Html.H<M>, chosen: string | undefined, to?: string) =>
  h.a
    .attr(
      'href',
      to === undefined
        ? AppRoute.Activities.href()
        : AppRoute.Activities.href({ search: { sport: to } })
    )
    .class(chosen === to && 'on')
    .attr('aria-current', chosen === to ? 'page' : undefined)

// Pace for what is done on foot, speed for the rest
const paceOrSpeed = (activity: Activity) => {
  if (activity.on_foot) {
    return activity.pace_s === null ? '–' : `${pace(activity.pace_s)} /km`
  }
  return activity.speed_kmh === null ? '–' : `${fmt(activity.speed_kmh, 1)} km/h`
}

const ActivityRow = <M>(h: Html.H<M>, activity: Activity) => {
  const km =
    activity.distance_km !== null && activity.distance_km > 0 ? fmt(activity.distance_km, 1) : null
  return h.tr.key(String(activity.id)).children(
    h.td
      .class('s-day')
      .children(
        dayLabel(activity.day),
        ' ',
        h.span.class('muted').children(localTime(activity.start_local))
      ),
    h.td
      .class('s-name')
      .children(
        h.a
          .attr('href', AppRoute.Activity.href({ params: { id: String(activity.id) } }))
          .children(activity.name ?? sport(activity.sport))
      ),
    h.td.class('s-sport').children(sport(activity.sport)),
    // On a card the figure says its unit
    h.td
      .class('num', 's-fact')
      .attr('data-unit', km === null ? undefined : 'km')
      .children(km ?? '–'),
    h.td.class('num', 's-fact').children(duration(activity.moving_s)),
    h.td.class('num', 's-fact').children(paceOrSpeed(activity)),
    h.td.class('num').children(fmt(activity.avg_hr)),
    h.td.class('num').children(fmt(activity.ascent_m)),
    h.td.class('num').children(fmt(activity.training_load))
  )
}

const YearCard = <M>(h: Html.H<M>, year: string, ofYear: ReadonlyArray<Activity>) => {
  const km = Arr.reduce(ofYear, 0, (sum, activity) => sum + (activity.distance_km ?? 0))
  const seconds = Arr.reduce(ofYear, 0, (sum, activity) => sum + (activity.moving_s ?? 0))
  return h.section
    .key(year)
    .class('card')
    .children(
      h.h2(year),
      h.p
        .class('sub')
        .children(`${fmt(ofYear.length)} séances · ${fmt(km)} km · ${fmt(seconds / 3600)} h`),
      h.div
        .class('table-wrap')
        .children(
          h.table
            .class('sessions')
            .children(
              h.thead(
                h.tr(
                  h.th('Jour'),
                  h.th('Nom'),
                  h.th('Sport'),
                  h.th.class('num').children('km'),
                  h.th.class('num').children('Durée'),
                  h.th.class('num').children('Allure / vitesse'),
                  h.th.class('num').children('FC moy.'),
                  h.th.class('num').children('D+'),
                  h.th.class('num').children('Charge')
                )
              ),
              h.tbody(Arr.map(ofYear, (activity) => ActivityRow(h, activity)))
            )
        )
    )
}

const ActivitiesPageNoDeps = Html.component({
  name: 'ActivitiesPage',
  props: Schema.Struct({ route: AppRoute.subset(['Activities']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    activities: {
      query: GetActivities,
      args: ({ props }) => ({ sport: props.route.search.sport ?? null }),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Séances')],
  view: (h) => {
    const chosen = h.props.route.search.sport
    return h.main(
      h.h1('Séances'),
      AsyncResult.match(h.queries.activities, {
        onInitial: () => [h.p.class('muted').children('Chargement…')],
        onFailure: () => [h.p.attr('role', 'alert').children('Les séances ne se chargent pas.')],
        onSuccess: ({ value: { activities, sports } }) => {
          const total = Arr.reduce(sports, 0, (sum, row) => sum + row.count)
          const years = [
            ...new Set(Arr.map(activities, (activity) => Str.slice(activity.day, 0, 4))),
          ]
          const oldest = activities.at(-1)
          return [
            h.p
              .class('sub')
              .children(
                `${fmt(activities.length)} ${chosen === undefined ? 'séances' : sport(chosen)}${
                  oldest === undefined
                    ? ''
                    : ` depuis le ${dayLabel(oldest.day)} ${Str.slice(oldest.day, 0, 4)}`
                }`
              ),
            h.nav
              .class('periods', 'wrap')
              .attr('aria-label', 'Sport')
              .children(
                SportLink(h, chosen).children(`Tout (${fmt(total)})`),
                Arr.map(sports, (row) =>
                  SportLink(h, chosen, row.sport)
                    .key(row.sport)
                    .children(`${sport(row.sport)} (${fmt(row.count)})`)
                )
              ),
            activities.length === 0 &&
              h.p
                .class('note', 'muted')
                .children(
                  'Aucune séance pour l’instant : connecte Garmin sur la page ',
                  h.a.attr('href', AppRoute.Garmin.href()).children('Connexion Garmin'),
                  '.'
                ),
            ...Arr.map(years, (year) =>
              YearCard(
                h,
                year,
                Arr.filter(activities, (activity) => Str.startsWith(activity.day, year))
              )
            ),
          ]
        },
      })
    )
  },
})

export const ActivitiesPage = ActivitiesPageNoDeps.pipe(Component.provide(GetActivities.layer))
