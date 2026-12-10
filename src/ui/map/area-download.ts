import { Effect, Layer, Number as Num, Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { WebRpcs } from '../../api/rpcs.ts'
import { fmt } from '../../format.ts'
import type { AreaPhase, AreaProgress } from '../../races/areas.ts'
import { SlugSchema } from '../../races/slug.ts'
import { GetArea } from '../queries/get-area.ts'
import { AreaTag } from '../queries/tags.ts'
import { Api } from '../rpc.ts'

// The download of a map area from IGN by the server (races/areas.ts): a race's course or a past
// run's track. A component without markup: the page draws the button and the status where it
// wants them. Its progress is asked again every 2 s while it runs (the query's own interval);
// once done, the page's data is read again, so its map stands on the area's own tiles.
//
// Props:
//   target  { race: slug } or { activity: id }
// Parts:
//   start     for the page's <button>: its click starts the download, disabled while one runs
//   progress  for AreaStatus: the download under way or failed, else null
//
// The page that places it provides AreaDownloadLayer.
//
//   AreaDownload(h, {
//     props: { target: { race: slug } },
//     view: (areaDownload) =>
//       h.div.class('race-area').children(
//         areaDownload.start(h.button.class('secondary')).children('Télécharger…'),
//         AreaStatus(h, areaDownload.progress, 'Pas encore téléchargé.')
//       ),
//   })

export const AreaTarget = Schema.Union([
  Schema.Struct({ race: SlugSchema }),
  Schema.Struct({ activity: Schema.Finite }),
])

// areas.ts's own, not imported: that module is the server's
const building = (phase: AreaPhase) =>
  phase === 'queued' || phase === 'relief' || phase === 'photos'

// The server did not take the request: a failure of this page's own
const UNREACHABLE: AreaProgress = {
  area: '',
  phase: 'failed',
  done: 0,
  total: 0,
  error: 'le serveur n’a pas répondu',
}

// An earlier download's failure is not this visit's: shown only for one watched here
const failureOf = (
  model: { readonly watching: boolean; readonly unreachable: boolean },
  found: AreaProgress | null
) => {
  if (model.unreachable) {
    return UNREACHABLE
  }
  return model.watching && found?.phase === 'failed' ? found : null
}

const AreaDownloadMessage = UiSchema.TaggedEnum({
  ClickedDownload: {},
  FailedBuildArea: {},
  // The server's word on the download, at each answer
  ChangedArea: {
    phase: Schema.NullOr(Schema.Literals(['queued', 'relief', 'photos', 'done', 'failed'])),
  },
})

// The download started on the server, in the background: what is read about areas is read again
class BuildArea extends UiRpc.CommandService<BuildArea>()('races/BuildArea', {
  group: WebRpcs,
  client: Api,
  tag: 'BuildArea',
  invalidates: () => [AreaTag],
}) {}

// A download ended: the page's data (it carries the tag) read again, for the area's own tiles
class ShowArea extends Command.Service<ShowArea>()('races/ShowArea', {
  invalidates: () => [AreaTag],
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

export const AreaDownload = Html.component({
  name: 'AreaDownload',
  props: Schema.Struct({ target: AreaTarget }),
  model: Schema.Struct({
    // A download asked here, or seen running: its end is this page's to show
    watching: Schema.Boolean,
    unreachable: Schema.Boolean,
  }),
  message: AreaDownloadMessage,
  queries: {
    area: {
      query: GetArea,
      args: ({ props }) => ({ target: props.target }),
      onChange: (result) =>
        AreaDownloadMessage.ChangedArea({
          phase: Option.getOrNull(AsyncResult.value(result))?.phase ?? null,
        }),
    },
  },
}).make({
  init: () => ({ watching: false, unreachable: false }),
  update: {
    // The button stays busy until the progress has been read again, so until the download shows
    ClickedDownload: ($) =>
      $.evolve({ watching: true, unreachable: false }).run(
        BuildArea.make({ target: $.props.target }).pipe(
          Command.match({
            onSuccess: () => Component.noop,
            onFailure: () => AreaDownloadMessage.FailedBuildArea(),
          }),
          Command.afterRefetch('5 seconds')
        )
      ),
    FailedBuildArea: ($) => $.evolve({ unreachable: true }),
    // A build already under way (a race's, started when its course was written) is watched as
    // one asked here. Done, once: reading the page again reads the progress again too.
    ChangedArea: ($, { phase }) => {
      if (phase !== null && building(phase)) {
        return $.evolve({ watching: true })
      }
      if (phase !== 'done' || !$.model.watching) {
        return $.model
      }
      return $.evolve({ watching: false }).run(ShowArea.make())
    },
  },
  parts: (p, model) => {
    const found = Option.getOrNull(AsyncResult.value(p.queries.area))
    const running = found !== null && building(found.phase)
    return {
      progress: running ? found : failureOf(model, found),
      start: p.part('button', (button) =>
        button
          .attr('type', 'button')
          .disabled(running || p.isRunning(BuildArea))
          .on('click', AreaDownloadMessage.ClickedDownload())
      ),
    }
  },
})

// What the page that places it provides (a component without a view provides nothing itself)
export const AreaDownloadLayer = Layer.mergeAll(GetArea.layer, BuildArea.layer, ShowArea.layer)

const STAGES: Record<AreaPhase, string> = {
  queued: 'En attente d’un autre téléchargement',
  relief: 'Relief IGN',
  photos: 'Photos IGN',
  done: 'Terminé',
  failed: 'Échec',
}

// The download's line: its stage and tiles on a hairline while it runs, why it failed, else `idle`
export const AreaStatus = <M>(h: Html.H<M>, progress: AreaProgress | null, idle: string) => {
  if (progress?.phase === 'failed') {
    return [
      h.p
        .class('note')
        .attr('role', 'alert')
        .children(
          `Le téléchargement a échoué (${progress.error ?? 'sans raison donnée'}) : réessaie.`
        ),
    ]
  }
  if (progress === null || !building(progress.phase)) {
    return [h.p.class('note', 'muted').children(idle)]
  }
  const share = Option.getOrElse(Num.divide(progress.done, progress.total), () => 0)
  return [
    h.p
      .class('note')
      .attr('aria-live', 'polite')
      .children(
        STAGES[progress.phase],
        progress.total === 0 ? '…' : ` · ${fmt(progress.done)} / ${fmt(progress.total)} tuiles`
      ),
    h.div
      .class('race-area-bar')
      .attr('aria-hidden', 'true')
      .children(h.i.style({ width: `${Math.round(share * 100)}%` })),
  ]
}
