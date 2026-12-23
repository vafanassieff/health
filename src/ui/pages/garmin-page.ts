import {
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  Schedule,
  Schema,
  Stream,
  String as Str,
  Array as Arr,
} from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Head, Subscription, UiRpc, UiSchema } from 'effect/ui'
import { Html, HtmlCommand } from 'effect/ui/html'

import { WebRpcs } from '../../api/rpcs.ts'
import type { Refused } from '../../api/rpcs.ts'
import type { ConnectionsView, LoginAnswer, SyncRunView, WithingsView } from '../../api/views.ts'
import type { ConnectResult } from '../../withings/sync.ts'
import { GetConnections } from '../queries/get-connections.ts'
import { GarminTag } from '../queries/tags.ts'
import { AppRoute } from '../routes.ts'
import { Api } from '../rpc.ts'
import { StravaCard } from '../strava/strava-card.ts'

// The Garmin account: is it connected, log it in (email, password, then the MFA code), sync now,
// the last syncs, and how it works; and the Withings and Strava accounts beside it

// What the Withings callback came to: a fixed word, never Withings' text
const CONNECTED: Record<ConnectResult, { readonly good: boolean; readonly text: string }> = {
  connected: { good: true, text: 'Withings connecté : la première synchro démarre.' },
  denied: { good: false, text: 'Withings : accès refusé ou annulé.' },
  failed: {
    good: false,
    text: 'Withings : la connexion a échoué (voir les logs du serveur), réessaie.',
  },
  off: { good: false, text: "Withings n'est pas configuré sur le serveur." },
}

// The date and the time are written apart and joined here: what an ICU puts between them varies,
// and the server's HTML and the browser's render must agree
const PARIS = { locale: 'fr-FR', timeZone: 'Europe/Paris' } as const
const dayOf = DateTime.format({ ...PARIS, day: 'numeric', month: 'short' })
const timeOf = DateTime.format({ ...PARIS, hour: '2-digit', minute: '2-digit' })

// One that is no date reads "Invalid Date" for each, as a Date's own writing does
const when = (iso: string | null) => {
  if (iso === null) {
    return '–'
  }
  return Option.match(DateTime.make(iso), {
    onNone: () => 'Invalid Date, Invalid Date',
    onSome: (at) => `${dayOf(at)}, ${timeOf(at)}`,
  })
}

// A call's failure as the page tells it: the server's own words when it refused, else a fixed line
const failureOf = (error: Refused | UiRpc.UiRpcError) =>
  error._tag === 'Refused' ? error.message : 'Le serveur ne répond pas.'

// The login form: Garmin's email and password, then the MFA code when the account asks for one.
// A component of its own: hidden, it forgets where it was.

const Secret = Schema.Redacted(Schema.String)

const LoginStep = UiSchema.TaggedEnum({
  Credentials: {},
  Mfa: { id: Schema.String, method: Schema.String },
  Done: { account: Schema.String },
})

const GarminLoginFormMessage = UiSchema.TaggedEnum({
  SubmittedCredentials: { email: Schema.String, password: Secret },
  SubmittedCode: { code: Schema.String },
  ClickedRestart: {},
  SucceededLogin: { account: Schema.String },
  AskedCode: { id: Schema.String, method: Schema.String },
  FailedLogin: { message: Schema.String },
})

// The password goes from the form's submit to the call as a Redacted, and is in no Model: it is
// in no log of the page's messages and commands, nor in the state saved with the history
class GarminLogin extends UiRpc.CommandService<GarminLogin>()('connections/GarminLogin', {
  group: WebRpcs,
  client: Api,
  tag: 'GarminLogin',
  args: { email: Schema.String, password: Secret },
  request: ({ email, password }) => ({ payload: { email, password: Redacted.value(password) } }),
  invalidates: () => [GarminTag],
}) {}

class GarminMfa extends UiRpc.CommandService<GarminMfa>()('connections/GarminMfa', {
  group: WebRpcs,
  client: Api,
  tag: 'GarminMfa',
  invalidates: () => [GarminTag],
}) {}

// A login's step, from either call: in, a code asked, or why not
const stepOf = (answer: LoginAnswer) => {
  if (answer.status === 'logged_in') {
    return GarminLoginFormMessage.SucceededLogin({ account: answer.account })
  }
  return answer.status === 'mfa'
    ? GarminLoginFormMessage.AskedCode({ id: answer.id, method: answer.method })
    : GarminLoginFormMessage.FailedLogin({ message: answer.message })
}

const answered = Command.match({
  onSuccess: stepOf,
  onFailure: (error: Refused | UiRpc.UiRpcError) =>
    GarminLoginFormMessage.FailedLogin({ message: failureOf(error) }),
})

const CodeInput = Html.ref('CodeInput', 'input')

const GarminLoginFormNoDeps = Html.component({
  name: 'GarminLoginForm',
  model: Schema.Struct({ step: LoginStep, error: Schema.NullOr(Schema.String) }),
  message: GarminLoginFormMessage,
  // Back on the page, the form starts over: a code Garmin sent is good for a few minutes only
  restore: false,
}).make({
  init: () => ({ step: LoginStep.Credentials(), error: null }),
  update: {
    SubmittedCredentials: ($, { email, password }) =>
      $.run(GarminLogin.make({ email, password }).pipe(answered)),
    SubmittedCode: ($, { code }) =>
      $.model.step._tag === 'Mfa'
        ? $.run(GarminMfa.make({ id: $.model.step.id, code }).pipe(answered))
        : $.model,
    ClickedRestart: ($) => $.evolve({ step: LoginStep.Credentials() }),
    SucceededLogin: ($, { account }) => $.set({ step: LoginStep.Done({ account }), error: null }),
    // The code's field takes the focus: an `autofocus` only counts when the page loads
    AskedCode: ($, { id, method }) =>
      $.set({ step: LoginStep.Mfa({ id, method }), error: null }).run(
        HtmlCommand.focus(CodeInput, () => Component.noop)
      ),
    FailedLogin: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) =>
    LoginStep.match(model.step, {
      Done: ({ account }) =>
        h.p
          .key('done')
          .class('note')
          .children(
            h.span.class('status', 'good').children(`Connecté : ${account}`),
            ' La première synchro démarre.'
          ),
      Mfa: ({ method }) => {
        const pending = h.isRunning(GarminMfa)
        return h.form
          .key('mfa')
          .class('stack')
          .on('submit', ({ fields }) =>
            GarminLoginFormMessage.SubmittedCode({ code: fields['code'] ?? '' })
          )
          .children(
            h.p
              .class('note')
              .children(
                `Garmin vient d'envoyer un code à 6 chiffres ${
                  method === 'email' ? 'par email' : `(${method})`
                }. Il reste valable quelques minutes.`
              ),
            h.label(
              'Code MFA',
              h.input.ref(CodeInput).attrs({
                name: 'code',
                inputmode: 'numeric',
                autocomplete: 'one-time-code',
                pattern: '[0-9]{4,8}',
                maxlength: '8',
                autofocus: '',
                required: '',
              })
            ),
            model.error !== null && h.div.class('error').children(model.error),
            h.div.class('row').children(
              h.button
                .class('primary')
                .attr('type', 'submit')
                .disabled(pending)
                .children(pending ? 'Vérification…' : 'Valider'),
              h.button
                .class('secondary')
                .attr('type', 'button')
                .on('click', GarminLoginFormMessage.ClickedRestart())
                .children('Recommencer')
            )
          )
      },
      Credentials: () => {
        const pending = h.isRunning(GarminLogin)
        return h.form
          .key('credentials')
          .class('stack')
          .on('submit', ({ fields }) =>
            GarminLoginFormMessage.SubmittedCredentials({
              email: fields['email'] ?? '',
              password: Redacted.make(fields['password'] ?? ''),
            })
          )
          .children(
            h.label(
              'Email Garmin',
              h.input.attrs({
                name: 'email',
                type: 'email',
                autocomplete: 'username',
                required: '',
              })
            ),
            h.label(
              'Mot de passe Garmin',
              h.input.attrs({
                name: 'password',
                type: 'password',
                autocomplete: 'current-password',
                required: '',
              })
            ),
            model.error !== null && h.div.class('error').children(model.error),
            h.button
              .class('primary')
              .attr('type', 'submit')
              .disabled(pending)
              .children(pending ? 'Connexion à Garmin… (jusqu’à 30 s)' : 'Se connecter à Garmin'),
            h.p
              .class('note', 'muted')
              .children("Le mot de passe part directement à Garmin et n'est jamais enregistré.")
          )
      },
    }),
})

const GarminLoginForm = GarminLoginFormNoDeps.pipe(
  Component.provide(Layer.mergeAll(GarminLogin.layer, GarminMfa.layer))
)

// The page's own calls

// A sync starts in the background: the call's answer waits a moment, so that the page, read again
// once it ends, finds the run started and follows it
const STARTS_IN = '800 millis'

class SyncNow extends UiRpc.CommandService<SyncNow>()('connections/SyncNow', {
  group: WebRpcs,
  client: Api,
  tag: 'SyncNow',
  invalidates: () => [GarminTag],
}) {
  static readonly layerStarted = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      return () => api.SyncNow().pipe(UiRpc.wrap, Effect.andThen(Effect.sleep(STARTS_IN)))
    })
  )
}

class Backfill extends UiRpc.CommandService<Backfill>()('connections/Backfill', {
  group: WebRpcs,
  client: Api,
  tag: 'Backfill',
  invalidates: () => [GarminTag],
}) {
  static readonly layerStarted = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      return () => api.Backfill().pipe(UiRpc.wrap, Effect.andThen(Effect.sleep(STARTS_IN)))
    })
  )
}

class GarminLogout extends UiRpc.CommandService<GarminLogout>()('connections/GarminLogout', {
  group: WebRpcs,
  client: Api,
  tag: 'GarminLogout',
  invalidates: () => [GarminTag],
}) {}

class WithingsLogout extends UiRpc.CommandService<WithingsLogout>()('connections/WithingsLogout', {
  group: WebRpcs,
  client: Api,
  tag: 'WithingsLogout',
  invalidates: () => [GarminTag],
}) {}

const Account = Schema.Literals(['garmin', 'withings'])

const QUESTIONS: Record<typeof Account.Type, string> = {
  garmin: 'Oublier la session Garmin ? Il faudra se reconnecter (avec le code MFA).',
  withings: 'Oublier la session Withings ?',
}

// The browser's own yes or no
const Confirm = Command.make('Confirm', { args: { question: Schema.String } }, ({ question }) =>
  // oxlint-disable-next-line eslint/no-alert -- the browser's own dialog is the question asked
  Effect.sync(() => globalThis.confirm(question))
)

// Following a sync: nothing to call, the run only makes stale what a sync brings in. This page
// reads again at once, the other pages when they are next shown.
class FollowSync extends Command.Service<FollowSync>()('connections/FollowSync', {
  invalidates: () => [GarminTag],
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

const FOLLOWS_EVERY = '3 seconds'

const GarminPageMessage = UiSchema.TaggedEnum({
  ClickedSyncNow: {},
  ClickedBackfill: {},
  ClickedChangeAccount: {},
  ClickedLogout: { account: Account },
  CompletedConfirm: { account: Account, confirmed: Schema.Boolean },
  SucceededCall: {},
  FailedCall: { message: Schema.String },
  TickedFollow: {},
})

const called = Command.match({
  onSuccess: () => GarminPageMessage.SucceededCall(),
  onFailure: (error: Refused | UiRpc.UiRpcError) =>
    GarminPageMessage.FailedCall({ message: failureOf(error) }),
})

// The view the page last read, a failed read aside: following a sync, one read that fails must
// not blank the page nor end the following
const lastOf = (result: AsyncResult.AsyncResult<ConnectionsView, unknown>) =>
  Option.getOrUndefined(AsyncResult.value(result))

// How a sync ended, or that it still runs
const RunStatus = <M>(h: Html.H<M>, run: SyncRunView) => {
  if (run.ok === null) {
    return h.span.class('status', 'wait').children('en cours')
  }
  if (run.ok) {
    return h.span.class('status', 'good').children('ok')
  }
  return h.span.class('status', 'bad').children(run.logged_out ? 'session refusée' : 'échec')
}

const RunRow = <M>(h: Html.H<M>, run: SyncRunView) =>
  h.tr
    .key(run.started_at)
    .children(
      h.td(when(run.started_at)),
      h.td(run.account ?? '–'),
      h.td(RunStatus(h, run)),
      h.td.class('num').children(run.files_written === null ? '–' : String(run.files_written)),
      h.td
        .class('note')
        .children(
          run.error ??
            (run.warnings.length > 0
              ? `${run.warnings.length} appel(s) en échec : ${run.warnings[0] ?? ''}`
              : '')
        )
    )

const HowItWorks = <M>(h: Html.H<M>) =>
  h.div
    .class('card')
    .children(
      h.h2('Comment ça marche'),
      h.ol
        .class('steps')
        .children(
          h.li(
            "Tu entres ton email et ton mot de passe Garmin. L'app les envoie au SSO de Garmin (",
            h.code('sso.garmin.com'),
            "), comme le fait l'app mobile Garmin Connect."
          ),
          h.li(
            "Si ton compte a la double authentification, Garmin t'envoie un code (email ou app) : tu le saisis ici. L'étape attend 10 minutes au plus."
          ),
          h.li(
            "Garmin renvoie un ticket, échangé contre un jeton d'accès (valable environ un jour) et un jeton de renouvellement. Seuls ces jetons sont gardés, dans un fichier à part (",
            h.code('GARMIN_SESSION_PATH'),
            ", permissions 0600), jamais dans la base ni dans les logs. Le mot de passe n'est jamais stocké."
          ),
          h.li(
            "Toutes les heures, l'app renouvelle le jeton si besoin, télécharge les nouvelles activités (fichiers FIT), le sommeil, la HRV, la readiness, les pesées et le calendrier, puis les range en base. Le MCP lit cette base."
          ),
          h.li(
            "Si Garmin coupe la session, cette page et l'outil MCP ",
            h.code('sync_status'),
            " l'indiquent : il suffit de se reconnecter ici. En terminal : ",
            h.code('pnpm garmin login'),
            '.'
          )
        )
    )

const WithingsStatus = <M>(h: Html.H<M>, view: WithingsView) => {
  if (view.user_id === null) {
    return h.span.class('status', 'bad').children('Non connecté')
  }
  return view.last?._tag === 'LoggedOut'
    ? h.span.class('status', 'bad').children('Withings a refusé la session : reconnecte-toi')
    : h.span.class('status', 'good').children(`Connecté : utilisateur ${view.user_id}`)
}

// The last Withings sync: when, and what it brought or why it failed (the error's first line)
const withingsSync = (last: WithingsView['last']) => {
  if (last === null) {
    return '–'
  }
  return last._tag === 'Synced'
    ? `dernière le ${when(last.at)} (${last.files_written} mois)`
    : `échec le ${when(last.at)} : ${Str.split(last.error, '\n')[0]}`
}

const WithingsCard = (
  h: Html.H<typeof GarminPageMessage.Type>,
  view: WithingsView,
  result: ConnectResult | undefined
) => {
  const connected = result === undefined ? undefined : CONNECTED[result]
  return h.div.class('card').children(
    h.h2('Withings'),
    connected !== undefined &&
      h.p
        .class('note')
        .children(h.span.class('status', connected.good ? 'good' : 'bad').children(connected.text)),
    view.configured
      ? [
          h.p(WithingsStatus(h, view)),
          h.div
            .class('table-wrap')
            .children(
              h.table(
                h.tbody(
                  view.saved_at !== null &&
                    h.tr(
                      h.td.class('muted').children('Session enregistrée'),
                      h.td(when(view.saved_at))
                    ),
                  h.tr(h.td.class('muted').children('Synchro'), h.td(withingsSync(view.last))),
                  h.tr(
                    h.td.class('muted').children('URL de callback'),
                    h.td(h.code(view.redirect_uri))
                  )
                )
              )
            ),
          h.div
            .class('row')
            .style({ marginTop: '12px' })
            .children(
              // A plain form: the server sends the browser on to Withings
              h.form.attrs({ method: 'get', action: '/withings/connect' }).children(
                h.button
                  .class('primary')
                  .attr('type', 'submit')
                  .children(view.user_id === null ? 'Connecter Withings' : 'Reconnecter Withings')
              ),
              view.user_id !== null &&
                h.button
                  .class('secondary')
                  .on('click', GarminPageMessage.ClickedLogout({ account: 'withings' }))
                  .children('Déconnecter')
            ),
        ]
      : h.p.class('note').children(
          'Pour récupérer les pesées de ta balance Withings, crée une application sur ',
          h.a
            .attrs({
              href: 'https://developer.withings.com/dashboard/',
              target: '_blank',
              rel: 'noreferrer',
            })
            .children('developer.withings.com'),
          " avec l'URL de callback ",
          h.code(view.redirect_uri),
          ', puis donne au serveur ',
          h.code('WITHINGS_CLIENT_ID'),
          ' et ',
          h.code('WITHINGS_CLIENT_SECRET'),
          '.'
        )
  )
}

// Whether Garmin holds the session: as whom, refused, or not at all
const SessionStatus = <M>(h: Html.H<M>, session: ConnectionsView['session'], refused: boolean) => {
  if (!session.logged_in) {
    return h.p(h.span.class('status', 'bad').children('Non connecté'))
  }
  if (refused) {
    return h.p(
      h.span.class('status', 'bad').children('Garmin a refusé la session'),
      h.br,
      h.span
        .class('note')
        .children('Reconnecte-toi ci-dessous (mot de passe changé, session révoquée…).')
    )
  }
  return h.p(
    h.span
      .class('status', 'good')
      .children(
        `Connecté : ${
          session.account?.full_name ?? session.account?.display_name ?? 'compte Garmin'
        }`
      )
  )
}

const RunsCard = <M>(h: Html.H<M>, runs: ConnectionsView['runs']) =>
  h.section
    .class('card')
    .children(
      h.h2('Dernières synchros'),
      runs.length === 0
        ? h.p.class('note', 'muted').children("Aucune pour l'instant.")
        : h.div
            .class('table-wrap')
            .children(
              h.table(
                h.thead(
                  h.tr(
                    h.th('Début'),
                    h.th('Compte'),
                    h.th('Résultat'),
                    h.th.class('num').children('Fichiers'),
                    h.th('Détail')
                  )
                ),
                h.tbody(Arr.map(runs, (run) => RunRow(h, run)))
              )
            )
    )

const GarminPageNoDeps = Html.component({
  name: 'GarminPage',
  props: Schema.Struct({ route: AppRoute.subset(['Garmin']) }),
  model: Schema.Struct({ relogin: Schema.Boolean, failure: Schema.NullOr(Schema.String) }),
  message: GarminPageMessage,
  queries: { connections: { query: GetConnections, args: () => ({}) } },
  // Back on the page, a call's failure is no longer told
  restore: ({ relogin }) => ({ relogin, failure: null }),
}).make({
  init: () => ({ relogin: false, failure: null }),
  update: {
    ClickedSyncNow: ($) => $.evolve({ failure: null }).run(SyncNow.make().pipe(called)),
    ClickedBackfill: ($) => $.evolve({ failure: null }).run(Backfill.make().pipe(called)),
    ClickedChangeAccount: ($) => $.evolve({ relogin: (shown) => !shown }),
    ClickedLogout: ($, { account }) =>
      $.run(
        Confirm.make({ question: QUESTIONS[account] }).pipe(
          Command.map((confirmed) => GarminPageMessage.CompletedConfirm({ account, confirmed }))
        )
      ),
    CompletedConfirm: ($, { account, confirmed }) =>
      confirmed
        ? $.evolve({ failure: null }).run(
            account === 'garmin'
              ? GarminLogout.make().pipe(called)
              : WithingsLogout.make().pipe(called)
          )
        : $.model,
    SucceededCall: ($) => $.model,
    FailedCall: ($, { message }) => $.evolve({ failure: message }),
    // Not over a read still in flight: on a slow link each tick would start it over, for ever
    TickedFollow: ($) =>
      AsyncResult.isWaiting($.queries.connections) ? $.model : $.run(FollowSync.make()),
  },
  // While a sync or the whole history runs, the page follows it
  subscriptions: ({ queries }) => {
    const view = lastOf(queries.connections)
    return [
      view !== undefined &&
        (view.syncing || view.backfilling) &&
        Subscription.make(
          'follow',
          Stream.fromSchedule(Schedule.spaced(FOLLOWS_EVERY)).pipe(
            Stream.map(() => GarminPageMessage.TickedFollow())
          )
        ),
    ]
  },
  head: () => [Head.title('Connexion Garmin')],
  view: (h, model) => {
    const result = h.queries.connections
    const view = lastOf(result)
    const title = h.h1('Connexion Garmin')
    const sub = h.p
      .class('sub')
      .children("Le compte Garmin Connect dont l'app récupère les données toutes les heures.")
    if (view === undefined) {
      return h.main(
        title,
        sub,
        AsyncResult.isFailure(result)
          ? h.p.attr('role', 'alert').children('La connexion ne se charge pas.')
          : h.p.class('muted').children('Chargement…')
      )
    }
    const { backfilling, runs, session, syncing } = view
    const last = Option.getOrUndefined(Arr.findFirst(runs, (run) => run.finished_at !== null))
    const refused = session.logged_in && last?.logged_out === true
    const busy = h.isRunning(SyncNow) || h.isRunning(Backfill)
    return h.main(
      title,
      sub,
      AsyncResult.isFailure(result) &&
        h.p.attr('role', 'alert').children('La connexion n’a pas pu être relue.'),
      model.failure !== null && h.p.attr('role', 'alert').children(model.failure),
      h.div.class('grid', 'cols-2').children(
        h.div.class('card').children(
          h.h2('État'),
          SessionStatus(h, session, refused),
          session.logged_in && [
            h.div
              .class('table-wrap')
              .children(
                h.table(
                  h.tbody(
                    h.tr(
                      h.td.class('muted').children('Session enregistrée'),
                      h.td(when(session.saved_at))
                    ),
                    h.tr(
                      h.td.class('muted').children("Jeton d'accès valable jusqu'au"),
                      h.td(
                        when(session.expires_at),
                        h.span
                          .class('muted')
                          .children(
                            session.refreshable
                              ? ' (renouvelé automatiquement)'
                              : ' (non renouvelable)'
                          )
                      )
                    ),
                    h.tr(
                      h.td.class('muted').children('Synchro'),
                      h.td(syncing ? 'en cours…' : `dernière le ${when(last?.finished_at ?? null)}`)
                    ),
                    backfilling &&
                      h.tr(
                        h.td.class('muted').children('Historique complet'),
                        h.td(
                          'en cours, depuis la plus ancienne activité, une requête par seconde ; si Garmin limite, il reprend tout seul une demi-heure plus tard'
                        )
                      )
                  )
                )
              ),
            h.div
              .class('row')
              .style({ marginTop: '12px' })
              .children(
                h.button
                  .class('primary')
                  .disabled(busy || syncing)
                  .on('click', GarminPageMessage.ClickedSyncNow())
                  .children(syncing ? 'Synchro en cours…' : 'Synchroniser maintenant'),
                h.button
                  .class('secondary')
                  .disabled(busy || backfilling)
                  .on('click', GarminPageMessage.ClickedBackfill())
                  .children(backfilling ? 'Historique en cours…' : "Récupérer tout l'historique"),
                h.button
                  .class('secondary')
                  .on('click', GarminPageMessage.ClickedChangeAccount())
                  .children('Changer de compte'),
                h.button
                  .class('secondary')
                  .on('click', GarminPageMessage.ClickedLogout({ account: 'garmin' }))
                  .children('Déconnecter')
              ),
          ],
          (!session.logged_in || refused || model.relogin) &&
            h.div.style({ marginTop: '14px' }).children(GarminLoginForm(h, {}))
        ),
        HowItWorks(h)
      ),
      h.div
        .class('grid', 'cols-2')
        .children(
          WithingsCard(h, view.withings, h.props.route.search.withings),
          StravaCard(h, { props: { view: view.strava, result: h.props.route.search.strava } })
        ),
      RunsCard(h, runs)
    )
  },
})

export const GarminPage = GarminPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetConnections.layer,
      SyncNow.layerStarted,
      Backfill.layerStarted,
      FollowSync.layer,
      GarminLogout.layer,
      WithingsLogout.layer
    )
  )
)
