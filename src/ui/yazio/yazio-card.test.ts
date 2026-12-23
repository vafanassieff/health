import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Latch, Layer, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { afterEach, vi } from 'vitest'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { ConnectionsView } from '../../api/views.ts'
import type { YazioLoginResult, YazioStatus } from '../../yazio/sync.ts'
import { GetConnections } from '../queries/get-connections.ts'
import { apiOf } from '../testing.ts'

import { YazioCard } from './yazio-card.ts'

// The Yazio card on a test host: the login (email, password), what the last sync came to, the
// session forgotten

// A page as small as one can be: the card, over the connections as the server gives them
const Host = Html.component({
  name: 'YazioCardHost',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { connections: { query: GetConnections, args: () => ({}) } },
})
  .make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) =>
      h.main(
        AsyncResult.isSuccess(h.queries.connections) &&
          h.queries.connections.value.yazio !== null &&
          YazioCard(h, { props: { yazio: h.queries.connections.value.yazio } })
      ),
  })
  .pipe(Component.provide(GetConnections.layer))

const CONNECTIONS: ConnectionsView = {
  session: {
    logged_in: false,
    account: null,
    expires_at: null,
    saved_at: null,
    refreshable: false,
  },
  syncing: false,
  backfilling: false,
  runs: [],
  withings: { configured: false, user_id: null, saved_at: null, last: null, redirect_uri: '' },
  yazio: null,
}

const LOGGED_OUT: YazioStatus = {
  logged_in: false,
  refused: false,
  connected_at: null,
  saved_at: null,
  last: null,
}
const LOGGED_IN: YazioStatus = {
  ...LOGGED_OUT,
  logged_in: true,
  connected_at: '2026-12-17T09:58:00.000Z',
  saved_at: '2026-12-18T07:30:00.000Z',
}

const failure = new Refused({ status: 500, message: 'The server could not answer.' })

const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

// A server in a given state; a test says what the next login comes to, and reads back the calls
const serverOf = (yazio: YazioStatus) => {
  const server = {
    yazio,
    // What a login waits for, then its answer
    held: Effect.void,
    answer: 'connected' as YazioLoginResult | Refused,
    logins: [] as Array<{ readonly email: string; readonly password: string }>,
    logouts: 0,
    logoutFails: false,
  }
  const layer = apiOf({
    Connections: () => Effect.sync(() => ({ ...CONNECTIONS, yazio: server.yazio })),
    YazioLogin: (credentials) =>
      Effect.andThen(
        server.held,
        Effect.suspend(() => {
          server.logins.push(credentials)
          const { answer } = server
          if (Schema.is(Refused)(answer)) {
            return Effect.fail(answer)
          }
          if (answer === 'connected') {
            server.yazio = LOGGED_IN
          }
          return Effect.succeed(answer)
        })
      ),
    YazioLogout: () =>
      Effect.suspend(() => {
        server.logouts += 1
        if (server.logoutFails) {
          return Effect.fail(failure)
        }
        server.yazio = LOGGED_OUT
        return Effect.void
      }),
  }).pipe(Layer.provideMerge(TestHost.layer()))
  return { server, layer }
}

const card = HtmlPlay.make(Host, {})

// What the user typed in a field the card does not listen to: its form reads it when submitted
const fill = (
  play: { readonly root: { readonly get: (locator: Locator.Locator) => TestHost.TestNode } },
  field: Locator.Locator,
  value: string
) =>
  Effect.sync(() => {
    const node = play.root.get(field)
    assert(node._tag === 'Element')
    node.props['value'] = value
  })

// The browser's yes or no, answered by the test
const confirming = (answer: boolean) => {
  const confirm = vi.fn((_question?: string) => answer)
  vi.stubGlobal('confirm', confirm)
  return confirm
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const button = (name: string) => HtmlLocator.role('button', { name })
const rowOf = (label: string) => HtmlLocator.role('row', { name: new RegExp(`^${label}`, 'u') })
const status = Locator.className('status')
const answered = Locator.inside(Locator.className('note'), status)
const form = Locator.className('stack')
const email = HtmlLocator.label('Email Yazio')
const password = HtmlLocator.label('Mot de passe Yazio')
const submit = button('Se connecter à Yazio')

describe('YazioCard', () => {
  test.effect('logs in, and shows the account the page reads again', () => {
    const { layer, server } = serverOf(LOGGED_OUT)
    return Effect.gen(function* () {
      const play = yield* card
      yield* play.expect(status).toHaveText('Non connecté')
      yield* play.expect(status).toHaveAttribute('class', 'status bad')
      yield* play.expect(Locator.tag('table')).toBeAbsent()
      yield* play.expect(button('Déconnecter')).toBeAbsent()
      // Not the browser's saved login, which is Garmin's on this page
      yield* play
        .expect(email)
        .toHaveAttributes({ name: 'email', type: 'email', autocomplete: 'off', required: '' })
      yield* play
        .expect(password)
        .toHaveAttributes({ name: 'password', type: 'password', autocomplete: 'off', required: '' })

      yield* fill(play, email, 'ada@example.org')
      yield* fill(play, password, 'correct horse')
      yield* play.click(submit)
      assert.deepStrictEqual(server.logins, [
        { email: 'ada@example.org', password: 'correct horse' },
      ])
      yield* play
        .expect(answered)
        .toHaveText('Yazio connecté : la première synchro prend les 90 derniers jours.')
      yield* play
        .expect(Locator.text('Connecté : ton journal', { exact: false }))
        .toHaveText('Connecté : ton journal arrive sur la page Nutrition depuis le 17 déc.')
      yield* play
        .expect(rowOf('Session enregistrée'))
        .toHaveText('Session enregistrée18 déc., 08:30')
      yield* play.expect(rowOf('Synchro')).toHaveText('Synchro–')
      yield* play.expect(form).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('keeps the password out of the messages, the commands and the models', () => {
    const { layer, server } = serverOf(LOGGED_OUT)
    server.answer = 'refused'
    return Effect.gen(function* () {
      const play = yield* card
      yield* fill(play, email, 'ada@example.org')
      yield* fill(play, password, 'correct horse')
      yield* play.click(submit)
      assert.lengthOf(server.logins, 1)
      const log = play.root.log()
      const written = `${TestHost.formatTimeline(log)}\n${yield* json(log)}`
      assert.include(written, 'ada@example.org')
      assert.notInclude(written, 'correct horse')
    }).pipe(over(layer))
  })

  test.effect('tells a refusal from a failure, and keeps what was typed for another try', () => {
    const { layer, server } = serverOf(LOGGED_OUT)
    return Effect.gen(function* () {
      const play = yield* card
      yield* fill(play, email, 'ada@example.org')
      yield* fill(play, password, 'wrong horse')
      for (const [answer, text] of [
        ['refused', 'Yazio a refusé l’email ou le mot de passe.'],
        ['failed', 'Yazio : la connexion a échoué (voir les logs du serveur), réessaie.'],
        [failure, 'Yazio : la connexion a échoué (voir les logs du serveur), réessaie.'],
      ] as const) {
        server.answer = answer
        yield* play.click(submit)
        yield* play.expect(answered).toHaveText(text)
        yield* play.expect(answered).toHaveAttribute('class', 'status bad')
        yield* play.expect(email).toHaveValue('ada@example.org')
        yield* play.expect(submit).toBeDisabled(false)
      }
      server.answer = 'connected'
      yield* play.click(submit)
      yield* play.expect(answered).toHaveAttribute('class', 'status good')
    }).pipe(over(layer))
  })

  test.effect('holds its button while Yazio answers', () => {
    const { layer, server } = serverOf(LOGGED_OUT)
    return Effect.gen(function* () {
      const gate = yield* Latch.make()
      server.held = gate.await
      const play = yield* card
      yield* fill(play, email, 'ada@example.org')
      yield* fill(play, password, 'correct horse')
      yield* play.click(submit)
      yield* play.expect(button('Connexion à Yazio…')).toBeDisabled()
      yield* gate.open
      yield* play.expect(form).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('tells what the last sync came to', () =>
    Effect.gen(function* () {
      const at = '2026-12-18T08:00:00.000Z'
      for (const [last, text] of [
        [{ _tag: 'Synced', at, days_written: 0 }, 'dernière le 18 déc., 09:00 (rien de nouveau)'],
        [{ _tag: 'Synced', at, days_written: 1 }, 'dernière le 18 déc., 09:00 (1 jour mis à jour)'],
        [
          { _tag: 'Synced', at, days_written: 90 },
          'dernière le 18 déc., 09:00 (90 jours mis à jour)',
        ],
        [{ _tag: 'LoggedOut', at, error: 'no' }, 'session refusée le 18 déc., 09:00'],
        // The error's first line only
        [
          { _tag: 'Failed', at, error: 'daily totals: HTTP 503\n  at get' },
          'échec le 18 déc., 09:00 : daily totals: HTTP 503',
        ],
      ] as const) {
        yield* Effect.gen(function* () {
          const play = yield* card
          yield* play.expect(rowOf('Synchro')).toHaveText(`Synchro${text}`)
        }).pipe(Effect.scoped, over(serverOf({ ...LOGGED_IN, last }).layer))
      }
    })
  )

  test.effect('asks to log in again when Yazio refused the session', () => {
    const { layer } = serverOf({ ...LOGGED_IN, refused: true })
    return Effect.gen(function* () {
      const play = yield* card
      yield* play.expect(status).toHaveText('Yazio a refusé la session : reconnecte-toi')
      yield* play.expect(status).toHaveAttribute('class', 'status bad')
      yield* play.expect(form).toExist()
      yield* play.expect(button('Reconnecter')).toBeAbsent()
      yield* play.expect(button('Déconnecter')).toExist()
      yield* fill(play, email, 'ada@example.org')
      yield* fill(play, password, 'correct horse')
      yield* play.click(submit)
      yield* play.expect(form).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('offers the form over a session that holds, until the login', () => {
    const { layer } = serverOf(LOGGED_IN)
    return Effect.gen(function* () {
      const play = yield* card
      yield* play.expect(form).toBeAbsent()
      yield* play.click(button('Reconnecter'))
      yield* play.expect(form).toExist()
      yield* play.click(button('Reconnecter'))
      yield* play.expect(form).toBeAbsent()
      yield* play.click(button('Reconnecter'))
      yield* fill(play, email, 'grace@example.org')
      yield* fill(play, password, 'correct horse')
      yield* play.click(submit)
      yield* play.expect(form).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('forgets the session once the user confirms, and says when it could not', () => {
    const { layer, server } = serverOf(LOGGED_IN)
    return Effect.gen(function* () {
      const play = yield* card
      const no = confirming(false)
      yield* play.click(button('Déconnecter'))
      assert.deepStrictEqual(no.mock.calls, [
        ['Oublier la session Yazio ? Les repas déjà relus restent.'],
      ])
      assert.strictEqual(server.logouts, 0)

      confirming(true)
      server.logoutFails = true
      yield* play.click(button('Déconnecter'))
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('La session Yazio n’a pas pu être oubliée.')
      yield* play.expect(button('Déconnecter')).toBeDisabled(false)

      server.logoutFails = false
      yield* play.click(button('Déconnecter'))
      assert.strictEqual(server.logouts, 2)
      yield* play.expect(HtmlLocator.role('alert')).toBeAbsent()
      yield* play.expect(status).toHaveText('Non connecté')
      yield* play.expect(form).toExist()
    }).pipe(over(layer))
  })
})
