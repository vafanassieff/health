import { Layer, Schema, Array as Arr, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { ActivityView } from '../../api/views.ts'
import { duration, fmt, hours, localTime, longDay, pace, sport } from '../../format.ts'
import { LineChart } from '../charts/line-chart.ts'
import { zoneParts } from '../charts/parts.ts'
import { RouteMap } from '../charts/route-map.ts'
import { SegmentedBar } from '../charts/segmented-bar.ts'
import { AreaDownload, AreaDownloadLayer, AreaStatus } from '../map/area-download.ts'
import { RaceMap, RaceMapHint } from '../map/race-map.ts'
import { minuteIndexAt, pointAtTime } from '../map/track-time.ts'
import { GetActivity } from '../queries/get-activity.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { AppRoute } from '../routes.ts'

// One activity: its numbers, its route, its time per HR zone, its pace, HR and altitude minute by
// minute (one crosshair for the three), its kilometres and laps. With the races on (an optional
// part, see features.ts), the route also stands in 3D on the relief as a race's, on one cursor
// with the charts: hover either, the other follows (the map's flight too).
//
// The route is drawn flat with no tiles at all, so nothing about where you run leaves the app.
// The 3D map stands on this server's own tiles only: shown at once when a local area holds the
// route (a race's, an earlier run's). Elsewhere "Voir en 3D" asks the server to download the
// area's IGN relief and photos (races/areas.ts): IGN then receives a rectangle around the run,
// from the server, never from the browser. Each new place is asked for by its own click.

type Activity = NonNullable<ActivityView>

const INTENSITY: Record<string, string> = {
  active: 'effort',
  rest: 'repos',
  warmup: 'échauffement',
  cooldown: 'retour au calme',
  recovery: 'récup',
  interval: 'fractionné',
}

// An activity has no segments, aid stations or cutoffs to mark on its map
const NONE: ReadonlyArray<never> = []

const ActivityPageMessage = UiSchema.TaggedEnum({
  HoveredChart: { index: Schema.NullOr(Schema.Finite) },
  HoveredMap: { index: Schema.NullOr(Schema.Finite) },
})

// The activity's id, null for an address that cannot be one (as the server would refuse it)
const idOf = (route: { readonly params: { readonly id: string } }) => {
  const id = Number(route.params.id)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

const Fact = <M>(h: Html.H<M>, label: string, value: string, unit?: string) =>
  h.div(
    h.div.class('label').children(label),
    h.div.class('value').children(value, unit !== undefined && value !== '–' && h.small(unit))
  )

const NotFound = <M>(h: Html.H<M>) =>
  h.main(
    h.h1('Activité introuvable'),
    h.p
      .class('note')
      .children(
        "Elle n'est pas (encore) en base. ",
        h.a.attr('href', AppRoute.Runs.href()).children('Retour aux courses')
      )
  )

const Numbers = <M>(h: Html.H<M>, a: Activity) =>
  h.section
    .class('card')
    .style({ marginTop: '0' })
    .children(
      h.div
        .class('hero')
        .children(
          a.distance_km !== null && a.distance_km > 0
            ? [fmt(a.distance_km, 2), h.small('km')]
            : hours(a.moving_s)
        ),
      h.div
        .class('facts')
        .children(
          Fact(h, 'Durée', duration(a.moving_s)),
          a.elapsed_s !== null &&
            a.moving_s !== null &&
            a.elapsed_s - a.moving_s > 60 &&
            Fact(h, 'Pauses comprises', duration(a.elapsed_s)),
          a.on_foot
            ? Fact(h, 'Allure', pace(a.pace_s), '/km')
            : Fact(h, 'Vitesse', fmt(a.speed_kmh, 1), 'km/h'),
          Fact(h, 'FC moyenne', fmt(a.avg_hr), 'bpm'),
          Fact(h, 'FC max', fmt(a.max_hr), 'bpm'),
          Fact(h, 'D+', fmt(a.ascent_m), 'm'),
          a.cadence !== null &&
            Fact(h, 'Cadence', fmt(a.cadence), a.on_foot ? 'pas/min' : 'tr/min'),
          a.ground_contact_ms !== null && Fact(h, 'Contact au sol', fmt(a.ground_contact_ms), 'ms'),
          a.vertical_oscillation_cm !== null &&
            Fact(h, 'Oscillation verticale', fmt(a.vertical_oscillation_cm, 1), 'cm'),
          a.vertical_ratio_pct !== null &&
            Fact(h, 'Rapport vertical', fmt(a.vertical_ratio_pct, 1), '%'),
          a.step_length_m !== null && Fact(h, 'Longueur de pas', fmt(a.step_length_m, 2), 'm'),
          a.avg_power !== null && Fact(h, 'Puissance', fmt(a.avg_power), 'W'),
          Fact(h, 'Charge', fmt(a.training_load)),
          Fact(
            h,
            'Effet aérobie / anaérobie',
            `${fmt(a.aerobic_te, 1)} / ${fmt(a.anaerobic_te, 1)}`
          ),
          a.decoupling_pct !== null &&
            Fact(
              h,
              a.on_foot ? 'Découplage allure/FC' : 'Découplage vitesse/FC',
              fmt(a.decoupling_pct, 1),
              '%'
            ),
          a.rpe !== null && Fact(h, 'Effort ressenti', fmt(a.rpe), '/ 10'),
          Fact(h, 'Calories', fmt(a.calories), 'kcal')
        ),
      a.decoupling_pct !== null &&
        h.p
          .class('note', 'muted')
          .style({ marginBottom: '0' })
          .children(
            "Découplage : de combien la vitesse par battement baisse de la 1re à la 2e moitié. Sous 5 %, l'effort est resté aérobie."
          ),
      a.ground_contact_ms !== null &&
        h.p
          .class('note', 'muted')
          .style({ marginBottom: '0' })
          .children(
            'Contact au sol, oscillation, rapport vertical et longueur de pas : mesurés au poignet, ils suivent la vitesse. Compare deux sorties à la même allure.'
          )
    )

const Splits = <M>(h: Html.H<M>, a: Activity) =>
  h.section
    .class('card')
    .children(
      h.h2('Kilomètre par kilomètre'),
      h.div
        .class('table-wrap')
        .children(
          h.table(
            h.thead(
              h.tr(
                h.th('km'),
                h.th.class('num').children('Temps'),
                h.th.class('num').children('Allure'),
                h.th.class('num').children('FC moy.'),
                h.th.class('num').children('FC max'),
                h.th.class('num').children('Cadence'),
                h.th.class('num').children('D+ / D−')
              )
            ),
            h.tbody(
              Arr.map(a.splits, (split) =>
                h.tr
                  .key(String(split.km))
                  .children(
                    h.td(
                      String(split.km),
                      split.distance_km < 0.99 &&
                        h.span.class('muted').children(` (${fmt(split.distance_km, 2)} km)`)
                    ),
                    h.td.class('num').children(split.time),
                    h.td.class('num').children(split.pace),
                    h.td.class('num').children(fmt(split.avg_hr)),
                    h.td.class('num').children(fmt(split.max_hr)),
                    h.td.class('num').children(fmt(split.cadence)),
                    h.td.class('num').children(`${fmt(split.ascent_m)} / ${fmt(split.descent_m)}`)
                  )
              )
            )
          )
        )
    )

type Lap = Activity['laps'][number]

// A lap's type in French; one Garmin names otherwise, as Garmin names it
const intensityOf = (intensity: string | null) =>
  intensity === null || intensity === '' ? '' : (INTENSITY[intensity] ?? intensity)

// Pace on foot, speed for the rest
const lapSpeed = (onFoot: boolean, lap: Lap) => {
  if (onFoot) {
    return pace(lap.pace_s)
  }
  return lap.speed_kmh === null ? '–' : `${fmt(lap.speed_kmh, 1)} km/h`
}

const Laps = <M>(h: Html.H<M>, a: Activity) =>
  h.section
    .class('card')
    .children(
      h.h2('Tours'),
      h.div
        .class('table-wrap')
        .children(
          h.table(
            h.thead(
              h.tr(
                h.th('Tour'),
                h.th('Type'),
                h.th.class('num').children('Distance'),
                h.th.class('num').children('Temps'),
                h.th.class('num').children(a.on_foot ? 'Allure' : 'Vitesse'),
                h.th.class('num').children('FC moy.'),
                h.th.class('num').children('FC max'),
                h.th.class('num').children('D+')
              )
            ),
            h.tbody(
              Arr.map(a.laps, (lap) =>
                h.tr
                  .key(String(lap.lap))
                  .children(
                    h.td(String(lap.lap)),
                    h.td(intensityOf(lap.intensity)),
                    h.td
                      .class('num')
                      .children(
                        lap.distance_m === null ? '–' : `${fmt(lap.distance_m / 1000, 2)} km`
                      ),
                    h.td.class('num').children(duration(lap.moving_s)),
                    h.td.class('num').children(lapSpeed(a.on_foot, lap)),
                    h.td.class('num').children(fmt(lap.avg_hr)),
                    h.td.class('num').children(fmt(lap.max_hr)),
                    h.td.class('num').children(fmt(lap.ascent_m))
                  )
              )
            )
          )
        )
    )

const ActivityPageNoDeps = Html.component({
  name: 'ActivityPage',
  props: Schema.Struct({ route: AppRoute.subset(['Activity']) }),
  // The cursor: a minute of the charts, or a point of the map's track, whichever was hovered last
  model: Schema.Struct({
    chart: Schema.NullOr(Schema.Finite),
    map: Schema.NullOr(Schema.Finite),
  }),
  message: ActivityPageMessage,
  queries: {
    activity: {
      query: GetActivity,
      args: ({ props }) => {
        const id = idOf(props.route)
        return id === null ? undefined : { id }
      },
    },
    settings: { query: GetSettings, args: () => ({}) },
  },
}).make({
  init: () => ({ chart: null, map: null }),
  update: {
    HoveredChart: (_, { index }) => ({ chart: index, map: null }),
    HoveredMap: (_, { index }) => ({ chart: null, map: index }),
  },
  head: ({ queries }) => [
    Head.title(
      (AsyncResult.isSuccess(queries.activity) ? queries.activity.value?.name : null) ?? 'Activité'
    ),
  ],
  view: (h, model) => {
    // The 3D map belongs to the races: without them the page neither loads it nor asks for areas
    const races =
      AsyncResult.isSuccess(h.queries.settings) &&
      h.queries.settings.value.features.includes('races')

    const Zones = (a: Activity) => [
      h.h2('Temps par zone de FC'),
      a.zones === null
        ? h.p.class('note', 'muted').children('Pas de zones pour cette activité.')
        : SegmentedBar(h, {
            key: 'zones',
            props: {
              parts: zoneParts(a.zones),
              format: { kind: 'hours' },
              title: 'Temps par zone de FC',
            },
          }),
    ]

    const Flat = (a: Activity) =>
      RouteMap(h, {
        key: 'route',
        props: { points: a.route, title: `Tracé de ${a.name ?? 'l’activité'}` },
      })

    // The route's card with the races on: in 3D where a local area holds it, else flat with
    // the offer to download its area
    const Route = (a: Activity, hasAlt: boolean) => {
      const mapCursor =
        model.map ??
        (model.chart === null
          ? null
          : pointAtTime(a.track, ((a.minutes[0]?.minute ?? 0) + model.chart) * 60 + 30))
      const cursor = mapCursor === null ? undefined : a.track[mapCursor]
      if (a.track.length < 2 || a.dem === null || a.bounds === null) {
        return h.section
          .class('card')
          .children(h.div.class('heading').children(h.h2('Tracé')), Flat(a))
      }
      if (a.dem.area === null) {
        return AreaDownload(h, {
          props: { target: { activity: a.id } },
          view: (areaDownload) =>
            h.section
              .class('card')
              .children(
                h.div
                  .class('heading')
                  .children(
                    h.h2('Tracé'),
                    areaDownload.start(h.button.class('secondary')).children('Voir en 3D')
                  ),
                Flat(a),
                h.div
                  .class('race-area')
                  .children(
                    AreaStatus(
                      h,
                      areaDownload.progress,
                      'La 3D télécharge une fois, depuis le serveur, le relief et les photos IGN de la zone : IGN (et AWS hors de France) reçoit un rectangle autour de la sortie.'
                    )
                  )
              ),
        })
      }
      return h.section.class('card').children(
        h.div.class('heading').children(h.h2('Tracé en 3D')),
        h.div.class('hud-map').children(
          RaceMap(h, {
            props: {
              track: a.track,
              cuts: NONE,
              marks: NONE,
              dem: a.dem,
              ortho: a.ortho,
              bounds: a.bounds,
              hover: mapCursor,
            },
            onEmit: { Hovered: ({ index }) => ActivityPageMessage.HoveredMap({ index }) },
          }),
          RaceMapHint(h)
        ),
        h.p
          .class('hud-readout')
          .attr('aria-live', 'polite')
          .children(
            cursor === undefined
              ? 'Survole le tracé ou les courbes'
              : `km ${fmt(cursor[3] / 1000, 2)}${hasAlt ? ` · ${fmt(cursor[2])} m` : ''}${cursor[4] === null ? '' : ` · ${duration(cursor[4])}`}`
          )
      )
    }

    const Found = (a: Activity) => {
      const firstMinute = a.minutes[0]?.minute ?? 0
      const minuteHover =
        model.chart ??
        (model.map === null
          ? null
          : minuteIndexAt(a.track, model.map, firstMinute, a.minutes.length))
      const series = (value: (m: Activity['minutes'][number]) => number | null) =>
        Arr.map(a.minutes, (m) => ({
          key: String(m.minute),
          label: `${m.minute} min`,
          value: value(m),
        }))
      const hasAlt = Arr.some(a.minutes, (m) => m.alt !== null)
      // Slower than this, a stop rather than a pace: 15 min/km running, 30 walking or hiking
      const slowest = Str.includes(a.sport, 'running') ? 900 : 1800
      const hasHr = Arr.some(a.minutes, (m) => m.hr !== null)
      const onEmit = {
        Hovered: ({ index }: { readonly index: number | null }) =>
          ActivityPageMessage.HoveredChart({ index }),
      }
      return h.main(
        h.p
          .class('note')
          .children(
            h.a
              .attr('href', a.on_foot ? AppRoute.Runs.href() : AppRoute.Home.href())
              .children(`← ${a.on_foot ? 'Courses' : 'Stats'}`)
          ),
        h.h1(a.name ?? sport(a.sport)),
        h.p
          .class('sub')
          .children(
            `${sport(a.sport)} · ${longDay(a.day)} à ${localTime(a.start_local)}${
              a.workout_name !== null && !Str.includes(a.name ?? '', a.workout_name)
                ? ` · séance « ${a.workout_name} »`
                : ''
            }${a.gear === null || a.gear === '' ? '' : ` · ${a.gear}`}`
          ),
        Numbers(h, a),
        races
          ? [Route(a, hasAlt), h.section.class('card').children(Zones(a))]
          : h.div
              .class('grid', 'cols-2')
              .style({ marginTop: '14px' })
              .children(
                h.section.class('card').style({ marginTop: '0' }).children(h.h2('Tracé'), Flat(a)),
                h.section.class('card').style({ marginTop: '0' }).children(Zones(a))
              ),
        a.minutes.length > 1 &&
          h.section.class('card').children(
            h.h2('Minute par minute'),
            h.p.class('sub').children('Moyenne de chaque minute · un seul curseur pour les trois'),
            h.div.class('stack-charts').children(
              a.on_foot
                ? [
                    h.h3('Allure (min/km, plus haut = plus rapide)'),
                    LineChart(h, {
                      key: 'pace',
                      props: {
                        points: series((m) =>
                          m.pace_s !== null && m.pace_s < slowest ? m.pace_s : null
                        ),
                        color: 'var(--series-1)',
                        format: { kind: 'pace' },
                        title: 'Allure',
                        invert: true,
                        height: 130,
                        hover: minuteHover,
                      },
                      onEmit,
                    }),
                  ]
                : [
                    h.h3('Vitesse (km/h)'),
                    LineChart(h, {
                      key: 'speed',
                      props: {
                        points: series((m) => m.speed_kmh),
                        color: 'var(--series-1)',
                        format: { kind: 'number', digits: 1 },
                        title: 'Vitesse',
                        height: 130,
                        hover: minuteHover,
                      },
                      onEmit,
                    }),
                  ],
              hasHr && [
                h.h3('Fréquence cardiaque (bpm)'),
                LineChart(h, {
                  key: 'hr',
                  props: {
                    points: series((m) => m.hr),
                    color: 'var(--series-1)',
                    format: { kind: 'number' },
                    title: 'FC',
                    height: 130,
                    hover: minuteHover,
                  },
                  onEmit,
                }),
              ],
              hasAlt && [
                h.h3('Altitude (m)'),
                LineChart(h, {
                  key: 'alt',
                  props: {
                    points: series((m) => m.alt),
                    color: 'var(--series-1)',
                    format: { kind: 'number' },
                    title: 'Altitude',
                    height: 110,
                    hover: minuteHover,
                  },
                  onEmit,
                }),
              ]
            )
          ),
        a.on_foot && a.splits.length > 0 && Splits(h, a),
        a.laps.length > 1 && Laps(h, a)
      )
    }

    if (idOf(h.props.route) === null) {
      return NotFound(h)
    }
    return AsyncResult.match(h.queries.activity, {
      onInitial: () => h.main(h.p.class('muted').children('Chargement…')),
      onFailure: () => h.main(h.p.attr('role', 'alert').children('L’activité ne se charge pas.')),
      onSuccess: ({ value }) => (value === null ? NotFound(h) : Found(value)),
    })
  },
})

export const ActivityPage = ActivityPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetActivity.layer, GetSettings.layer, AreaDownloadLayer))
)
