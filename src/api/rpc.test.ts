import { describe, expect, layer } from '@effect/vitest'
import { Context, Effect, Layer, Array as Arr, String as Str } from 'effect'
import { FetchHttpClient, HttpRouter } from 'effect/http'
import { RpcClient, RpcSerialization, RpcTest } from 'effect/rpc'

import { testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, json } from '../../test/garmin.ts'
import { over } from '../../test/over.ts'
import { Services } from '../app.ts'
import { SlugSchema } from '../races/slug.ts'
import { Settings } from '../settings.ts'

import * as Rpc from './rpc.ts'
import { WebRpcs } from './rpcs.ts'

// The pages' calls over the app's services on an empty test database, by both of their ways: in
// process, as the server's own render calls them, and over /rpc, as the browser does.
const App = testLayer(
  Layer.merge(Services, Settings.layer),
  // Nothing is asked of the outside but Yazio's tokens, against one password
  fakeGarmin(({ url, body }) => {
    expect(url.href).toBe('https://yzapi.yazio.com/v15/oauth/token')
    return Str.includes('"yazio-password"')(body)
      ? json({ access_token: 'access', refresh_token: 'refresh', expires_in: 172_800 })
      : json({ error: 'invalid_grant' }, { status: 400 })
  }).layer
)

// /rpc as the server answers it, over the app's services
class Server extends Context.Service<Server, (request: Request) => Promise<Response>>()(
  'test/api/rpc/Server'
) {
  static readonly layer = Layer.effect(
    Server,
    Effect.gen(function* () {
      const services = Layer.succeedContext(yield* Effect.context<Layer.Success<typeof App>>())
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(
            Rpc.layer.pipe(Layer.provide(Rpc.Handlers), Layer.provide(services)),
            { disableLogger: true }
          )
        ),
        ({ dispose }) => Effect.promise(dispose)
      )
      return server.handler
    })
  )
}

const HOST = 'health.test'

// The browser's client, its fetch answered by the server's handler
const overHttp = RpcClient.make(WebRpcs).pipe(
  over(
    RpcClient.layerProtocolHttp({ url: `https://${HOST}/rpc` }).pipe(
      Layer.provide(RpcSerialization.layerNdjson),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(
        Layer.effect(
          FetchHttpClient.Fetch,
          Effect.map(Server, (handler): typeof globalThis.fetch => (input, init) => {
            const headers = new Headers(init?.headers)
            headers.set('host', HOST)
            return handler(new Request(input, { ...init, headers }))
          })
        )
      )
    )
  )
)

const inProcess = RpcTest.makeClient(WebRpcs).pipe(over(Rpc.Handlers))

type Client = Effect.Success<typeof overHttp>
type EitherClient = Effect.Effect<
  Client,
  never,
  Effect.Services<typeof overHttp | typeof inProcess>
>
const run = <A, E, R>(client: EitherClient, use: (client: Client) => Effect.Effect<A, E, R>) =>
  Effect.scoped(Effect.flatMap(client, use))

// The real clock: what is logged is logged now, and shown today
layer(Server.layer.pipe(Layer.provideMerge(App)), { excludeTestServices: true })((test) => {
  describe.for([
    ['in process', inProcess],
    ['over /rpc', overHttp],
  ] as const)('the web calls, %s', ([, client]) => {
    test.effect('reads the pages of an empty history', () =>
      Effect.gen(function* () {
        const [dashboard, runs, activities, sleep, races] = yield* run(client, (api) =>
          Effect.all([
            api.Dashboard(),
            api.Runs({ span: 26 }),
            api.Activities({ sport: null }),
            api.Sleep({ days: 30 }),
            api.Races(),
          ])
        )
        expect(dashboard.garmin.session.logged_in).toBe(false)
        expect(dashboard.garmin.runs).toStrictEqual([])
        expect(dashboard.caffeine.intakes).toStrictEqual([])
        expect(runs).toBeTypeOf('object')
        expect(activities).toBeTypeOf('object')
        expect(sleep).toBeTypeOf('object')
        expect(races).toStrictEqual([])
      })
    )

    test.effect('answers null for what does not exist, and no area before a download', () =>
      Effect.gen(function* () {
        const slug = SlugSchema.make('no-such-race-2030')
        const [activity, race, area, built] = yield* run(client, (api) =>
          Effect.all([
            api.Activity({ id: 404 }),
            api.Race({ slug }),
            api.Area({ target: { activity: 404 } }),
            api.BuildArea({ target: { race: slug } }),
          ])
        )
        expect([activity, race, area, built]).toStrictEqual([null, null, null, null])
      })
    )

    test.effect('logs a meal and deletes it, and refuses one it cannot place with its reason', () =>
      Effect.gen(function* () {
        const meal = yield* run(client, (api) => api.LogMeal({ kind: 'dinner', note: 'pâtes' }))
        expect(meal).toMatchObject({ kind: 'dinner', note: 'pâtes' })
        const deleted = yield* run(client, (api) => api.DeleteMeal({ time: meal.time }))
        expect(deleted.time).toBe(meal.time)

        const refused = yield* run(client, (api) =>
          Effect.flip(api.LogMeal({ kind: 'dinner', day: '2020-01-01' }))
        )
        expect(refused).toMatchObject({ _tag: 'Refused', status: 400 })
        expect(refused.message).not.toBe('')
        const gone = yield* run(client, (api) => Effect.flip(api.DeleteMeal({ time: meal.time })))
        expect(gone).toMatchObject({ _tag: 'Refused' })
      })
    )

    test.effect('logs a coffee, shows it today, then deletes it', () =>
      Effect.gen(function* () {
        const intake = yield* run(client, (api) => api.LogCaffeine({ kind: 'espresso' }))
        const page = yield* run(client, (api) => api.Dashboard())
        expect(Arr.map(page.caffeine.intakes, (one) => one.time)).toStrictEqual([intake.time])
        yield* run(client, (api) => api.DeleteCaffeine({ time: intake.time }))
        const after = yield* run(client, (api) => api.Dashboard())
        expect(after.caffeine.intakes).toStrictEqual([])
      })
    )

    test.effect('logs in to Yazio and out, on the page with the nutrition part', () =>
      Effect.gen(function* () {
        const yazio = run(client, (api) => Effect.map(api.Connections(), (page) => page.yazio))
        const login = (password: string) =>
          run(client, (api) => api.YazioLogin({ email: 'ada@example.com', password }))
        expect(yield* yazio).toBeNull()
        yield* run(client, (api) => api.SaveSettings({ theme: 'classic', features: ['nutrition'] }))
        expect(yield* yazio).toMatchObject({ logged_in: false })
        expect(yield* login('not-the-password')).toBe('refused')
        expect(yield* login('yazio-password')).toBe('connected')
        expect(yield* yazio).toMatchObject({ logged_in: true, refused: false, last: null })
        yield* run(client, (api) => api.YazioLogout())
        expect(yield* yazio).toMatchObject({ logged_in: false })
        yield* run(client, (api) => api.SaveSettings({ theme: 'classic', features: [] }))
      })
    )

    test.effect('reads and saves the settings', () =>
      Effect.gen(function* () {
        const saved = yield* run(client, (api) =>
          api.SaveSettings({ theme: 'paper', features: ['races'] })
        )
        expect(saved).toStrictEqual({ theme: 'paper', features: ['races'] })
        expect(yield* run(client, (api) => api.Settings())).toStrictEqual(saved)
        yield* run(client, (api) => api.SaveSettings({ theme: 'classic', features: [] }))
      })
    )
  })

  describe('the site in the answers', () => {
    test.effect(
      "prints the MCP's URL and the Withings callback from the Host the browser named",
      () =>
        Effect.gen(function* () {
          const [access, connections] = yield* run(overHttp, (api) =>
            Effect.all([api.Access(), api.Connections()])
          )
          expect(access).toStrictEqual({ mcp: `https://${HOST}/mcp`, grants: [] })
          expect(connections.withings.redirect_uri).toBe(`https://${HOST}/withings/callback`)
        })
    )

    test.effect('takes the Host the render passes on, and localhost as it is', () =>
      Effect.gen(function* () {
        const passed = yield* run(inProcess, (api) =>
          api.Access().pipe(RpcClient.withHeaders({ host: 'localhost:3000' }))
        )
        expect(passed.mcp).toBe('http://localhost:3000/mcp')
      })
    )
  })
})
