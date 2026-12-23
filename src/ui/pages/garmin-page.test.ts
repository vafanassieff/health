// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Latch, Layer, Schema, String as Str, Array as Arr } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { afterEach, vi } from 'vitest'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { ConnectionsView, LoginAnswer, SyncRunView } from '../../api/views.ts'
import { AppRoute } from '../routes.ts'
import { connectedOf, stravaOf } from '../strava/testing.ts'
import { apiOf } from '../testing.ts'

import { GarminPage } from './garmin-page.ts'

// The connection page: the Garmin login (email, password, then the code), the syncs it starts
// and follows, the session forgotten, and Withings and Strava beside

const loggedOut: ConnectionsView = {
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
  withings: {
    configured: false,
    user_id: null,
    saved_at: null,
    last: null,
    redirect_uri: 'https://health.example/withings/callback',
  },
  strava: stravaOf(),
}

const run = (started_at: string, rest: Partial<SyncRunView> = {}): SyncRunView => ({
  started_at,
  finished_at: Str.replace(started_at, ':00:00', ':02:00'),
  ok: true,
  logged_out: false,
  account: 'Ada Lovelace',
  files_written: 12,
  warnings: [],
  error: null,
  ...rest,
})

const loggedIn: ConnectionsView = {
  ...loggedOut,
  session: {
    logged_in: true,
    account: { display_name: 'ada', full_name: 'Ada Lovelace' },
    expires_at: '2026-11-19T13:03:00.000Z',
    saved_at: '2026-11-18T13:03:00.000Z',
    refreshable: true,
  },
  runs: [run('2026-11-18T14:00:00.000Z')],
}

const withingsOf = (withings: Partial<ConnectionsView['withings']>): ConnectionsView => ({
  ...loggedIn,
  withings: { ...loggedIn.withings, configured: true, ...withings },
})

const refused = new Refused({ status: 500, message: 'The server could not answer.' })

const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

// A server in a given state. A test changes `view` as the real one would between two reads,
// scripts the login's answers, and reads back what the page called.
const serverOf = (
  initial: ConnectionsView,
  options: { readonly held?: Effect.Effect<void> } = {}
) => {
  const server = {
    view: initial,
    reads: 0,
    readFails: false,
    // What a read waits for before it answers
    reading: Effect.void,
    logins: [] as Array<{ readonly email: string; readonly password: string }>,
    codes: [] as Array<{ readonly id: string; readonly code: string }>,
    answers: [] as Array<LoginAnswer | Refused>,
    calls: [] as Array<string>,
    callFails: false,
  }
  const answer = Effect.andThen(
    options.held ?? Effect.void,
    Effect.suspend(() => {
      const next = server.answers.shift()
      if (next === undefined) {
        return Effect.die(new Error('The test scripted no login answer'))
      }
      if (Schema.is(Refused)(next)) {
        return Effect.fail(next)
      }
      if (next.status === 'logged_in') {
        server.view = { ...loggedIn, withings: server.view.withings }
      }
      return Effect.succeed(next)
    })
  )
  const call = (name: string, then: () => void) =>
    Effect.suspend(() => {
      server.calls.push(name)
      if (server.callFails) {
        return Effect.fail(refused)
      }
      then()
      return Effect.void
    })
  const layer = apiOf({
    Connections: () =>
      Effect.suspend(() => {
        server.reads += 1
        return Effect.andThen(
          server.reading,
          Effect.suspend(() =>
            server.readFails ? Effect.fail(refused) : Effect.succeed(server.view)
          )
        )
      }),
    GarminLogin: (credentials) =>
      Effect.andThen(
        Effect.sync(() => server.logins.push(credentials)),
        answer
      ),
    GarminMfa: (code) =>
      Effect.andThen(
        Effect.sync(() => server.codes.push(code)),
        answer
      ),
    GarminLogout: () =>
      call('GarminLogout', () => {
        server.view = { ...loggedOut, withings: server.view.withings }
      }),
    WithingsLogout: () =>
      call('WithingsLogout', () => {
        server.view = {
          ...server.view,
          withings: { ...server.view.withings, user_id: null, saved_at: null },
        }
      }),
    StravaLogout: () =>
      call('StravaLogout', () => {
        server.view = { ...server.view, strava: stravaOf({ configured: true }) }
      }),
    SyncNow: () =>
      call('SyncNow', () => {
        server.view = { ...server.view, syncing: true }
      }),
    Backfill: () =>
      call('Backfill', () => {
        server.view = { ...server.view, syncing: true, backfilling: true }
      }),
  }).pipe(Layer.provideMerge(TestHost.layer()))
  return { server, layer }
}

const pageAt = (withings?: 'connected' | 'denied' | 'failed' | 'off') =>
  HtmlPlay.make(GarminPage, {
    route: AppRoute.Garmin({ search: withings === undefined ? {} : { withings } }),
  })

// What the user typed in a field the page does not listen to: its form reads it when submitted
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

// A field nothing was typed in: a fresh one, not the last step's
const untouched = (
  play: { readonly root: { readonly get: (locator: Locator.Locator) => TestHost.TestNode } },
  field: Locator.Locator
) =>
  Effect.sync(() => {
    const node = play.root.get(field)
    assert(node._tag === 'Element')
    assert.isUndefined(node.props['value'])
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

const button = (name: string | RegExp) => HtmlLocator.role('button', { name })
const line = (text: string) => Locator.text(text, { exact: true })
const cardOf = (title: string) =>
  Locator.and(
    Locator.className('card'),
    Locator.make(`the card "${title}"`, (root) =>
      Arr.filter(Locator.elements(root), (node) => Str.startsWith(Locator.textOf(node), title))
    )
  )
const state = cardOf('État')
const withings = cardOf('Withings')
const syncs = cardOf('Dernières synchros')
const inState = (locator: Locator.Locator) => Locator.inside(state, locator)
const inWithings = (locator: Locator.Locator) => Locator.inside(withings, locator)
const rowOf = (label: string) => HtmlLocator.role('row', { name: new RegExp(`^${label}`, 'u') })

const login = Locator.className('stack')
const email = HtmlLocator.label('Email Garmin')
const password = HtmlLocator.label('Mot de passe Garmin')
const code = HtmlLocator.label('Code MFA')
const loginError = Locator.inside(login, Locator.className('error'))
const submit = button('Se connecter à Garmin')
const syncNow = button(/^Synchro/u)
const backfill = button(/^(Récupérer tout l'historique|Historique en cours…)$/u)
const alert = HtmlLocator.role('alert')

describe('GarminPage', () => {
  describe('the login', () => {
    test.effect('takes the email and the password, then the code Garmin asks', () => {
      const { layer, server } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        assert.strictEqual(play.root.head().title, 'Connexion Garmin')
        yield* play.expect(inState(Locator.className('status'))).toHaveText('Non connecté')
        yield* play.expect(syncNow).toBeAbsent()
        yield* play.expect(email).toHaveAttributes({
          name: 'email',
          type: 'email',
          autocomplete: 'username',
          required: '',
        })
        yield* play.expect(password).toHaveAttributes({
          name: 'password',
          type: 'password',
          autocomplete: 'current-password',
          required: '',
        })

        yield* fill(play, email, 'ada@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'mfa', id: 'pending-1', method: 'email' })
        yield* play.click(submit)
        assert.deepStrictEqual(server.logins, [
          { email: 'ada@example.org', password: 'correct horse' },
        ])
        yield* play
          .expect(Locator.inside(login, Locator.className('note')))
          .toHaveText(
            "Garmin vient d'envoyer un code à 6 chiffres par email. Il reste valable quelques minutes."
          )
        yield* play.expect(code).toHaveAttributes({
          name: 'code',
          inputmode: 'numeric',
          autocomplete: 'one-time-code',
          pattern: '[0-9]{4,8}',
          maxlength: '8',
          required: '',
        })
        yield* play.expect(code).toBeFocused()
        yield* untouched(play, code)

        yield* fill(play, code, '123456')
        server.answers.push({ status: 'logged_in', account: 'Ada Lovelace' })
        yield* play.click(button('Valider'))
        assert.deepStrictEqual(server.codes, [{ id: 'pending-1', code: '123456' }])
        // The page read again: the session's state, and no form any more
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveText('Connecté : Ada Lovelace')
        yield* play.expect(syncNow).toExist()
        yield* play.expect(login).toBeAbsent()
      }).pipe(over(layer))
    })

    test.effect('keeps the password out of the messages, the commands and the models', () => {
      const { layer, server } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* fill(play, email, 'ada@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'error', message: 'Garmin a refusé.' })
        yield* play.click(submit)
        const log = play.root.log()
        const written = `${TestHost.formatTimeline(log)}\n${yield* json(log)}`
        assert.include(written, 'ada@example.org')
        assert.notInclude(written, 'correct horse')
      }).pipe(over(layer))
    })

    test.effect('is done at once when Garmin asks no code', () => {
      const { layer, server } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* fill(play, email, 'ada@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'logged_in', account: 'Ada Lovelace' })
        yield* play.click(submit)
        assert.deepStrictEqual(server.codes, [])
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveText('Connecté : Ada Lovelace')
        yield* play.expect(login).toBeAbsent()
      }).pipe(over(layer))
    })

    test.effect('shows why Garmin refused, and keeps what was typed for another try', () => {
      const { layer, server } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.expect(loginError).toBeAbsent()
        yield* fill(play, email, 'ada@example.org')
        yield* fill(play, password, 'wrong horse')
        server.answers.push({
          status: 'error',
          message: 'Garmin a refusé l’email ou le mot de passe.',
        })
        yield* play.click(submit)
        yield* play.expect(loginError).toHaveText('Garmin a refusé l’email ou le mot de passe.')
        yield* play.expect(email).toHaveValue('ada@example.org')
        yield* play.expect(submit).toBeDisabled(false)
        yield* play.expect(inState(Locator.className('status'))).toHaveText('Non connecté')

        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'mfa', id: 'pending-2', method: 'sms' })
        yield* play.click(submit)
        assert.deepStrictEqual(
          Arr.map(server.logins, (credentials) => credentials.password),
          ['wrong horse', 'correct horse']
        )
        yield* play.expect(loginError).toBeAbsent()
        yield* play
          .expect(Locator.inside(login, Locator.className('note')))
          .toHaveText(
            "Garmin vient d'envoyer un code à 6 chiffres (sms). Il reste valable quelques minutes."
          )
      }).pipe(over(layer))
    })

    test.effect('shows why Garmin refused a code, and starts over when asked', () => {
      const { layer, server } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* fill(play, email, 'ada@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'mfa', id: 'pending-1', method: 'email' })
        yield* play.click(submit)
        yield* fill(play, code, '000000')
        server.answers.push({ status: 'error', message: 'Garmin a refusé le code MFA.' })
        yield* play.click(button('Valider'))
        yield* play.expect(loginError).toHaveText('Garmin a refusé le code MFA.')
        yield* play.expect(code).toExist()

        yield* play.click(button('Recommencer'))
        yield* play.expect(code).toBeAbsent()
        yield* untouched(play, email)
        yield* untouched(play, password)
      }).pipe(over(layer))
    })

    test.effect('says when the server did not answer', () => {
      const { layer, server } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* fill(play, email, 'ada@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push(refused)
        yield* play.click(submit)
        yield* play.expect(loginError).toHaveText('The server could not answer.')
      }).pipe(over(layer))
    })

    test.effect('holds its button while Garmin answers', () =>
      Effect.gen(function* () {
        const gate = yield* Latch.make()
        const { layer, server } = serverOf(loggedOut, { held: gate.await })
        yield* Effect.gen(function* () {
          const play = yield* pageAt()
          yield* fill(play, email, 'ada@example.org')
          yield* fill(play, password, 'correct horse')
          server.answers.push({ status: 'mfa', id: 'pending-1', method: 'email' })
          yield* play.click(submit)
          yield* play.expect(button('Connexion à Garmin… (jusqu’à 30 s)')).toBeDisabled()
          yield* gate.open
          yield* play.expect(code).toExist()
        }).pipe(over(layer))
      })
    )

    test.effect('is offered for another account, and forgets where it was once hidden', () => {
      const { layer, server } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.expect(login).toBeAbsent()
        yield* play.click(button('Changer de compte'))
        yield* fill(play, email, 'grace@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'mfa', id: 'pending-1', method: 'email' })
        yield* play.click(submit)
        yield* play.expect(code).toExist()

        yield* play.click(button('Changer de compte'))
        yield* play.expect(login).toBeAbsent()
        yield* play.click(button('Changer de compte'))
        yield* play.expect(code).toBeAbsent()
        yield* untouched(play, email)
      }).pipe(over(layer))
    })

    test.effect('stays, done, under the session it replaced', () => {
      const { layer, server } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.click(button('Changer de compte'))
        yield* fill(play, email, 'grace@example.org')
        yield* fill(play, password, 'correct horse')
        server.answers.push({ status: 'logged_in', account: 'Grace Hopper' })
        yield* play.click(submit)
        yield* play.expect(login).toBeAbsent()
        yield* play
          .expect(inState(Locator.className('note')))
          .toHaveText('Connecté : Grace Hopper La première synchro démarre.')
      }).pipe(over(layer))
    })
  })

  describe('the session', () => {
    test.effect('shows the account, its token and the last sync', () => {
      const { layer } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveAttribute('class', 'status good')
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveText('Connecté : Ada Lovelace')
        yield* play
          .expect(inState(rowOf('Session enregistrée')))
          .toHaveText('Session enregistrée18 nov., 14:03')
        yield* play
          .expect(inState(rowOf('Jeton')))
          .toHaveText("Jeton d'accès valable jusqu'au19 nov., 14:03 (renouvelé automatiquement)")
        yield* play
          .expect(inState(rowOf('Synchro')))
          .toHaveText('Synchrodernière le 18 nov., 15:02')
        yield* play.expect(inState(rowOf('Historique complet'))).toBeAbsent()
        yield* play.expect(syncNow).toBeDisabled(false)
        yield* play.expect(backfill).toBeDisabled(false)
        yield* play.expect(login).toBeAbsent()
        yield* play
          .expect(Locator.className('sub'))
          .toHaveText("Le compte Garmin Connect dont l'app récupère les données toutes les heures.")
        yield* play
          .expect(Locator.inside(cardOf('Comment ça marche'), Locator.tag('li')))
          .toHaveCount(5)
        yield* play.expect(Locator.text('Toutes les heures, l')).toExist()
      }).pipe(over(layer))
    })

    test.effect(
      'names the account by its login without a full name, and a token not renewed',
      () => {
        const { layer } = serverOf({
          ...loggedIn,
          session: {
            ...loggedIn.session,
            account: { display_name: 'ada', full_name: null },
            refreshable: false,
          },
          runs: [],
        })
        return Effect.gen(function* () {
          const play = yield* pageAt()
          yield* play.expect(inState(Locator.className('status'))).toHaveText('Connecté : ada')
          yield* play
            .expect(inState(rowOf('Jeton')))
            .toHaveText("Jeton d'accès valable jusqu'au19 nov., 14:03 (non renouvelable)")
          yield* play.expect(inState(rowOf('Synchro'))).toHaveText('Synchrodernière le –')
        }).pipe(over(layer))
      }
    )

    test.effect('asks to log in again when Garmin refused it', () => {
      const { layer } = serverOf({
        ...loggedIn,
        runs: [
          run('2026-11-18T15:00:00.000Z', { finished_at: null, ok: null }),
          run('2026-11-18T14:00:00.000Z', { ok: false, logged_out: true }),
        ],
      })
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveAttribute('class', 'status bad')
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveText('Garmin a refusé la session')
        yield* play
          .expect(line('Reconnecte-toi ci-dessous (mot de passe changé, session révoquée…).'))
          .toExist()
        yield* play.expect(login).toExist()
        yield* play.expect(syncNow).toExist()
      }).pipe(over(layer))
    })

    test.effect('is forgotten once the user confirms', () => {
      const { layer, server } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        const no = confirming(false)
        yield* play.click(inState(button('Déconnecter')))
        assert.deepStrictEqual(no.mock.calls, [
          ['Oublier la session Garmin ? Il faudra se reconnecter (avec le code MFA).'],
        ])
        assert.deepStrictEqual(server.calls, [])
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveText('Connecté : Ada Lovelace')

        confirming(true)
        yield* play.click(inState(button('Déconnecter')))
        assert.deepStrictEqual(server.calls, ['GarminLogout'])
        yield* play.expect(inState(Locator.className('status'))).toHaveText('Non connecté')
        yield* play.expect(syncNow).toBeAbsent()
        yield* play.expect(login).toExist()
      }).pipe(over(layer))
    })
  })

  describe('a sync', () => {
    test.effect('starts now, and is followed until it ends', () => {
      const { layer, server } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        assert.strictEqual(server.reads, 1)
        yield* play.click(button('Synchroniser maintenant'))
        assert.deepStrictEqual(server.calls, ['SyncNow'])
        // The run starts in the background: both buttons are held until the page reads again
        yield* play.expect(syncNow).toBeDisabled()
        yield* play.expect(backfill).toBeDisabled()
        assert.strictEqual(server.reads, 1)

        yield* TestClock.adjust('800 millis')
        yield* play.expect(button('Synchro en cours…')).toBeDisabled()
        yield* play.expect(backfill).toBeDisabled(false)
        yield* play.expect(inState(rowOf('Synchro'))).toHaveText('Synchroen cours…')
        assert.strictEqual(server.reads, 2)

        // Followed every three seconds while it runs
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(button('Synchro en cours…')).toBeDisabled()
        assert.strictEqual(server.reads, 3)

        server.view = {
          ...server.view,
          syncing: false,
          runs: [run('2026-11-18T16:00:00.000Z'), ...server.view.runs],
        }
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)
        yield* play
          .expect(inState(rowOf('Synchro')))
          .toHaveText('Synchrodernière le 18 nov., 17:02')
        assert.strictEqual(server.reads, 4)

        // And no longer once it ended
        yield* TestClock.adjust('30 seconds')
        yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)
        assert.strictEqual(server.reads, 4)
      }).pipe(over(layer))
    })

    test.effect('of the whole history is followed while it waits to resume', () => {
      const { layer, server } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.click(button("Récupérer tout l'historique"))
        assert.deepStrictEqual(server.calls, ['Backfill'])
        yield* TestClock.adjust('800 millis')
        yield* play.expect(button('Historique en cours…')).toBeDisabled()
        yield* play.expect(button('Synchro en cours…')).toBeDisabled()
        yield* play
          .expect(inState(rowOf('Historique complet')))
          .toHaveText(
            'Historique completen cours, depuis la plus ancienne activité, une requête par seconde ; si Garmin limite, il reprend tout seul une demi-heure plus tard'
          )

        // Garmin limits: the run ended, the history is still owed
        server.view = { ...server.view, syncing: false }
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)
        yield* play.expect(button('Historique en cours…')).toBeDisabled()
        const reads = server.reads
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(button('Historique en cours…')).toBeDisabled()
        assert.strictEqual(server.reads, reads + 1)

        server.view = { ...server.view, backfilling: false }
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(button("Récupérer tout l'historique")).toBeDisabled(false)
        yield* play.expect(inState(rowOf('Historique complet'))).toBeAbsent()
        const after = server.reads
        yield* TestClock.adjust('30 seconds')
        yield* play.expect(button("Récupérer tout l'historique")).toBeDisabled(false)
        assert.strictEqual(server.reads, after)
      }).pipe(over(layer))
    })

    test.effect('already running is followed from the first render', () => {
      const { layer, server } = serverOf({ ...loggedIn, syncing: true })
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.expect(button('Synchro en cours…')).toBeDisabled()
        server.view = { ...server.view, syncing: false }
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)
      }).pipe(over(layer))
    })

    test.effect('that could not be started is told', () => {
      const { layer, server } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.expect(alert).toBeAbsent()
        server.callFails = true
        yield* play.click(button('Synchroniser maintenant'))
        yield* play.expect(alert).toHaveText('The server could not answer.')
        yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)

        // And forgotten at the next try
        server.callFails = false
        yield* play.click(button('Synchroniser maintenant'))
        yield* play.expect(alert).toBeAbsent()
      }).pipe(over(layer))
    })

    test.effect('is not read again over a read still in flight', () =>
      Effect.gen(function* () {
        const gate = yield* Latch.make()
        const { layer, server } = serverOf({ ...loggedIn, syncing: true })
        yield* Effect.gen(function* () {
          const play = yield* pageAt()
          server.reading = gate.await
          server.view = { ...server.view, syncing: false }
          yield* TestClock.adjust('3 seconds')
          yield* play.expect(button('Synchro en cours…')).toBeDisabled()
          assert.strictEqual(server.reads, 2)
          // The slow read is left to end, not started over at each tick
          yield* TestClock.adjust('9 seconds')
          yield* play.expect(button('Synchro en cours…')).toBeDisabled()
          assert.strictEqual(server.reads, 2)
          yield* gate.open
          yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)
        }).pipe(over(layer))
      })
    )

    test.effect('is still followed, on the page as it was, after a read that failed', () => {
      const { layer, server } = serverOf({ ...loggedIn, syncing: true })
      return Effect.gen(function* () {
        const play = yield* pageAt()
        server.readFails = true
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(alert).toHaveText('La connexion n’a pas pu être relue.')
        yield* play.expect(button('Synchro en cours…')).toBeDisabled()

        server.readFails = false
        server.view = { ...server.view, syncing: false }
        yield* TestClock.adjust('3 seconds')
        yield* play.expect(alert).toBeAbsent()
        yield* play.expect(button('Synchroniser maintenant')).toBeDisabled(false)
      }).pipe(over(layer))
    })
  })

  describe('the last syncs', () => {
    test.effect('are listed with what each came to', () => {
      const { layer } = serverOf({
        ...loggedIn,
        runs: [
          run('2026-11-18T17:00:00.000Z', {
            finished_at: null,
            ok: null,
            files_written: null,
            account: null,
          }),
          run('2026-11-18T16:00:00.000Z', {
            warnings: ['hrv: 500', 'sleep: 429'],
            files_written: 3,
          }),
          run('2026-11-18T15:00:00.000Z', {
            ok: false,
            error: 'Garmin rate limit',
            files_written: 0,
          }),
          run('2026-11-17T14:00:00.000Z', { ok: false, logged_out: true, files_written: null }),
        ],
      })
      const row = (started: string) => Locator.inside(syncs, rowOf(started))
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.expect(Locator.inside(syncs, Locator.tag('tr'))).toHaveCount(5)
        yield* play.expect(row('18 nov., 18:00')).toHaveText('18 nov., 18:00–en cours–')
        yield* play
          .expect(row('18 nov., 17:00'))
          .toHaveText('18 nov., 17:00Ada Lovelaceok32 appel(s) en échec : hrv: 500')
        yield* play
          .expect(row('18 nov., 16:00'))
          .toHaveText('18 nov., 16:00Ada Lovelaceéchec0Garmin rate limit')
        yield* play
          .expect(row('17 nov., 15:00'))
          .toHaveText('17 nov., 15:00Ada Lovelacesession refusée–')
        yield* play
          .expect(Locator.inside(row('18 nov., 18:00'), Locator.className('status')))
          .toHaveAttribute('class', 'status wait')
        yield* play
          .expect(Locator.inside(row('18 nov., 17:00'), Locator.className('status')))
          .toHaveAttribute('class', 'status good')
        yield* play
          .expect(Locator.inside(row('17 nov., 15:00'), Locator.className('status')))
          .toHaveAttribute('class', 'status bad')
      }).pipe(over(layer))
    })

    test.effect('say when there is none yet', () => {
      const { layer } = serverOf(loggedOut)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play
          .expect(Locator.inside(syncs, Locator.className('note')))
          .toHaveText("Aucune pour l'instant.")
        yield* play.expect(Locator.inside(syncs, Locator.tag('table'))).toBeAbsent()
      }).pipe(over(layer))
    })
  })

  describe('Withings', () => {
    test.effect('says how to set it up while the server has no application', () => {
      const { layer } = serverOf(loggedIn)
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play
          .expect(inWithings(Locator.className('note')))
          .toHaveText(
            "Pour récupérer les pesées de ta balance Withings, crée une application sur developer.withings.com avec l'URL de callback https://health.example/withings/callback, puis donne au serveur WITHINGS_CLIENT_ID et WITHINGS_CLIENT_SECRET."
          )
        yield* play
          .expect(HtmlLocator.role('link', { name: 'developer.withings.com' }))
          .toHaveAttributes({
            href: 'https://developer.withings.com/dashboard/',
            target: '_blank',
            rel: 'noreferrer',
          })
        yield* play.expect(inWithings(Locator.tag('form'))).toBeAbsent()
      }).pipe(over(layer))
    })

    test.effect('connects through the server', () => {
      const { layer } = serverOf(withingsOf({}))
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play.expect(inWithings(Locator.className('status'))).toHaveText('Non connecté')
        yield* play
          .expect(inWithings(Locator.tag('form')))
          .toHaveAttributes({ method: 'get', action: '/withings/connect' })
        yield* play
          .expect(inWithings(button('Connecter Withings')))
          .toHaveAttribute('type', 'submit')
        yield* play.expect(inWithings(button('Déconnecter'))).toBeAbsent()
        yield* play.expect(inWithings(rowOf('Session enregistrée'))).toBeAbsent()
        yield* play.expect(inWithings(rowOf('Synchro'))).toHaveText('Synchro–')
        yield* play
          .expect(inWithings(rowOf('URL de callback')))
          .toHaveText('URL de callbackhttps://health.example/withings/callback')
      }).pipe(over(layer))
    })

    test.effect('shows its session and last sync, and forgets it once the user confirms', () => {
      const { layer, server } = serverOf(
        withingsOf({
          user_id: '1234',
          saved_at: '2026-11-18T13:03:00.000Z',
          last: { _tag: 'Synced', at: '2026-11-18T14:00:00.000Z', files_written: 2 },
        })
      )
      return Effect.gen(function* () {
        const play = yield* pageAt()
        yield* play
          .expect(inWithings(Locator.className('status')))
          .toHaveText('Connecté : utilisateur 1234')
        yield* play
          .expect(inWithings(rowOf('Session enregistrée')))
          .toHaveText('Session enregistrée18 nov., 14:03')
        yield* play
          .expect(inWithings(rowOf('Synchro')))
          .toHaveText('Synchrodernière le 18 nov., 15:00 (2 mois)')
        yield* play.expect(inWithings(button('Reconnecter Withings'))).toExist()

        const no = confirming(false)
        yield* play.click(inWithings(button('Déconnecter')))
        assert.deepStrictEqual(no.mock.calls, [['Oublier la session Withings ?']])
        assert.deepStrictEqual(server.calls, [])

        confirming(true)
        yield* play.click(inWithings(button('Déconnecter')))
        assert.deepStrictEqual(server.calls, ['WithingsLogout'])
        yield* play.expect(inWithings(Locator.className('status'))).toHaveText('Non connecté')
        yield* play.expect(inWithings(button('Connecter Withings'))).toExist()
        // Garmin's session is left alone
        yield* play
          .expect(inState(Locator.className('status')))
          .toHaveText('Connecté : Ada Lovelace')
      }).pipe(over(layer))
    })

    test.effect('says when it refused the session, or when its sync failed', () =>
      Effect.gen(function* () {
        const connected = { user_id: '1234', saved_at: '2026-11-18T13:03:00.000Z' }
        const refusing = serverOf(
          withingsOf({
            ...connected,
            last: {
              _tag: 'LoggedOut',
              at: '2026-11-18T14:00:00.000Z',
              error: 'invalid_token\n  at refresh',
            },
          })
        )
        yield* Effect.gen(function* () {
          const play = yield* pageAt()
          yield* play
            .expect(inWithings(Locator.className('status')))
            .toHaveText('Withings a refusé la session : reconnecte-toi')
          // The error's first line only
          yield* play
            .expect(inWithings(rowOf('Synchro')))
            .toHaveText('Synchroéchec le 18 nov., 15:00 : invalid_token')
        }).pipe(Effect.scoped, over(refusing.layer))

        const failing = serverOf(
          withingsOf({
            ...connected,
            last: { _tag: 'Failed', at: '2026-11-18T16:00:00.000Z', error: 'timeout' },
          })
        )
        yield* Effect.gen(function* () {
          const play = yield* pageAt()
          yield* play
            .expect(inWithings(Locator.className('status')))
            .toHaveText('Connecté : utilisateur 1234')
          yield* play
            .expect(inWithings(rowOf('Synchro')))
            .toHaveText('Synchroéchec le 18 nov., 17:00 : timeout')
        }).pipe(Effect.scoped, over(failing.layer))
      })
    )

    test.effect('says what its callback came to', () =>
      Effect.gen(function* () {
        for (const [result, text, tone] of [
          ['connected', 'Withings connecté : la première synchro démarre.', 'good'],
          ['denied', 'Withings : accès refusé ou annulé.', 'bad'],
          [
            'failed',
            'Withings : la connexion a échoué (voir les logs du serveur), réessaie.',
            'bad',
          ],
          ['off', "Withings n'est pas configuré sur le serveur.", 'bad'],
        ] as const) {
          const { layer } = serverOf(loggedOut)
          yield* Effect.gen(function* () {
            const play = yield* pageAt(result)
            yield* play.expect(inWithings(line(text))).toHaveAttribute('class', `status ${tone}`)
          }).pipe(Effect.scoped, over(layer))
        }
        const { layer } = serverOf(loggedOut)
        yield* Effect.gen(function* () {
          const play = yield* pageAt()
          yield* play.expect(inWithings(Locator.className('status'))).toBeAbsent()
        }).pipe(Effect.scoped, over(layer))
      })
    )
  })

  test.effect('places Strava, what its callback came to, and reads it again once forgotten', () => {
    const { layer, server } = serverOf({ ...loggedIn, strava: connectedOf() })
    const inStrava = (locator: Locator.Locator) => Locator.inside(cardOf('Strava'), locator)
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(GarminPage, {
        route: AppRoute.Garmin({ search: { strava: 'connected' } }),
      })
      yield* play
        .expect(inStrava(line('Strava connecté : tes prochaines activités y partent.')))
        .toExist()
      confirming(true)
      yield* play.click(inStrava(button('Déconnecter')))
      assert.deepStrictEqual(server.calls, ['StravaLogout'])
      yield* play.expect(inStrava(line('Non connecté'))).toExist()
      yield* play.expect(inStrava(HtmlLocator.role('link', { name: 'Connecter Strava' }))).toExist()
    }).pipe(over(layer))
  })

  test.effect('waits for the connection', () =>
    Effect.gen(function* () {
      const play = yield* pageAt()
      yield* play.expect(line('Chargement…')).toExist()
      yield* play.expect(Locator.className('card')).toBeAbsent()
      yield* play.expect(HtmlLocator.role('heading', { name: 'Connexion Garmin' })).toExist()
    }).pipe(
      over(apiOf({ Connections: () => Effect.never }).pipe(Layer.provideMerge(TestHost.layer())))
    )
  )

  test.effect('says when the connection does not load', () => {
    const { layer, server } = serverOf(loggedIn)
    server.readFails = true
    return Effect.gen(function* () {
      const play = yield* pageAt()
      yield* play.expect(alert).toHaveText('La connexion ne se charge pas.')
      yield* play.expect(Locator.className('card')).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('hydrates what the server rendered', () => {
    const { layer } = serverOf(
      withingsOf({
        user_id: '1234',
        saved_at: '2026-11-18T13:03:00.000Z',
        last: { _tag: 'Synced', at: '2026-11-18T14:00:00.000Z', files_written: 2 },
      })
    )
    return Effect.gen(function* () {
      const result = yield* ssr(GarminPage, {
        route: AppRoute.Garmin({ search: { withings: 'connected' } }),
      })
      assert.include(result.html, 'Connecté : Ada Lovelace')
      assert.include(result.html, 'Withings connecté : la première synchro démarre.')
      assert.include(result.html, '18 nov., 14:03')
      assert.include(result.adopted, '/GarminPage')
    }).pipe(over(layer))
  })

  test.effect('hydrates the login form the server rendered', () => {
    const { layer } = serverOf(loggedOut)
    return Effect.gen(function* () {
      const result = yield* ssr(GarminPage, { route: AppRoute.Garmin({ search: {} }) })
      assert.include(result.html, 'Se connecter à Garmin')
      assert.include(result.adopted, '/GarminPage/GarminLoginForm[]')
    }).pipe(over(layer))
  })
})
