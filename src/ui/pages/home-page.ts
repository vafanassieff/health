import { DateTime, Layer, Schema, Array as Arr, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { DashboardView, RacesView } from '../../api/views.ts'
import { addDays } from '../../days.ts'
import type { Feature } from '../../features.ts'
import { dayLabel, fmt, hours, hrvStatus, longDay, numericDay, pace, sport } from '../../format.ts'
import type { Dashboard, HomeDay, Night } from '../../stats.ts'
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

// The home page, in two layouts. The core's is "Stats": the totals, the Garmin connection, the
// last 7 days, the last night, 12 weeks of training, 28 days of recovery, the latest activities
// in a table. The `today` part replaces it by the day's four questions, in order: this morning
// (the verdict on the night, the decision, its numbers), today (the plan, started from here as
// the decision says; the energy; the caffeine in one line), the last session, this week against
// the one before. The trends live on their own pages (Sommeil, Sorties, Séances), a line away;
// the Garmin connection is a word in the header and a card only when it needs a hand. The target
// races to come and the journal add theirs to either.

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

// The night's four figures, as the day's lead labels them
const NightFigures = <M>(h: Html.H<M>, night: Night | null) => [
  Tile(h, { label: 'Sommeil', value: hours(night?.sleep_s) }).children(
    h.div.class('delta').children(`score ${fmt(night?.sleep_score)}`)
  ),
  Tile(h, { label: 'HRV', value: fmt(night?.hrv), unit: 'ms' }).children(
    h.div.class('delta').children(hrvStatus(night?.hrv_status))
  ),
  Tile(h, { label: 'FC au repos', value: fmt(night?.resting_hr), unit: 'bpm' }).children(
    h.div.class('delta').children(`Body Battery ${fmt(night?.body_battery_wake)}`)
  ),
  Tile(h, { label: 'Disponibilité', value: fmt(night?.readiness), unit: '/ 100' }).children(
    h.div.class('delta').children(`VO2max ${fmt(night?.vo2max)}`)
  ),
]

// The day first (the `today` part): this morning beside today. The strength session, the
// nutrition plan and the caffeine are each their own part of the app.
const TodayLead = <M>(h: Html.H<M>, view: DashboardView, features: Features) => {
  const { caffeine, dashboard: d } = view
  return h.section.class('home-lead').children(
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
        VerdictCard(h, d.morning),
        h.div.class('figures').children(NightFigures(h, d.night))
      ),
    h.div.class('home-day').children(
      h.h2("Aujourd'hui"),
      h.p.class('sub').children("ce qui est prévu, ce qu'il faut manger"),
      PlanCard(h, {
        sessions: d.morning.today.sessions,
        planned: d.day.planned,
        strength: features.includes('strength') ? d.morning.strength : null,
        decision: d.morning.decision,
      }),
      EnergyLine(h, d.day, features.includes('nutrition')),
      features.includes('caffeine') && CafeCard(h, { props: { today: caffeine, compact: true } })
    )
  )
}

// The core's: the last night's numbers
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
        h.div.class('delta').children(hrvStatus(night?.hrv_status))
      ),
      Tile(h, { label: 'FC au repos', value: fmt(night?.resting_hr), unit: 'bpm' }).children(
        h.div.class('delta').children(`Body Battery au réveil ${fmt(night?.body_battery_wake)}`)
      ),
      Tile(h, {
        label: 'Disponibilité',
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
      .children(h.a.attr('href', AppRoute.Races.href()).children('tous les objectifs →')),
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
const NoteText = <M>(h: Html.H<M>, note: HomeDay['notes'][number], body: boolean) => {
  const text = ` : ${note.text}`
  if (note.where === null) {
    return text
  }
  return body
    ? [' · ', h.a.attr('href', AppRoute.Body.href()).children(note.where), text]
    : ` · ${note.where}${text}`
}

// The journal's last notes
const JournalCard = <M>(h: Html.H<M>, notes: HomeDay['notes'], body: boolean) =>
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

// The core's Garmin connection: always a card, its state, its last sync, the way to its page
const GarminCard = <M>(h: Html.H<M>, garmin: DashboardView['garmin']) => {
  const last = Option.getOrUndefined(Arr.findFirst(garmin.runs, (run) => run.finished_at !== null))
  const lastOk = Option.getOrUndefined(Arr.findFirst(garmin.runs, (run) => run.ok === true))
  const { account, logged_in: loggedIn } = garmin.session
  const state = () => {
    if (!loggedIn) {
      return h.span.class('status bad').children('Garmin non connecté')
    }
    if (last?.logged_out === true) {
      return h.span.class('status bad').children('Session Garmin refusée')
    }
    return last?.ok === false
      ? h.span.class('status wait').children('Dernière synchro en échec')
      : h.span
          .class('status good')
          .children(
            `Garmin connecté${account === null ? '' : ` : ${account.full_name ?? account.display_name}`}`
          )
  }
  return h.div
    .class('card row stats-garmin')
    .children(
      h.div
        .class('row')
        .children(
          state(),
          h.span
            .class('note')
            .children(
              garmin.syncing
                ? 'Synchro en cours…'
                : `Dernière synchro réussie : ${when(lastOk?.finished_at ?? null)}`
            )
        ),
      h.a
        .attr('href', AppRoute.Garmin.href())
        .children(loggedIn ? 'Gérer la connexion' : 'Connecter mon compte →')
    )
}

// The day's Garmin connection: a word in the header when all is well, a card when it needs a hand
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

// The last 7 days against the 7 before, in four figures; each layout has its words for two of them
const WeekFigures = <M>(
  h: Html.H<M>,
  d: Dashboard,
  labels: { readonly moving: string; readonly load: string }
) => {
  const l7 = d.last7
  const p7 = d.previous7
  return [
    Tile(h, { label: 'Activités', value: fmt(l7.activities) }).children(
      Delta(h, l7.activities, p7.activities, '')
    ),
    Tile(h, { label: 'Distance', value: fmt(l7.distance_km, 1), unit: 'km' }).children(
      Delta(h, l7.distance_km, p7.distance_km, 'km')
    ),
    Tile(h, { label: labels.moving, value: fmt(l7.moving_h, 1), unit: 'h' }).children(
      Delta(h, l7.moving_h, p7.moving_h, 'h')
    ),
    Tile(h, { label: labels.load, value: fmt(l7.training_load) }).children(
      Delta(h, l7.training_load, p7.training_load, '')
    ),
  ]
}

// 12 weeks of training, an hour a sport: what its card holds
const Volume = <M>(h: Html.H<M>, weeks: Dashboard['weeks']) => [
  h.h2('Volume par semaine'),
  h.p.class('sub').children('Heures en mouvement, 12 dernières semaines'),
  StackedColumns(h, {
    key: 'weeks',
    props: {
      columns: Arr.map(weeks, (week) => ({
        key: week.week,
        values: [week.run_h, week.bike_h, week.other_h],
      })),
      series: WEEK_SERIES,
      unit: 'h',
      title: 'Heures en mouvement par semaine et par sport',
    },
  }),
]

// The core's last 7 days
const Week = <M>(h: Html.H<M>, d: Dashboard) =>
  h.section(
    h.h2('7 derniers jours'),
    h.p.class('sub').children(`Du ${numericDay(addDays(d.today, -6))} à aujourd'hui`),
    h.div
      .class('grid cols-4')
      .children(WeekFigures(h, d, { moving: 'Temps en mouvement', load: "Charge d'entraînement" }))
  )

// The day's week: the last 7 days against the 7 before, over the 12 weeks
const ThisWeek = <M>(h: Html.H<M>, d: Dashboard) =>
  h.section(
    h.h2('Cette semaine'),
    h.p
      .class('sub')
      .children(
        `Du ${numericDay(addDays(d.today, -6))} à aujourd'hui, face aux 7 jours d'avant · `,
        h.a.attr('href', AppRoute.Runs.href()).children('les tendances des sorties →')
      ),
    h.div.class('figures').children(WeekFigures(h, d, { moving: 'En mouvement', load: 'Charge' })),
    h.div.class('card home-volume').children(Volume(h, d.weeks))
  )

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

// The core's latest activities: a table
const RecentTable = <M>(h: Html.H<M>, recent: Dashboard['recent']) =>
  h.section
    .class('card')
    .children(
      h.h2('Dernières activités'),
      h.p
        .class('sub')
        .children(h.a.attr('href', AppRoute.Activities.href()).children('toutes les séances →')),
      h.div
        .class('table-wrap')
        .children(
          h.table(
            h.thead(
              h.tr(
                h.th('Jour'),
                h.th('Sport'),
                h.th('Nom'),
                h.th.class('num').children('km'),
                h.th.class('num').children('Durée'),
                h.th.class('num').children('Allure'),
                h.th.class('num').children('FC moy.'),
                h.th.class('num').children('Charge')
              )
            ),
            h.tbody(
              Arr.map(recent, (a) =>
                h.tr
                  .key(String(a.id))
                  .children(
                    h.td(dayLabel(a.day)),
                    h.td(sport(a.sport)),
                    h.td(
                      h.a
                        .attr('href', AppRoute.Activity.href({ params: { id: String(a.id) } }))
                        .children(a.name ?? sport(a.sport))
                    ),
                    h.td.class('num').children(fmt(a.distance_km, 1)),
                    h.td
                      .class('num')
                      .children(a.moving_min === null ? '–' : hours(a.moving_min * 60)),
                    h.td.class('num').children(pace(a.pace_s)),
                    h.td.class('num').children(fmt(a.avg_hr)),
                    h.td.class('num').children(fmt(a.training_load))
                  )
              )
            )
          )
        )
    )

// The day's last session, as one row: Activités lists them all
const LastSession = <M>(h: Html.H<M>, recent: Dashboard['recent']) => {
  const last = Option.getOrUndefined(Arr.head(recent))
  return h.section(
    h.h2('Dernière séance'),
    h.p
      .class('sub')
      .children(h.a.attr('href', AppRoute.Activities.href()).children('toutes les séances →')),
    last === undefined
      ? h.p.class('note').children('Pas encore de séance enregistrée.')
      : h.ol.class('recent').children(
          h.li.key(String(last.id)).children(
            h.a
              .class('recent-row')
              .attr('href', AppRoute.Activity.href({ params: { id: String(last.id) } }))
              .children(
                h.span.class('recent-day').children(dayLabel(last.day)),
                h.span
                  .class('recent-name')
                  .children(last.name ?? sport(last.sport), h.small(sport(last.sport))),
                h.span
                  .class('recent-facts')
                  .children(
                    h.span(`${fmt(last.distance_km, 1)} km`),
                    h.span(last.moving_min === null ? '–' : hours(last.moving_min * 60)),
                    h.span(`${pace(last.pace_s)} /km`),
                    h.span(`${fmt(last.avg_hr)} bpm`)
                  )
              )
          )
        )
  )
}

// What the database holds, in a line
const totalsOf = (totals: Dashboard['totals']) =>
  `${fmt(totals.activities)} activités et ${fmt(totals.days)} jours en base${totals.first_day === null || totals.first_day === '' ? '' : ` depuis le ${numericDay(totals.first_day)}`} · ${fmt(totals.distance_km)} km au total`

// How to start, while the database is empty
const Empty = <M>(h: Html.H<M>, totals: Dashboard['totals']) =>
  totals.activities === 0 &&
  totals.days === 0 &&
  h.section
    .class('card')
    .children(
      h.h2("Aucune donnée pour l'instant"),
      h.p
        .class('note')
        .children(
          'Connecte ton compte Garmin sur la page ',
          h.a.attr('href', AppRoute.Garmin.href()).children('Connexion Garmin'),
          " : la première synchro récupère les 14 derniers jours, et « Récupérer tout l'historique » le reste."
        )
    )

// The races to come and the journal, each while its part is on
const Extras = <M>(h: Html.H<M>, d: Dashboard, features: Features, races: RacesView) => [
  features.includes('races') && RacesAhead(h, races, d.today),
  features.includes('journal') &&
    d.day.notes.length > 0 &&
    JournalCard(h, d.day.notes, features.includes('body')),
]

// The core's page
const Stats = <M>(h: Html.H<M>, view: DashboardView, features: Features, races: RacesView) => {
  const { dashboard: d, garmin } = view
  return [
    h.h1('Stats'),
    h.p.class('sub').children(totalsOf(d.totals)),
    GarminCard(h, garmin),
    Empty(h, d.totals),
    ...Extras(h, d, features, races),
    Week(h, d),
    LastNight(h, d.night),
    h.section.class('card').children(Volume(h, d.weeks)),
    Recovery(h, d.nights),
    RecentTable(h, d.recent),
  ]
}

// The day's page (the `today` part)
const Day = <M>(h: Html.H<M>, view: DashboardView, features: Features, races: RacesView) => {
  const { dashboard: d, garmin } = view
  const last = Option.getOrUndefined(Arr.findFirst(garmin.runs, (run) => run.finished_at !== null))
  const healthy = garmin.session.logged_in && last?.ok !== false
  return [
    h.h1(longDay(d.today)),
    h.p
      .class('sub home-sub')
      .children(healthy ? GarminLine(h, garmin) : 'Ta journée, ta forme, tes objectifs.'),
    !healthy && GarminLine(h, garmin),
    Empty(h, d.totals),
    TodayLead(h, view, features),
    LastSession(h, d.recent),
    ThisWeek(h, d),
    ...Extras(h, d, features, races),
  ]
}

const Loaded = <M>(h: Html.H<M>, view: DashboardView, features: Features, races: RacesView) =>
  features.includes('today') ? Day(h, view, features, races) : Stats(h, view, features, races)

const featuresOf = (settings: AsyncResult.AsyncResult<{ readonly features: Features }, unknown>) =>
  AsyncResult.isSuccess(settings) ? settings.value.features : []

// The page's name, its tab's (nav.ts)
const titleOf = (features: Features) => (features.includes('today') ? 'Aujourd’hui' : 'Stats')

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
  head: ({ queries }) => [Head.title(titleOf(featuresOf(queries.settings)))],
  view: (h) =>
    h.main.class('home').children(
      AsyncResult.match(h.queries.dashboard, {
        onInitial: () => [
          h.h1(titleOf(featuresOf(h.queries.settings))),
          h.p.class('muted').children('Chargement…'),
        ],
        onFailure: () => [
          h.h1(titleOf(featuresOf(h.queries.settings))),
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
