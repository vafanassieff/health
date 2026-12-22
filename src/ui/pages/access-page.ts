import { DateTime, Layer, Option, Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Head, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { WebRpcs } from '../../api/rpcs.ts'
import { GetAccess } from '../queries/get-access.ts'
import { AccessTag } from '../queries/tags.ts'
import { Api } from '../rpc.ts'

// The applications allowed on the MCP (OAuth), each revocable, and how to connect one

// The date and the time are written apart and joined here: what an ICU puts between them varies,
// and the server's HTML and the browser's render must agree
const PARIS = { locale: 'fr-FR', timeZone: 'Europe/Paris' } as const
const dayOf = DateTime.format({ ...PARIS, day: 'numeric', month: 'short', year: 'numeric' })
const timeOf = DateTime.format({ ...PARIS, hour: '2-digit', minute: '2-digit' })

// One that is no date reads "Invalid Date" for each, as a Date's own writing does
const when = (iso: string) =>
  Option.match(DateTime.make(iso), {
    onNone: () => 'Invalid Date, Invalid Date',
    onSome: (at) => `${dayOf(at)}, ${timeOf(at)}`,
  })

const AccessPageMessage = UiSchema.TaggedEnum({
  ClickedRevoke: { id: Schema.String },
  SucceededRevokeAccess: {},
  FailedRevokeAccess: {},
})

// One run per grant, so that each row's button is held on its own
class RevokeAccess extends UiRpc.CommandService<RevokeAccess>()('access/RevokeAccess', {
  group: WebRpcs,
  client: Api,
  tag: 'RevokeAccess',
  runGroup: ['id'],
  invalidates: () => [AccessTag],
}) {}

const AccessPageNoDeps = Html.component({
  name: 'AccessPage',
  model: Schema.Struct({ failed: Schema.Boolean }),
  message: AccessPageMessage,
  queries: { access: { query: GetAccess, args: () => ({}) } },
}).make({
  init: () => ({ failed: false }),
  update: {
    // The answer waits for the list read again: the row's button stays held until the row is gone
    ClickedRevoke: ($, { id }) =>
      $.evolve({ failed: false }).run(
        RevokeAccess.make({ id }).pipe(
          Command.match({
            onSuccess: () => AccessPageMessage.SucceededRevokeAccess(),
            onFailure: () => AccessPageMessage.FailedRevokeAccess(),
          }),
          Command.afterRefetch('5 seconds')
        )
      ),
    SucceededRevokeAccess: ($) => $.model,
    FailedRevokeAccess: ($) => $.evolve({ failed: true }),
  },
  head: () => [Head.title('Accès MCP')],
  view: (h, model) =>
    h.main.style({ maxWidth: '640px' }).children(
      h.h1('Accès MCP'),
      h.p
        .class('sub')
        .children(
          'Les applications autorisées à lire tes données, Claude en tête. Changer le mot de passe les révoque toutes.'
        ),
      AsyncResult.match(h.queries.access, {
        onInitial: () => [h.p.class('muted').children('Chargement…')],
        onFailure: () => [h.p.attr('role', 'alert').children('Les accès ne se chargent pas.')],
        onSuccess: ({ value: { grants, mcp } }) => [
          h.section
            .class('card')
            .style({ marginTop: '0' })
            .children(
              grants.length === 0
                ? h.p.class('note').children('Aucune application autorisée.')
                : h.div.class('table-wrap').children(
                    h.table(
                      h.thead(
                        h.tr(h.th('Application'), h.th('Autorisée le'), h.th('Dernier accès'), h.th)
                      ),
                      h.tbody(
                        Arr.map(grants, (grant) =>
                          h.tr.key(grant.id).children(
                            h.td(
                              grant.client_name,
                              h.div.class('note').children(grant.redirect_host)
                            ),
                            h.td(when(grant.created_at)),
                            h.td(when(grant.used_at)),
                            h.td.style({ textAlign: 'right' }).children(
                              h.button
                                .class('secondary')
                                .disabled(h.isRunning(RevokeAccess, { id: grant.id }))
                                .on('click', AccessPageMessage.ClickedRevoke({ id: grant.id }))
                                .children('Révoquer')
                            )
                          )
                        )
                      )
                    )
                  ),
              model.failed && h.p.attr('role', 'alert').children('L’accès n’a pas pu être révoqué.')
            ),
          // The command and its steps, folded under their name
          h.details
            .class('card', 'install')
            .children(
              h.summary('Installation : connecter Claude Code'),
              h.ol
                .class('steps')
                .children(
                  h.li(h.code(`claude mcp add --transport http health ${mcp}`)),
                  h.li(
                    'Dans Claude Code, ',
                    h.code('/mcp'),
                    ", puis « Authenticate » sur health : le navigateur s'ouvre ici, tu autorises."
                  )
                )
            ),
        ],
      })
    ),
})

export const AccessPage = AccessPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetAccess.layer, RevokeAccess.layer))
)
