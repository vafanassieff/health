import { DateTime, Effect, Layer, Option, Redacted, Schema, String as Str, pipe } from 'effect'
import { Command, Component, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Json, WebRpcs } from '../../api/rpcs.ts'
import { plural } from '../../format.ts'
import type { YazioLoginResult, YazioStatus } from '../../yazio/sync.ts'
import { GarminTag } from '../queries/tags.ts'
import { Api } from '../rpc.ts'

// The Yazio account (the connection page): is it connected, log it in (email, password), its last
// sync, log it out. Every call goes through the API; the queries carrying the Garmin tag then read
// again, and the account's new state comes back in the card's props.

// What logging in came to: a fixed word, never Yazio's text
const LOGIN: Record<YazioLoginResult, { readonly good: boolean; readonly text: string }> = {
  connected: {
    good: true,
    text: 'Yazio connecté : la première synchro prend les 90 derniers jours.',
  },
  refused: { good: false, text: 'Yazio a refusé l’email ou le mot de passe.' },
  failed: {
    good: false,
    text: 'Yazio : la connexion a échoué (voir les logs du serveur), réessaie.',
  },
}

// The date and the time are written apart and joined here: what an ICU puts between them varies,
// and the server's HTML and the browser's render must agree
const PARIS = { locale: 'fr-FR', timeZone: 'Europe/Paris' } as const
const dayOf = DateTime.format({ ...PARIS, day: 'numeric', month: 'short' })
const timeOf = DateTime.format({ ...PARIS, hour: '2-digit', minute: '2-digit' })

// An instant written, a dash without one
const written = (iso: string | null, write: (at: DateTime.DateTime) => string) =>
  pipe(
    Option.fromNullOr(iso),
    Option.flatMap((text) => DateTime.make(text)),
    Option.match({ onNone: () => '–', onSome: write })
  )
const when = (iso: string | null) => written(iso, (at) => `${dayOf(at)}, ${timeOf(at)}`)

const LoginResult = Schema.Literals(['connected', 'refused', 'failed'])
const Secret = Schema.Redacted(Schema.String)

const YazioCardMessage = UiSchema.TaggedEnum({
  SubmittedLogin: { email: Schema.String, password: Secret },
  AnsweredLogin: { result: LoginResult },
  ClickedReconnect: {},
  ClickedLogout: {},
  CompletedConfirm: { confirmed: Schema.Boolean },
  SucceededLogout: {},
  FailedLogout: {},
})

// The password goes from the form's submit to the call as a Redacted, and is in no Model: it is
// in no log of the page's messages and commands, nor in the state saved with the history
class YazioLogin extends UiRpc.CommandService<YazioLogin>()('yazio/YazioLogin', {
  group: WebRpcs,
  client: Api,
  tag: 'YazioLogin',
  args: { email: Schema.String, password: Secret },
  request: ({ email, password }) => ({ payload: { email, password: Redacted.value(password) } }),
  invalidates: () => [GarminTag],
}) {}

class YazioLogout extends UiRpc.CommandService<YazioLogout>()('yazio/YazioLogout', {
  group: WebRpcs,
  client: Api,
  tag: 'YazioLogout',
  invalidates: () => [GarminTag],
}) {}

// The browser's own yes or no
const Confirm = Command.make('Confirm', { args: { question: Schema.String } }, ({ question }) =>
  // oxlint-disable-next-line eslint/no-alert -- the browser's own dialog is the question asked
  Effect.sync(() => globalThis.confirm(question))
)

// A call holds the card until the page's data is read again, so the account's state is the new one
// when its answer shows; no longer than this
const REFETCH_BUDGET = '10 seconds'

const Status = <M>(h: Html.H<M>, { logged_in, refused, connected_at }: YazioStatus) => {
  if (!logged_in) {
    return h.span.class('status', 'bad').children('Non connecté')
  }
  return refused
    ? h.span.class('status', 'bad').children('Yazio a refusé la session : reconnecte-toi')
    : h.span
        .class('status', 'good')
        .children(
          `Connecté : ton journal arrive sur la page Nutrition depuis le ${written(connected_at, dayOf)}`
        )
}

// The last sync: when, and what it brought or why it failed (the error's first line)
const syncOf = (last: YazioStatus['last']) => {
  if (last === null) {
    return '–'
  }
  switch (last._tag) {
    case 'Synced': {
      const days = last.days_written
      return `dernière le ${when(last.at)} (${
        days === 0 ? 'rien de nouveau' : `${plural(days, 'jour')} mis à jour`
      })`
    }
    case 'LoggedOut': {
      return `session refusée le ${when(last.at)}`
    }
    case 'Failed': {
      return `échec le ${when(last.at)} : ${Str.split(last.error, '\n')[0]}`
    }
  }
}

const YazioCardNoDeps = Html.component({
  name: 'YazioCard',
  props: Schema.Struct({ yazio: Json<YazioStatus>() }),
  model: Schema.Struct({
    result: Schema.NullOr(LoginResult),
    // The form, asked for over a session that holds
    relogin: Schema.Boolean,
    logoutFailed: Schema.Boolean,
  }),
  message: YazioCardMessage,
  // Back on the page, what a call came to is no longer told
  restore: false,
}).make({
  init: () => ({ result: null, relogin: false, logoutFailed: false }),
  update: {
    SubmittedLogin: ($, { email, password }) =>
      $.run(
        YazioLogin.make({ email, password }).pipe(
          Command.match({
            onSuccess: (result) => YazioCardMessage.AnsweredLogin({ result }),
            onFailure: () => YazioCardMessage.AnsweredLogin({ result: 'failed' }),
          }),
          Command.afterRefetch(REFETCH_BUDGET)
        )
      ),
    AnsweredLogin: ($, { result }) =>
      $.evolve({ result, relogin: (shown) => shown && result !== 'connected' }),
    ClickedReconnect: ($) => $.evolve({ relogin: (shown) => !shown }),
    ClickedLogout: ($) =>
      $.run(
        Confirm.make({
          question: 'Oublier la session Yazio ? Les repas déjà relus restent.',
        }).pipe(Command.map((confirmed) => YazioCardMessage.CompletedConfirm({ confirmed })))
      ),
    CompletedConfirm: ($, { confirmed }) =>
      confirmed
        ? $.set({ result: null, relogin: false, logoutFailed: false }).run(
            YazioLogout.make().pipe(
              Command.match({
                onSuccess: () => YazioCardMessage.SucceededLogout(),
                onFailure: () => YazioCardMessage.FailedLogout(),
              }),
              Command.afterRefetch(REFETCH_BUDGET)
            )
          )
        : $.model,
    SucceededLogout: ($) => $.model,
    FailedLogout: ($) => $.evolve({ logoutFailed: true }),
  },
  view: (h, model) => {
    const { yazio } = h.props
    const answer = model.result === null ? null : LOGIN[model.result]
    const pending = h.isRunning(YazioLogin)
    return h.div.class('card').children(
      h.h2('Yazio'),
      answer !== null &&
        h.p
          .class('note')
          .children(h.span.class('status', answer.good ? 'good' : 'bad').children(answer.text)),
      h.p(Status(h, yazio)),
      h.p
        .class('note')
        .children(
          'Tes repas, kcal et macros notés dans Yazio, relus toutes les 30 minutes et comparés à ta cible du jour. Yazio n’a pas d’API publique : l’app se connecte comme son app mobile, et peut casser le jour où Yazio change la sienne.'
        ),
      yazio.logged_in &&
        h.div
          .class('table-wrap')
          .children(
            h.table(
              h.tbody(
                h.tr(
                  h.td.class('muted').children('Session enregistrée'),
                  h.td(when(yazio.saved_at))
                ),
                h.tr(h.td.class('muted').children('Synchro'), h.td(syncOf(yazio.last)))
              )
            )
          ),
      (!yazio.logged_in || yazio.refused || model.relogin) &&
        h.form
          .class('stack')
          .style({ marginTop: '12px' })
          .on('submit', ({ fields }) =>
            YazioCardMessage.SubmittedLogin({
              email: fields['email'] ?? '',
              password: Redacted.make(fields['password'] ?? ''),
            })
          )
          .children(
            // Not the browser's saved login: on this page, that one is Garmin's
            h.label(
              'Email Yazio',
              h.input.attrs({ name: 'email', type: 'email', autocomplete: 'off', required: '' })
            ),
            h.label(
              'Mot de passe Yazio',
              h.input.attrs({
                name: 'password',
                type: 'password',
                autocomplete: 'off',
                required: '',
              })
            ),
            h.button
              .class('primary')
              .attr('type', 'submit')
              .disabled(pending)
              .children(pending ? 'Connexion à Yazio…' : 'Se connecter à Yazio'),
            h.p
              .class('note', 'muted')
              .children(
                'Le mot de passe part directement à Yazio et n’est jamais enregistré. Un compte créé avec Google ou Apple n’a pas de mot de passe : définis-en un dans l’app Yazio.'
              )
          ),
      yazio.logged_in &&
        h.div
          .class('row')
          .style({ marginTop: '12px' })
          .children(
            !yazio.refused &&
              h.button
                .class('secondary')
                .on('click', YazioCardMessage.ClickedReconnect())
                .children('Reconnecter'),
            h.button
              .class('secondary')
              .disabled(h.isRunning(YazioLogout))
              .on('click', YazioCardMessage.ClickedLogout())
              .children('Déconnecter')
          ),
      model.logoutFailed &&
        h.p.attr('role', 'alert').children('La session Yazio n’a pas pu être oubliée.')
    )
  },
})

export const YazioCard = YazioCardNoDeps.pipe(
  Component.provide(Layer.mergeAll(YazioLogin.layer, YazioLogout.layer))
)
