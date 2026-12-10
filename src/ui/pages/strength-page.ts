import { Effect, Layer, Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Head, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { WebRpcs } from '../../api/rpcs.ts'
import { InstantSchema } from '../../caffeine/intake.ts'
import { dayLabel } from '../../format.ts'
import type { Variant } from '../../strength/program.ts'
import type { StrengthView } from '../../strength/strength.ts'
import { catalogState, GetCatalog } from '../catalog.ts'
import type { CatalogState } from '../catalog.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { GetStrength } from '../queries/get-strength.ts'
import { StrengthTag } from '../queries/tags.ts'
import { AppRoute } from '../routes.ts'
import { Api } from '../rpc.ts'
import { Device } from '../strength/device.ts'
import { BodySection } from '../strength/page/body-section.ts'
import { HistorySection } from '../strength/page/history-section.ts'
import type { LogbookState } from '../strength/page/history-section.ts'
import { HomeSection } from '../strength/page/home-section.ts'
import { PainSection } from '../strength/page/pain-section.ts'
import { Evidence, ProgramSection } from '../strength/page/program-section.ts'
import { NextCard, WeekCard } from '../strength/page/week-cards.ts'

// Strength training for a runner: the next session, to follow here set after set (the session
// player, /renfo/seance) or on the watch; the week placed around the runs, the pain rule against
// the journal's pains, the muscles the week works on the body map, the home sessions with a chair,
// the sessions done (the logbook and the watch) and each exercise's progression, the programme of
// the phase with each exercise's next load. The programme is data/strength/program.json (the
// MCP's set_strength_program); schedule_strength pushes the week to the watch.

const VARIANTS: ReadonlyArray<Variant> = ['gym', 'maison']
const VARIANT_LABEL: Record<Variant, string> = { gym: 'Salle', maison: 'Maison' }

const StrengthPageMessage = UiSchema.TaggedEnum({
  ClickedDelete: { time: InstantSchema },
  CompletedConfirmDelete: { time: InstantSchema, confirmed: Schema.Boolean },
  SucceededDeleteSession: {},
  FailedDeleteSession: {},
})

// The browser's own question, before a session leaves the logbook
const ConfirmDelete = Command.make('ConfirmDelete', { args: { time: InstantSchema } }, ({ time }) =>
  Effect.flatMap(Device, (device) => device.confirm('Supprimer cette séance du carnet ?')).pipe(
    Effect.map((confirmed) => StrengthPageMessage.CompletedConfirmDelete({ time, confirmed }))
  )
)

// A session of the logbook removed: the page reads again without it
export class DeleteSession extends UiRpc.CommandService<DeleteSession>()('strength/DeleteSession', {
  group: WebRpcs,
  client: Api,
  tag: 'StrengthDelete',
  invalidates: () => [StrengthTag],
}) {}

// A logbook session's time as the server wrote it: the delete's key
const isInstant = Schema.is(InstantSchema)

const Loaded = <M>(
  h: Html.H<M>,
  options: {
    readonly view: StrengthView
    readonly catalog: CatalogState
    readonly bodyMap: boolean
    readonly logbook: LogbookState<M>
  }
) => {
  const { view } = options
  const target = view.program.sessions_per_week
  return [
    h.div.class('grid cols-3').children(
      NextCard(h, { next: view.next, empty: view.history.total === 0, places: view.places }),
      WeekCard(h, {
        title: 'Cette semaine',
        proposal: view.weeks[0],
        done: view.history.weeks.at(-1)?.sessions ?? 0,
        target,
        places: view.places,
      }),
      WeekCard(h, {
        title: 'Semaine prochaine',
        proposal: view.weeks[1],
        done: 0,
        target,
        places: view.places,
      })
    ),
    PainSection(h, { view, bodyMap: options.bodyMap }),
    HomeSection(h, view.home),
    BodySection(h, { view, catalog: options.catalog }),
    HistorySection(h, { view, logbook: options.logbook }),
    ProgramSection(h, view),
    Evidence(h),
  ]
}

export const StrengthPageNoDeps = Html.component({
  name: 'StrengthPage',
  props: Schema.Struct({ route: AppRoute.subset(['Strength']) }),
  model: Schema.Struct({
    // The logbook session whose removal is under way, by its time
    busy: Schema.NullOr(Schema.String),
    failed: Schema.Boolean,
  }),
  message: StrengthPageMessage,
  queries: {
    strength: {
      query: GetStrength,
      args: ({ props }) => ({ variant: props.route.search.variant }),
    },
    // The link to the body map exists while that part of the app is on
    settings: { query: GetSettings, args: () => ({}) },
    catalog: { query: GetCatalog, args: () => ({}) },
  },
}).make({
  init: () => ({ busy: null, failed: false }),
  update: {
    ClickedDelete: ($, { time }) => $.run(ConfirmDelete.make({ time })),
    CompletedConfirmDelete: ($, { time, confirmed }) =>
      confirmed
        ? $.evolve({ busy: time, failed: false }).run(
            DeleteSession.make({ time }).pipe(
              Command.match({
                onSuccess: () => StrengthPageMessage.SucceededDeleteSession(),
                onFailure: () => StrengthPageMessage.FailedDeleteSession(),
              })
            )
          )
        : $.model,
    SucceededDeleteSession: ($) => $.evolve({ busy: null }),
    FailedDeleteSession: ($) => $.evolve({ busy: null, failed: true }),
  },
  head: () => [Head.title('Renfo')],
  view: (h, model) => {
    const { variant } = h.props.route.search
    const { strength, settings } = h.queries
    const phase = AsyncResult.isSuccess(strength) ? strength.value.phase : undefined
    return h.main.class('renfo-page').children(
      h.div.class('heading').children(
        h.div(
          h.h1('Renfo'),
          phase !== undefined &&
            h.p
              .class('sub')
              .children(
                phase === null
                  ? 'Hors phase : semaine de récupération, pas de renfo prévu'
                  : `${phase.label} · du ${dayLabel(phase.from)} au ${dayLabel(phase.to)} · ${phase.note}`
              )
        ),
        h.nav
          .class('periods')
          .attr('aria-label', 'Lieu')
          .children(
            Arr.map(VARIANTS, (each) =>
              h.a
                .key(each)
                .attr('href', AppRoute.Strength.href({ search: { variant: each } }))
                .attr('aria-current', each === variant ? 'page' : undefined)
                .class(each === variant && 'on')
                .children(VARIANT_LABEL[each])
            )
          )
      ),
      AsyncResult.match(strength, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Le renfo ne se charge pas.'),
        onSuccess: ({ value }) =>
          Loaded(h, {
            view: value,
            catalog: catalogState(h.queries.catalog),
            bodyMap: AsyncResult.isSuccess(settings) && settings.value.features.includes('body'),
            logbook: {
              busy: model.busy,
              failed: model.failed,
              onDelete: (time) =>
                isInstant(time) ? StrengthPageMessage.ClickedDelete({ time }) : undefined,
            },
          }),
      })
    )
  },
})

export const StrengthPage = StrengthPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(GetStrength.layer, GetSettings.layer, GetCatalog.layer, DeleteSession.layer)
  )
)
