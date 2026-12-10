import { DateTime, Layer, Schema, Array as Arr, Option, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { DashboardView, RacesView } from '../../api/views.ts'
import { addDays } from '../../days.ts'
import type { Feature } from '../../features.ts'
import { dayLabel, fmt, hours, longDay, numericDay, pace, sport } from '../../format.ts'
import type { Dashboard, Morning, Night } from '../../stats.ts'
import { CafeCard } from '../caffeine/cafe-card.ts'
import { LineChart } from '../charts/line-chart.ts'
import { shortDay } from '../charts/shared.ts'
import { StackedColumns } from '../charts/stacked-columns.ts'
import { EnergyLine, PlanCard } from '../home/plan.ts'
import { Delta, Tile } from '../home/tile.ts'
import { VerdictCard } from '../home/verdict.ts'
import { GetDashboard } from '../queries/get-dashboard.ts'
import { GetRaces } from '../queries/get-races.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { AppRoute } from '../routes.ts'

// The dashboard: the last 7 days and 12 weeks of training, 28 days of recovery, the latest
// activities; the Garmin connection a word in the header, a card when it needs a hand. The
// optional parts of the app that are on add theirs: the day first (this morning's verdict on the
// night and its numbers beside today's plan, energy and caffeine), the target races to come, the
// journal. Without the day, the last night's numbers take its place.

type Features = ReadonlyArray<Feature>

const DAY_MS = 86_400_000

const written = DateTime.format({
  locale: 'fr-FR',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Paris',
})

// One that is no date reads "Invalid Date", as a Date's own writing does
const when = (iso: string | null) =>
  iso === null
    ? '–'
    : Option.match(DateTime.make(iso), { onNone: () => 'Invalid Date', onSome: written })

// The days from one date to another (both YYYY-MM-DD)
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS)

const SleepLink = <M>(h: Html.H<M>) =>
  h.a.attr('href', AppRoute.Sleep.href()).children('tout le sommeil →')

// Garmin's word on the night's HRV, in lower case
const hrvStatus = (night: Night | null) => {
  const status = night?.hrv_status ?? null
  return status === null ? '–' : Str.toLowerCase(status)
}

// The night's four figures, as the day's lead labels them
const NightFigures = <M>(h: Html.H<M>, night: Night | null) => [
  Tile(h, { label: 'Sommeil', value: hours(night?.sleep_s) }).children(
    h.div.class('delta').children(`score ${fmt(night?.sleep_score)}`)
  ),
  Tile(h, { label: 'HRV', value: fmt(night?.hrv), unit: 'ms' }).children(
    h.div.class('delta').children(hrvStatus(night))
  ),
  Tile(h, { label: 'FC au repos', value: fmt(night?.resting_hr), unit: 'bpm' }).children(
    h.div.class('delta').children(`body battery ${fmt(night?.body_battery_wake)}`)
  ),
  Tile(h, { label: 'Readiness', value: fmt(night?.readiness), unit: '/ 100' }).children(
    h.div.class('delta').children(`VO2max ${fmt(night?.vo2max)}`)
  ),
]

// The day first (the `today` part): this morning beside today. The strength session, the
// nutrition plan and the caffeine are each their own part of the app.
const TodayLead = <M>(h: Html.H<M>, view: DashboardView, features: Features) => {
  const { caffeine, dashboard: d } = view
  return h.section
    .class('home-lead')
    .children(
      h.div
        .class('home-morning')
        .children(
          h.h2('Ce matin'),
          h.p
            .class('sub')
            .children(
              `${d.night ? `nuit du ${longDay(d.night.day)}` : 'Pas encore de nuit enregistrée'} · `,
              SleepLink(h)
            ),
          VerdictCard(h, d.morning.verdict),
          h.div.class('figures').children(NightFigures(h, d.night))
        ),
      h.div
        .class('home-day')
        .children(
          h.h2("Aujourd'hui"),
          h.p.class('sub').children("ce qui est prévu, ce qu'il faut manger"),
          PlanCard(h, d.morning.planned, features.includes('strength') ? d.morning.strength : null),
          EnergyLine(h, d.morning, features.includes('nutrition')),
          features.includes('caffeine') &&
            CafeCard(h, { props: { today: caffeine, compact: true } })
        )
    )
}

// Without the day: the last night's numbers
const LastNight = <M>(h: Html.H<M>, night: Night | null) =>
  h.section(
    h.h2('Dernière nuit'),
    h.p
      .class('sub')
      .children(
        `${night ? longDay(night.day) : 'Pas encore de nuit enregistrée'} · `,
        SleepLink(h)
      ),
    h.div.class('grid cols-4').children(
      Tile(h, { label: 'Sommeil', value: hours(night?.sleep_s) }).children(
        h.div.class('delta').children(`score ${fmt(night?.sleep_score)}`)
      ),
      Tile(h, { label: 'HRV de la nuit', value: fmt(night?.hrv), unit: 'ms' }).children(
        h.div.class('delta').children(hrvStatus(night))
      ),
      Tile(h, { label: 'FC au repos', value: fmt(night?.resting_hr), unit: 'bpm' }).children(
        h.div.class('delta').children(`body battery au réveil ${fmt(night?.body_battery_wake)}`)
      ),
      Tile(h, {
        label: 'Training readiness',
        value: fmt(night?.readiness),
        unit: '/ 100',
      }).children(h.div.class('delta').children(`VO2max ${fmt(night?.vo2max)}`))
    )
  )

type Race = Extract<RacesView[number], { _tag: 'Race' }>

// The target races to come, the nearest first: how far, the course, the predicted time
const RacesAhead = <M>(h: Html.H<M>, races: RacesView, today: string) => {
  const ahead = Arr.filter(
    races,
    (race): race is Race => race._tag === 'Race' && race.date >= today
  )
  if (ahead.length === 0) {
    return null
  }
  return h.section(
    h.h2('Objectifs'),
    h.p
      .class('sub')
      .children(h.a.attr('href', AppRoute.Races.href()).children('toutes les courses →')),
    h.ol.class('races-ahead').children(
      Arr.map(ahead, (race) => {
        const days = daysBetween(today, race.date)
        return h.li
          .key(race.slug)
          .class('card')
          .children(
            h.a
              .class('race-ahead')
              .attr('href', AppRoute.Race.href({ params: { slug: race.slug } }))
              .children(
                h.span
                  .class('race-ahead-count')
                  .children(days === 0 ? "aujourd'hui" : `J−${fmt(days)}`),
                h.span.class('race-ahead-name').children(race.name),
                h.span
                  .class('race-ahead-facts')
                  .children(
                    `${longDay(race.date)} · ${fmt(race.km, 1)} km${race.d_plus >= 100 ? ` · ${fmt(race.d_plus)} m D+` : ''}`
                  ),
                h.span
                  .class('race-ahead-facts')
                  .children(
                    `${race.predicted_s === null ? 'pas encore de prédiction' : `prédit ${hours(race.predicted_s)}`}${race.planned ? ' · plan prêt' : ''}`
                  )
              )
          )
      })
    )
  )
}

// A note's words, after where its pain is pinned: a link to the body map while that part is on
const NoteText = <M>(h: Html.H<M>, note: Morning['notes'][number], body: boolean) => {
  const text = ` : ${note.text}`
  if (note.where === null) {
    return text
  }
  return body
    ? [' · ', h.a.attr('href', AppRoute.Body.href()).children(note.where), text]
    : ` · ${note.where}${text}`
}

// The journal's last notes
const JournalCard = <M>(h: Html.H<M>, notes: Morning['notes'], body: boolean) =>
  h.section
    .class('card')
    .children(
      h.h2('Journal, 14 jours'),
      h.ul(
        Arr.map(notes, (note) =>
          h.li.key(note.time).children(h.strong(dayLabel(note.day)), NoteText(h, note, body))
        )
      )
    )

const WEEK_SERIES = [
  { key: 'run', label: 'Course', color: 'var(--series-1)' },
  { key: 'bike', label: 'Vélo', color: 'var(--series-2)' },
  { key: 'other', label: 'Autre', color: 'var(--series-3)' },
]

const RECOVERY = [
  {
    key: 'hrv',
    heading: 'HRV (ms)',
    title: 'HRV',
    digits: 0,
    value: (night: Night) => night.hrv,
  },
  {
    key: 'resting_hr',
    heading: 'FC au repos (bpm)',
    title: 'FC au repos',
    digits: 0,
    value: (night: Night) => night.resting_hr,
  },
  {
    key: 'sleep',
    heading: 'Sommeil (h)',
    title: 'Sommeil',
    digits: 1,
    value: (night: Night) => (night.sleep_s === null ? null : night.sleep_s / 3600),
  },
] as const

// What the connection needs a hand for
const troubleOf = (loggedIn: boolean, refused: boolean) => {
  if (!loggedIn) {
    return 'Garmin non connecté'
  }
  return refused ? 'Session Garmin refusée' : 'Dernière synchro en échec'
}

// The Garmin connection: a word in the header when all is well, a card when it needs a hand
const GarminLine = <M>(h: Html.H<M>, garmin: DashboardView['garmin']) => {
  const last = Option.getOrUndefined(Arr.findFirst(garmin.runs, (run) => run.finished_at !== null))
  const lastOk = Option.getOrUndefined(Arr.findFirst(garmin.runs, (run) => run.ok === true))
  const synced = garmin.syncing
    ? 'synchro en cours…'
    : `dernière synchro ${when(lastOk?.finished_at ?? null)}`
  if (!garmin.session.logged_in || last?.logged_out === true || last?.ok === false) {
    return h.div
      .class('card row home-garmin')
      .children(
        h.span
          .class('status bad')
          .children(troubleOf(garmin.session.logged_in, last?.logged_out === true)),
        h.span.class('note').children(synced),
        h.a.attr('href', AppRoute.Garmin.href()).children('Reconnecter →')
      )
  }
  return h.span.class('status good').children(`Garmin connecté · ${synced}`)
}

const Training = <M>(h: Html.H<M>, d: Dashboard) => {
  const l7 = d.last7
  const p7 = d.previous7
  return h.section(
    h.h2('7 derniers jours'),
    h.p
      .class('sub')
      .children(`Du ${numericDay(addDays(d.today, -6))} à aujourd'hui, face aux 7 jours d'avant`),
    h.div
      .class('figures')
      .children(
        Tile(h, { label: 'Activités', value: fmt(l7.activities) }).children(
          Delta(h, l7.activities, p7.activities, '')
        ),
        Tile(h, { label: 'Distance', value: fmt(l7.distance_km, 1), unit: 'km' }).children(
          Delta(h, l7.distance_km, p7.distance_km, 'km')
        ),
        Tile(h, { label: 'En mouvement', value: fmt(l7.moving_h, 1), unit: 'h' }).children(
          Delta(h, l7.moving_h, p7.moving_h, 'h')
        ),
        Tile(h, { label: 'Charge', value: fmt(l7.training_load) }).children(
          Delta(h, l7.training_load, p7.training_load, '')
        )
      ),
    h.div.class('card home-volume').children(
      h.h2('Volume par semaine'),
      h.p.class('sub').children('Heures en mouvement, 12 dernières semaines'),
      StackedColumns(h, {
        key: 'weeks',
        props: {
          columns: Arr.map(d.weeks, (week) => ({
            key: week.week,
            values: [week.run_h, week.bike_h, week.other_h],
          })),
          series: WEEK_SERIES,
          unit: 'h',
          title: 'Heures en mouvement par semaine et par sport',
        },
      })
    )
  )
}

const Recovery = <M>(h: Html.H<M>, nights: Dashboard['nights']) =>
  h.section(
    h.h2('Récupération, 28 jours'),
    h.p.class('sub').children('Une mesure par graphique'),
    h.div.class('grid cols-3').children(
      Arr.map(RECOVERY, (measure) =>
        h.div
          .key(measure.key)
          .class('card')
          .children(
            h.h2(measure.heading),
            LineChart(h, {
              key: measure.key,
              props: {
                points: Arr.map(nights, (night) => ({
                  key: night.day,
                  label: dayLabel(night.day),
                  tick: shortDay(night.day),
                  value: measure.value(night),
                })),
                color: 'var(--series-1)',
                format: { kind: 'number', digits: measure.digits },
                title: measure.title,
              },
            })
          )
      )
    )
  )

const Recent = <M>(h: Html.H<M>, recent: Dashboard['recent']) =>
  h.section(
    h.h2('Dernières activités'),
    h.p
      .class('sub')
      .children(h.a.attr('href', AppRoute.Activities.href()).children('toutes les activités →')),
    h.ol.class('recent').children(
      Arr.map(recent, (a) =>
        h.li.key(String(a.id)).children(
          h.a
            .class('recent-row')
            .attr('href', AppRoute.Activity.href({ params: { id: String(a.id) } }))
            .children(
              h.span.class('recent-day').children(dayLabel(a.day)),
              h.span
                .class('recent-name')
                .children(a.name ?? sport(a.sport), h.small(sport(a.sport))),
              h.span
                .class('recent-facts')
                .children(
                  h.span(`${fmt(a.distance_km, 1)} km`),
                  h.span(a.moving_min === null ? '–' : hours(a.moving_min * 60)),
                  h.span(`${pace(a.pace_s)} /km`),
                  h.span(`${fmt(a.avg_hr)} bpm`)
                )
            )
        )
      )
    )
  )

const Loaded = <M>(h: Html.H<M>, view: DashboardView, features: Features, races: RacesView) => {
  const { dashboard: d, garmin } = view
  const empty = d.totals.activities === 0 && d.totals.days === 0
  const last = Option.getOrUndefined(Arr.findFirst(garmin.runs, (run) => run.finished_at !== null))
  const healthy = garmin.session.logged_in && last?.ok !== false
  return [
    h.h1(longDay(d.today)),
    h.p
      .class('sub home-sub')
      .children(healthy ? GarminLine(h, garmin) : 'Ta journée, ta forme, tes objectifs.'),
    !healthy && GarminLine(h, garmin),

    empty &&
      h.section
        .class('card')
        .children(
          h.h2("Aucune donnée pour l'instant"),
          h.p
            .class('note')
            .children(
              'Connecte ton compte Garmin sur la page ',
              h.a.attr('href', AppRoute.Garmin.href()).children('Connexion Garmin'),
              " : la première synchro récupère les 14 derniers jours. Pour tout l'historique, importe l'export Garmin (« Exporter vos données ») avec ",
              h.code('pnpm backfill export.zip'),
              '.'
            )
        ),

    features.includes('today') ? TodayLead(h, view, features) : LastNight(h, d.night),

    features.includes('races') && RacesAhead(h, races, d.today),

    features.includes('journal') &&
      d.morning.notes.length > 0 &&
      JournalCard(h, d.morning.notes, features.includes('body')),

    Training(h, d),
    Recovery(h, d.nights),
    Recent(h, d.recent),

    h.p
      .class('note home-totals')
      .children(
        `${fmt(d.totals.activities)} activités et ${fmt(d.totals.days)} jours en base${d.totals.first_day === null || d.totals.first_day === '' ? '' : ` depuis le ${numericDay(d.totals.first_day)}`} · ${fmt(d.totals.distance_km)} km au total`
      ),
  ]
}

const featuresOf = (settings: AsyncResult.AsyncResult<{ readonly features: Features }, unknown>) =>
  AsyncResult.isSuccess(settings) ? settings.value.features : []

const HomePageNoDeps = Html.component({
  name: 'HomePage',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    settings: { query: GetSettings, args: () => ({}) },
    dashboard: { query: GetDashboard, args: () => ({}) },
    // Read only while that part of the app is on
    races: {
      query: GetRaces,
      args: ({ queries }) => (featuresOf(queries.settings).includes('races') ? {} : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Stats')],
  view: (h) =>
    h.main.class('home').children(
      AsyncResult.match(h.queries.dashboard, {
        onInitial: () => [h.h1('Stats'), h.p.class('muted').children('Chargement…')],
        onFailure: () => [
          h.h1('Stats'),
          h.p.attr('role', 'alert').children('Le tableau de bord ne se charge pas.'),
        ],
        onSuccess: ({ value }) =>
          Loaded(
            h,
            value,
            featuresOf(h.queries.settings),
            AsyncResult.isSuccess(h.queries.races) ? h.queries.races.value : []
          ),
      })
    ),
})

export const HomePage = HomePageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetSettings.layer, GetDashboard.layer, GetRaces.layer))
)
