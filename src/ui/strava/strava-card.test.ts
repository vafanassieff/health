// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'
import { afterEach, vi } from 'vitest'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { StravaView } from '../../api/views.ts'
import type { Sent } from '../../strava/upload.ts'
import { apiOf } from '../testing.ts'

import { StravaCard } from './strava-card.ts'
import { connectedOf, stravaOf } from './testing.ts'

// The Strava card on a test host: what it says of the connection and of the sends, and the session
// forgotten. The page's test follows a logout back into what it reads.

const hostOf = (calls: Parameters<typeof apiOf>[0] = {}) =>
  apiOf(calls).pipe(Layer.provideMerge(TestHost.layer()))

const sent = (activity_id: number, over: Partial<Sent> = {}): Sent => ({
  activity_id,
  name: `Activity ${activity_id}`,
  sport: 'running',
  day: '2026-11-17',
  result: 'sent',
  strava_id: 555,
  error: null,
  at: '2026-11-17T18:00:00.000Z',
  ...over,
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
const link = (name: string) => HtmlLocator.role('link', { name })
const rowOf = (label: string) => HtmlLocator.role('row', { name: new RegExp(`^${label}`, 'u') })
// What a row says beside its label
const cell = (label: string, text: string) =>
  Locator.inside(rowOf(label), Locator.text(text, { exact: true }))
const status = Locator.className('status')
const alert = HtmlLocator.role('alert')

describe('StravaCard', () => {
  test.effect('says how to set it up while the server has no application', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StravaCard, { view: stravaOf() })
      yield* play
        .expect(Locator.text("Pas encore branché : l'app n'envoie pas tes activités sur Strava."))
        .toExist()
      yield* play
        .expect(Locator.text('Crée une application sur', { exact: false }))
        .toHaveText(
          'Crée une application sur strava.com/settings/api avec le domaine de callback health.example, puis donne au serveur son Client ID (STRAVA_CLIENT_ID) et son Client Secret (STRAVA_CLIENT_SECRET).'
        )
      yield* play
        .expect(link('strava.com/settings/api'))
        .toHaveAttribute('href', 'https://www.strava.com/settings/api')
      yield* play.expect(link('Connecter Strava')).toBeAbsent()
    }).pipe(over(hostOf()))
  )

  test.effect('connects through the server', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StravaCard, { view: stravaOf({ configured: true }) })
      yield* play.expect(status).toHaveText('Non connecté')
      yield* play
        .expect(link('Connecter Strava'))
        .toHaveAttributes({ href: '/strava/connect', rel: 'external' })
      yield* play.expect(button('Déconnecter')).toBeAbsent()
      yield* play.expect(rowOf('Session enregistrée')).toBeAbsent()
      yield* play.expect(cell('Envoi', '–')).toExist()
      yield* play.expect(cell('Domaine de callback', 'health.example')).toExist()
    }).pipe(over(hostOf()))
  )

  test.effect('shows since when it sends, and what became of the last activities', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StravaCard, {
        view: connectedOf({
          last: {
            _tag: 'Sent',
            at: '2026-11-18T14:00:00.000Z',
            sent: 2,
            duplicates: 1,
            refused: 1,
          },
          recent: [
            sent(104),
            sent(103, { name: null, sport: 'cycling', result: 'duplicate', strava_id: null }),
            sent(102, {
              result: 'refused',
              strava_id: null,
              error: 'Improperly formatted data.',
            }),
          ],
        }),
      })
      yield* play
        .expect(status)
        .toHaveText('Connecté : tes activités depuis le 31 octobre partent sur Strava')
      yield* play.expect(cell('Session enregistrée', '18 nov., 14:03')).toExist()
      yield* play
        .expect(cell('Envoi', 'dernier le 18 nov., 15:00 : 2 activités envoyées'))
        .toExist()
      yield* play.expect(cell('17 novembre', 'Activity 104 · envoyée')).toExist()
      yield* play
        .expect(link('Activity 104'))
        .toHaveAttribute('href', 'https://www.strava.com/activities/555')
      yield* play.expect(cell('17 novembre', 'Vélo · déjà sur Strava')).toExist()
      yield* play
        .expect(
          cell('17 novembre', 'Activity 102 · refusée par Strava : Improperly formatted data.')
        )
        .toExist()
      yield* play.expect(link('Reconnecter Strava')).toExist()
    }).pipe(over(hostOf()))
  )

  test.effect('says when Strava refused the session, or when the sends failed', () =>
    Effect.gen(function* () {
      const told = (last: StravaView['last']) =>
        HtmlPlay.make(StravaCard, { view: connectedOf({ last }) })
      const at = '2026-11-18T14:00:00.000Z'
      const lost = yield* told({ _tag: 'LoggedOut', at, error: 'refused\nat a line' })
      yield* lost.expect(status).toHaveText('Strava a refusé la session : reconnecte-toi')
      yield* lost.expect(status).toHaveAttribute('class', 'status bad')
      yield* lost.expect(cell('Envoi', 'échec le 18 nov., 15:00 : refused')).toExist()

      const failed = yield* told({ _tag: 'Failed', at, error: 'HTTP 503' })
      yield* failed.expect(status).toHaveAttribute('class', 'status good')
      yield* failed.expect(cell('Envoi', 'échec le 18 nov., 15:00 : HTTP 503')).toExist()

      const counts = { duplicates: 0, refused: 0 }
      const quiet = yield* told({ _tag: 'Sent', at, sent: 0, ...counts })
      yield* quiet.expect(cell('Envoi', 'dernier le 18 nov., 15:00 : rien de nouveau')).toExist()
      const one = yield* told({ _tag: 'Sent', at, sent: 1, ...counts })
      yield* one.expect(cell('Envoi', 'dernier le 18 nov., 15:00 : 1 activité envoyée')).toExist()
    }).pipe(over(hostOf()))
  )

  test.effect('says what its callback came to', () =>
    Effect.gen(function* () {
      for (const [result, text, tone] of [
        ['connected', 'Strava connecté : tes prochaines activités y partent.', 'good'],
        ['denied', 'Strava : accès refusé ou annulé.', 'bad'],
        [
          'scope',
          "Strava : laisse cochée l'autorisation d'envoyer des activités, sinon l'app ne peut rien y mettre.",
          'bad',
        ],
        ['failed', 'Strava : la connexion a échoué (voir les logs du serveur), réessaie.', 'bad'],
        ['off', "Strava n'est pas configuré sur le serveur.", 'bad'],
      ] as const) {
        const play = yield* HtmlPlay.make(StravaCard, { view: stravaOf(), result })
        yield* play.expect(status).toHaveText(text)
        yield* play.expect(status).toHaveAttribute('class', `status ${tone}`)
      }
    }).pipe(over(hostOf()))
  )

  test.effect('forgets the session once the user confirms, and says why it could not', () => {
    let calls = 0
    const refused = new Refused({ status: 500, message: 'The server could not answer.' })
    const host = hostOf({
      StravaLogout: () =>
        Effect.suspend(() => {
          calls += 1
          return calls === 1 ? Effect.fail(refused) : Effect.void
        }),
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StravaCard, { view: connectedOf() })
      const no = confirming(false)
      yield* play.click(button('Déconnecter'))
      assert.deepStrictEqual(no.mock.calls, [
        ["Oublier la session Strava ? Plus rien n'y sera envoyé."],
      ])
      assert.strictEqual(calls, 0)

      confirming(true)
      yield* play.click(button('Déconnecter'))
      yield* play.expect(alert).toHaveText('The server could not answer.')
      yield* play.click(button('Déconnecter'))
      yield* play.expect(alert).toBeAbsent()
      assert.strictEqual(calls, 2)
    }).pipe(over(host))
  })

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(StravaCard, { view: connectedOf({ recent: [sent(104)] }) })
      assert.include(result.html, '31 octobre')
      assert.include(result.adopted, '/StravaCard')
    }).pipe(over(hostOf()))
  )
})
