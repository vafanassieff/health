import { Layer, Schema, pipe, Array as Arr, Option, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { RaceView } from '../../api/views.ts'
import { duration, fmt, longDay, pace } from '../../format.ts'
import type { SegmentView } from '../../races/race.ts'
import { SlugSchema } from '../../races/slug.ts'
import { LineChart } from '../charts/line-chart.ts'
import type { LinePoint } from '../charts/line-chart.ts'
import { AreaDownload, AreaDownloadLayer, AreaStatus } from '../map/area-download.ts'
import { RaceMap, RaceMapHint } from '../map/race-map.ts'
import { marksOf, pointAt } from '../map/track.ts'
import type { TrackPoint } from '../map/track.ts'
import { GetRace } from '../queries/get-race.ts'
import { AppRoute } from '../routes.ts'

// One race: its numbers, the course in 3D on its relief, the profile (one cursor with the map),
// and the plan per segment with the predicted times, the passing times and the fuelling. Until the
// server has the course's area of IGN relief and photos (downloaded when the course was written),
// the map stands on AWS's relief, and the page offers the download with its progress.

type Race = NonNullable<RaceView>
type Prediction = NonNullable<Race['view']['prediction']>

const KINDS: Record<SegmentView['kind'], string> = {
  climb: 'Montée',
  descent: 'Descente',
  flat: 'Plat',
}

// Points of the profile: one in 4 of the course's (every 100 m)
const PROFILE_EVERY = 4

const isSlug = Schema.is(SlugSchema)

// The profile's points, kept per course: the page renders at each move of the cursor
const profiles = new WeakMap<ReadonlyArray<TrackPoint>, ReadonlyArray<LinePoint>>()
export const profileOf = (track: ReadonlyArray<TrackPoint>) => {
  const known = profiles.get(track)
  if (known !== undefined) {
    return known
  }
  const profile = pipe(
    track,
    Arr.filter((_, i) => i % PROFILE_EVERY === 0 || i === track.length - 1),
    Arr.map((point) => ({
      key: String(point[3]),
      label: `km ${fmt(point[3] / 1000, 1)}`,
      tick: fmt(point[3] / 1000, 0),
      value: point[2],
    }))
  )
  profiles.set(track, profile)
  return profile
}

const RacePageMessage = UiSchema.TaggedEnum({
  // The course point under the map's pointer or the profile's crosshair, none once it leaves
  HoveredTrack: { index: Schema.NullOr(Schema.Finite) },
})

const Fact = <M>(h: Html.H<M>, label: string, value: string) =>
  h.div
    .class('hud-fact')
    .children(h.div.class('label').children(label), h.div.class('value').children(value))

const NotFound = <M>(h: Html.H<M>) =>
  h.main
    .class('hud')
    .children(
      h.h1('Objectif introuvable'),
      h.p
        .class('note')
        .children(h.a.attr('href', AppRoute.Races.href()).children('Retour aux objectifs'))
    )

const Segments = <M>(h: Html.H<M>, view: Race['view']) =>
  h.div.class('table-wrap').children(
    h.table.class('hud-table').children(
      h.thead(
        h.tr(
          h.th('#'),
          h.th('Type'),
          h.th.class('num').children('km'),
          h.th.class('num').children('Dist.'),
          h.th.class('num').children('D+ / D−'),
          h.th.class('num').children('Pente'),
          h.th.class('num').children('km-effort'),
          h.th('Cible'),
          h.th.class('num').children('Temps'),
          h.th.class('num').children('Passage'),
          h.th.class('num').children('Gels'),
          h.th.class('num').children('Eau'),
          h.th('Notes')
        )
      ),
      h.tbody(
        Arr.map(view.segments, (segment, i) => {
          const timed = view.prediction?.segments[i]
          const plan = segment.plan
          const target = Arr.filter(
            [
              plan?.pace_s === undefined ? null : `${pace(plan.pace_s)}/km`,
              plan?.hr === undefined ? null : `FC ${plan.hr.low}–${plan.hr.high}`,
            ],
            (part) => part !== null
          )
          const notes = pipe(
            [plan?.fuel, plan?.notes],
            Arr.filter((text) => text !== undefined),
            Arr.join(' — ')
          )
          return h.tr
            .key(String(segment.index))
            .class(`seg-${segment.kind}`)
            .children(
              h.td(String(segment.index)),
              h.td(h.span.class('hud-kind', segment.kind).children(KINDS[segment.kind])),
              h.td.class('num').children(`${fmt(segment.from_km, 1)}–${fmt(segment.to_km, 1)}`),
              h.td.class('num').children(fmt(segment.km, 2)),
              h.td.class('num').children(`+${fmt(segment.d_plus)} / −${fmt(segment.d_minus)}`),
              h.td.class('num').children(`${fmt(segment.grade_pct, 1)} %`),
              h.td.class('num').children(fmt(segment.km_effort, 1)),
              h.td(target.length === 0 ? '–' : Arr.join(target, ' · ')),
              h.td.class('num').children(duration(timed?.time_s)),
              h.td
                .class('num')
                .children(timed === undefined ? '–' : (timed.clock?.end ?? duration(timed.end_s))),
              h.td.class('num').children(timed === undefined ? '–' : fmt(timed.gels)),
              h.td.class('num').children(timed === undefined ? '–' : `${fmt(timed.water_ml)} ml`),
              h.td.class('hud-notes').children(notes === '' ? '–' : notes)
            )
        })
      )
    )
  )

const Passings = <M>(h: Html.H<M>, prediction: Prediction) =>
  h.section
    .class('hud-panel')
    .children(
      h.h2.class('hud-title').children('Ravitos et barrières'),
      prediction.passings.length === 0
        ? h.p.class('note').children('Aucun pour l’instant : demande à Claude de les ajouter.')
        : h.div
            .class('table-wrap')
            .children(
              h.table
                .class('hud-table')
                .children(
                  h.thead(
                    h.tr(
                      h.th.class('num').children('km'),
                      h.th('Point'),
                      h.th.class('num').children('Passage'),
                      h.th.class('num').children('Barrière'),
                      h.th.class('num').children('Marge')
                    )
                  ),
                  h.tbody(
                    Arr.map(prediction.passings, (passing) =>
                      h.tr
                        .key(`${passing.kind}-${passing.km}`)
                        .children(
                          h.td.class('num').children(fmt(passing.km, 1)),
                          h.td(
                            passing.kind === 'aid'
                              ? `${passing.name}${passing.offers === null ? '' : ` (${passing.offers})`}`
                              : `Barrière${passing.name === null ? '' : ` · ${passing.name}`}`
                          ),
                          h.td
                            .class('num')
                            .children(
                              passing.kind === 'aid'
                                ? (passing.clock ?? duration(passing.at_s))
                                : (passing.timing?.clock ?? duration(passing.at_s))
                            ),
                          h.td
                            .class('num')
                            .children(passing.kind === 'cutoff' ? passing.cutoff : ''),
                          h.td
                            .class('num')
                            .children(
                              passing.kind === 'cutoff' && passing.timing !== null
                                ? h.span
                                    .class(
                                      'status',
                                      passing.timing.margin_s < 1800 ? 'bad' : 'good'
                                    )
                                    .children(
                                      `${passing.timing.margin_s < 0 ? '−' : ''}${duration(Math.abs(passing.timing.margin_s))}`
                                    )
                                : ''
                            )
                        )
                    )
                  )
                )
            )
    )

const Fuelling = <M>(h: Html.H<M>, view: Race['view'], prediction: Prediction) =>
  h.section
    .class('hud-panel')
    .children(
      h.h2.class('hud-title').children('Ravitaillement'),
      h.p
        .class('sub')
        .children(
          `${fmt(view.fuel.carbs_g_per_h)} g de glucides par heure, gels de ${fmt(view.fuel.gel_carbs_g)} g : ${
            view.gel_every_s === null
              ? 'pas de gel'
              : `un toutes les ${fmt(view.gel_every_s / 60)} min`
          } · ${fmt(view.fuel.water_ml_per_h)} ml d’eau par heure${
            view.planned ? '' : ' (par défaut, tant que le plan ne dit rien)'
          }.`
        ),
      h.ol
        .class('hud-gels')
        .children(
          Arr.map(prediction.gels, (gel) =>
            h.li.key(String(gel.at_s)).children(`${duration(gel.at_s)} · km ${fmt(gel.km, 1)}`)
          )
        )
    )

const RacePageNoDeps = Html.component({
  name: 'RacePage',
  props: Schema.Struct({ route: AppRoute.subset(['Race']) }),
  // The cursor: a point of the course, shared by the map and the profile
  model: Schema.Struct({ hover: Schema.NullOr(Schema.Finite) }),
  message: RacePageMessage,
  queries: {
    race: {
      query: GetRace,
      // An address that cannot be a race asks nothing (the server would refuse the slug)
      args: ({ props }) => {
        const { slug } = props.route.params
        return isSlug(slug) ? { slug } : undefined
      },
    },
  },
}).make({
  init: () => ({ hover: null }),
  update: { HoveredTrack: (_, { index }) => ({ hover: index }) },
  head: ({ queries }) => [
    Head.title(
      (AsyncResult.isSuccess(queries.race) ? queries.race.value?.view.name : null) ?? 'Objectif'
    ),
  ],
  view: (h, { hover }) => {
    const Found = ({ view, track, dem, ortho, bounds }: Race) => {
      const { prediction } = view
      const hovered = hover === null ? undefined : track[hover]
      const hoveredKm = hovered === undefined ? null : hovered[3] / 1000
      const hoveredSegment =
        hoveredKm === null
          ? undefined
          : Option.getOrUndefined(Arr.findFirst(view.segments, (s) => hoveredKm <= s.to_km))
      return h.main.class('hud').children(
        h.p.class('note').children(h.a.attr('href', AppRoute.Races.href()).children('← Objectifs')),
        h.p
          .class('hud-kicker')
          .children(`Objectif · ${longDay(view.date)} ${Str.slice(view.date, 0, 4)}`),
        h.h1.class('as-is').children(view.name),
        h.section
          .class('hud-panel', 'hud-facts')
          .children(
            Fact(h, 'Distance', `${fmt(view.km, 1)} km`),
            Fact(h, 'D+ / D−', `${fmt(view.d_plus)} / ${fmt(view.d_minus)} m`),
            Fact(h, 'km-effort', fmt(view.km_effort, 1)),
            Fact(h, 'Altitude', `${fmt(view.ele_min)}–${fmt(view.ele_max)} m`),
            Fact(h, 'Départ', view.facts.start_time ?? '–'),
            Fact(h, 'Prévision', prediction === null ? '–' : duration(prediction.total_s))
          ),
        h.section.class('hud-panel', 'hud-map').children(
          // The download of the course's area, while the relief is still AWS's
          dem.area === null &&
            AreaDownload(h, {
              props: { target: { race: view.slug } },
              view: (areaDownload) =>
                h.div
                  .class('race-area')
                  .children(
                    areaDownload
                      .start(h.button.class('secondary'))
                      .children('Télécharger le relief et les photos IGN'),
                    AreaStatus(
                      h,
                      areaDownload.progress,
                      'Le relief vient pour l’instant des tuiles d’AWS, à 30 m. IGN donne le relief au mètre et les photos aériennes autour du parcours : téléchargés une fois sur ce serveur.'
                    )
                  ),
            }),
          RaceMap(h, {
            props: {
              track,
              cuts: Arr.map(view.segments.slice(1), (s) => pointAt(track, s.from_km)),
              marks: marksOf(view.facts.aid_stations ?? [], view.facts.cutoffs ?? []),
              dem,
              ortho,
              bounds,
              hover,
            },
            onEmit: { Hovered: ({ index }) => RacePageMessage.HoveredTrack({ index }) },
          }),
          RaceMapHint(h),
          h.p
            .class('hud-readout')
            .attr('aria-live', 'polite')
            .children(
              hovered === undefined || hoveredKm === null
                ? 'Survole le profil ou le tracé'
                : `km ${fmt(hoveredKm, 2)} · ${fmt(hovered[2])} m${
                    hoveredSegment === undefined
                      ? ''
                      : ` · segment ${hoveredSegment.index} (${Str.toLowerCase(KINDS[hoveredSegment.kind])})`
                  }${hovered[4] === null ? '' : ` · passage ${duration(hovered[4])}`}`
            )
        ),
        h.section.class('hud-panel').children(
          h.h2.class('hud-title').children('Profil'),
          LineChart(h, {
            key: 'profile',
            props: {
              points: profileOf(track),
              color: 'var(--accent)',
              format: { kind: 'number', unit: 'm' },
              title: 'Altitude',
              height: 160,
              hover: hover === null ? null : Math.round(hover / PROFILE_EVERY),
            },
            onEmit: {
              Hovered: ({ index }) =>
                RacePageMessage.HoveredTrack({
                  index: index === null ? null : Math.min(track.length - 1, index * PROFILE_EVERY),
                }),
            },
          })
        ),
        h.section
          .class('hud-panel')
          .children(
            h.h2.class('hud-title').children('Plan par segment'),
            prediction === null
              ? h.p
                  .class('note')
                  .children(
                    'Pas de sortie de 3 km ou plus sur l’année : pas de prévision, le plan reste lisible.'
                  )
              : h.p
                  .class('sub')
                  .children(
                    `Prévision d’après « ${prediction.reference.name ?? 'ta sortie'} » du ${longDay(prediction.reference.day)} : ${fmt(prediction.reference.distance_m / 1000, 1)} km en ${duration(prediction.reference.moving_s)} (${fmt(prediction.reference.equivalent_m / 1000, 1)} km à plat équivalents), étendue à la distance de l’objectif (Riegel 1,06) et répartie selon la pente : la courbe de Strava, pas la tienne (tes sorties sont plates, rien ne la vérifie dans les pentes raides).`
                  ),
            Segments(h, view),
            view.notes !== null && h.p.class('note').children(view.notes),
            view.warnings.length > 0 &&
              h.ul
                .class('hud-warnings')
                .children(Arr.map(view.warnings, (warning) => h.li.key(warning).children(warning)))
          ),
        prediction !== null &&
          h.div
            .class('grid', 'cols-2')
            .children(Passings(h, prediction), Fuelling(h, view, prediction))
      )
    }

    if (!isSlug(h.props.route.params.slug)) {
      return NotFound(h)
    }
    return AsyncResult.match(h.queries.race, {
      onInitial: () => h.main.class('hud').children(h.p.class('muted').children('Chargement…')),
      onFailure: () =>
        h.main
          .class('hud')
          .children(h.p.attr('role', 'alert').children('L’objectif ne se charge pas.')),
      onSuccess: ({ value }) => (value === null ? NotFound(h) : Found(value)),
    })
  },
})

export const RacePage = RacePageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetRace.layer, AreaDownloadLayer))
)
