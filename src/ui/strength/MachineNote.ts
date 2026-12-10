import { Schema } from 'effect'
import { Command, Component, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Json, WebRpcs } from '../../api/rpcs.ts'
import type { RunExercise } from '../../strength/strength.ts'
import { StrengthTag } from '../queries/tags.ts'
import { Api } from '../rpc.ts'

import { Stepper } from './Stepper.ts'

// A machine's settings, written where the user stands at it: what is set on it (its seat, its
// pin) and the steps its load moves by

export const MachineNoteMessage = UiSchema.TaggedEnum({
  UpdatedNote: { note: Schema.String },
  UpdatedStep: { step: Schema.NullOr(Schema.Number) },
  ClickedSave: {},
  SucceededSaveMachine: {},
  FailedSaveMachine: {},
})

// The session is read again with them: its loads move by the machine's own steps
export class SaveMachine extends UiRpc.CommandService<SaveMachine>()('strength/SaveMachine', {
  group: WebRpcs,
  client: Api,
  tag: 'StrengthMachine',
  invalidates: () => [StrengthTag],
}) {}

export const MachineNoteNoDeps = Html.component({
  name: 'MachineNote',
  props: Schema.Struct({ exercise: Json<RunExercise>() }),
  model: Schema.Struct({
    note: Schema.String,
    step: Schema.NullOr(Schema.Number),
    state: Schema.Literals(['idle', 'saving', 'saved', 'failed']),
  }),
  message: MachineNoteMessage,
  // Back never brings a save in flight with it
  restore: false,
}).make({
  init: ($) => ({
    note: $.props.exercise.machine?.note ?? '',
    step: $.props.exercise.machine?.step_kg ?? null,
    state: 'idle' as const,
  }),
  update: {
    UpdatedNote: ($, { note }) => $.evolve({ note }),
    UpdatedStep: ($, { step }) => $.evolve({ step }),
    ClickedSave: ($) =>
      $.model.state === 'saving'
        ? $.model
        : $.evolve({ state: 'saving' }).run(
            SaveMachine.make({
              exercise: $.props.exercise.id,
              note: $.model.note === '' ? null : $.model.note,
              step_kg: $.model.step,
            }).pipe(
              Command.match({
                onSuccess: () => MachineNoteMessage.SucceededSaveMachine(),
                onFailure: () => MachineNoteMessage.FailedSaveMachine(),
              })
            )
          ),
    SucceededSaveMachine: ($) => $.evolve({ state: 'saved' }),
    FailedSaveMachine: ($) => $.evolve({ state: 'failed' }),
  },
  view: (h, model) => {
    const { exercise } = h.props
    const kept = exercise.machine?.note ?? null
    return h.details.class('machine').children(
      h.summary(kept === null ? 'Réglages de la machine' : `Réglages : ${kept}`),
      h.label(
        'Ce que tu règles (siège, dossier, goupille…)',
        h.input
          .attr('maxlength', '200')
          .value(model.note)
          .on('input', ({ value }) => MachineNoteMessage.UpdatedNote({ note: value }))
      ),
      exercise.advice.step_kg !== null &&
        Stepper(h, {
          label: 'Pas de charge de cette machine',
          value: model.step ?? exercise.advice.step_kg,
          step: 0.5,
          unit: 'kg',
          onChange: (step) => MachineNoteMessage.UpdatedStep({ step }),
        }),
      h.div.class('row').children(
        h.button
          .attr('type', 'button')
          .class('secondary')
          .disabled(model.state === 'saving')
          .on('click', MachineNoteMessage.ClickedSave())
          .children('Enregistrer les réglages'),
        h.span
          .class('note')
          .attr('role', 'status')
          .children(
            model.state === 'saved'
              ? 'Enregistré.'
              : model.state === 'failed'
                ? 'Pas enregistré, réessaie.'
                : ''
          )
      )
    )
  },
})

export const MachineNote = MachineNoteNoDeps.pipe(Component.provide(SaveMachine.layer))
