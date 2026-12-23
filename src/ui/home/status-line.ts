import { Layer, Schema } from 'effect'
import { Command, Component, UiRpc, UiSchema, UiStruct } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Json, WebRpcs } from '../../api/rpcs.ts'
import { StatusDay, StatusKindSchema } from '../../morning/status.ts'
import type { StatusKind, StatusPeriod } from '../../morning/status.ts'
import { StatusTag } from '../queries/tags.ts'
import { Api } from '../rpc.ts'

// The status period « Ce matin » reads (ill, injured, away), in the athlete's words, and its end:
// « C'est fini » makes today its last day (today stays covered, tomorrow plans as usual). The
// decision's why says its dates and what it rests.

const STATUS_LABEL: Record<StatusKind, string> = {
  ill: 'Malade',
  injured: 'Blessure',
  travel: 'En voyage',
  holiday: 'En vacances',
}

// One line a period: a period ended and another of its kind are two
export const statusKey = (status: Pick<StatusPeriod, 'from' | 'kind'>) =>
  `${status.from}.${status.kind}`

const StatusLineMessage = UiSchema.TaggedEnum({
  ClickedEnd: { from: StatusDay, kind: StatusKindSchema },
  SucceededEnd: {},
  FailedEnd: { reason: Schema.String },
})

class EndStatus extends UiRpc.CommandService<EndStatus>()('home/EndStatus', {
  group: WebRpcs,
  client: Api,
  tag: 'EndStatus',
  invalidates: () => [StatusTag],
}) {}

// The end holds the line until the morning is read again: no longer than this
const REFETCH_BUDGET = '10 seconds'

const StatusLineNoDeps = Html.component({
  name: 'StatusLine',
  props: Schema.Struct({ status: Json<StatusPeriod>(), today: Schema.String }),
  model: Schema.Struct({ pending: Schema.Boolean, error: Schema.NullOr(Schema.String) }),
  message: StatusLineMessage,
  // Back never brings a write in flight with it
  restore: (model) => UiStruct.evolve(model, { pending: false }),
}).make({
  init: () => ({ pending: false, error: null }),
  update: ($, message) =>
    StatusLineMessage.match(message, {
      // One end at a time: a double tap never sends two
      ClickedEnd: (key) =>
        $.model.pending
          ? $.model
          : $.evolve({ pending: true, error: null }).run(
              EndStatus.make({ from: key.from, kind: key.kind }).pipe(
                Command.match({
                  onSuccess: () => StatusLineMessage.SucceededEnd(),
                  onFailure: (error) => StatusLineMessage.FailedEnd({ reason: error.message }),
                }),
                Command.afterRefetch(REFETCH_BUDGET)
              )
            ),
      SucceededEnd: () => $.evolve({ pending: false }),
      FailedEnd: ({ reason }) => $.evolve({ pending: false, error: reason }),
    }),
  view: (h, model) => {
    const { status, today } = h.props
    return h.div.class('status-period').children(
      h.p(h.strong(STATUS_LABEL[status.kind]), ` · ${status.note}`),
      status.to === today
        ? h.p.class('note').children("Dernier jour aujourd'hui.")
        : h.button
            .attr('type', 'button')
            .class('secondary')
            .disabled(model.pending)
            .on('click', StatusLineMessage.ClickedEnd({ from: status.from, kind: status.kind }))
            .children("C'est fini"),
      model.error !== null && h.p.class('error').attr('role', 'alert').children(model.error)
    )
  },
})

export const StatusLine = StatusLineNoDeps.pipe(Component.provide(Layer.mergeAll(EndStatus.layer)))
