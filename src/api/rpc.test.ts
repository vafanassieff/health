import { Effect, Layer, ManagedRuntime } from 'effect'
import { FetchHttpClient, HttpRouter } from 'effect/http'
import { RpcClient, RpcSerialization, RpcTest } from 'effect/rpc'
import { afterAll, describe, expect, it } from 'vitest'

import { testLayer } from '../../test/fixtures.ts'
import { Services } from '../app.ts'
import { SlugSchema } from '../races/slug.ts'
import { Settings } from '../settings.ts'

import * as Rpc from './rpc.ts'
import { WebRpcs } from './rpcs.ts'

// The pages' calls over the app's services on an empty test database, by both of their ways: in
// process, as the server's own render calls them, and over /rpc, as the browser does.
const runtime = ManagedRuntime.make(testLayer(Layer.merge(Services, Settings.layer)))
const services = Layer.effectContext(runtime.contextEffect)
const server = HttpRouter.toWebHandler(
  Rpc.layer.pipe(Layer.provide(Rpc.Handlers), Layer.provide(services)),
  { disableLogger: true }
)
afterAll(async () => {
  await server.dispose()
  await runtime.dispose()
})

const HOST = 'health.test'

// The browser's client, its fetch answered by the server's handler
const overHttp = RpcClient.make(WebRpcs).pipe(
  Effect.provide(
    RpcClient.layerProtocolHttp({ url: `https://${HOST}/rpc` }).pipe(
      Layer.provide(RpcSerialization.layerNdjson),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(
        Layer.succeed(FetchHttpClient.Fetch, (input, init) => {
          const headers = new Headers(init?.headers)
          headers.set('host', HOST)
          return server.handler(new Request(input, { ...init, headers }))
        })
      )
    )
  )
)

const inProcess = RpcTest.makeClient(WebRpcs).pipe(Effect.provide(Rpc.Handlers))

type Client = Effect.Success<typeof overHttp>
const run = <A, E>(
  client: typeof overHttp | typeof inProcess,
  use: (client: Client) => Effect.Effect<A, E>
) => runtime.runPromise(Effect.scoped(Effect.flatMap(client, use)))

describe.each([
  ['in process', inProcess],
  ['over /rpc', overHttp],
] as const)('the web calls, %s', (_, client) => {
  it('reads the pages of an empty history', async () => {
    const [dashboard, runs, activities, sleep, races] = await run(client, (api) =>
      Effect.all([
        api.Dashboard(),
        api.Runs({ span: 26 }),
        api.Activities({ sport: null }),
        api.Sleep({ days: 30 }),
        api.Races(),
      ])
    )
    expect(dashboard.garmin.session.logged_in).toBe(false)
    expect(dashboard.garmin.runs).toEqual([])
    expect(dashboard.caffeine.intakes).toEqual([])
    expect(runs).toBeTypeOf('object')
    expect(activities).toBeTypeOf('object')
    expect(sleep).toBeTypeOf('object')
    expect(races).toEqual([])
  })

  it('answers null for what does not exist, and no area before a download', async () => {
    const slug = SlugSchema.make('no-such-race-2030')
    const [activity, race, area, built] = await run(client, (api) =>
      Effect.all([
        api.Activity({ id: 404 }),
        api.Race({ slug }),
        api.Area({ target: { activity: 404 } }),
        api.BuildArea({ target: { race: slug } }),
      ])
    )
    expect([activity, race, area, built]).toEqual([null, null, null, null])
  })

  it('logs a meal and deletes it, and refuses one it cannot place with its reason', async () => {
    const meal = await run(client, (api) => api.LogMeal({ kind: 'dinner', note: 'pâtes' }))
    expect(meal).toMatchObject({ kind: 'dinner', note: 'pâtes' })
    const deleted = await run(client, (api) => api.DeleteMeal({ time: meal.time }))
    expect(deleted.time).toBe(meal.time)

    const refused = await run(client, (api) =>
      Effect.flip(api.LogMeal({ kind: 'dinner', day: '2020-01-01' }))
    )
    expect(refused).toMatchObject({ _tag: 'Refused', status: 400 })
    expect(refused.message).not.toBe('')
    const gone = await run(client, (api) => Effect.flip(api.DeleteMeal({ time: meal.time })))
    expect(gone).toMatchObject({ _tag: 'Refused' })
  })

  it('logs a coffee, shows it today, then deletes it', async () => {
    const intake = await run(client, (api) => api.LogCaffeine({ kind: 'espresso' }))
    const page = await run(client, (api) => api.Dashboard())
    expect(page.caffeine.intakes.map((one) => one.time)).toEqual([intake.time])
    await run(client, (api) => api.DeleteCaffeine({ time: intake.time }))
    const after = await run(client, (api) => api.Dashboard())
    expect(after.caffeine.intakes).toEqual([])
  })

  it('reads and saves the settings', async () => {
    const saved = await run(client, (api) =>
      api.SaveSettings({ theme: 'paper', features: ['races'] })
    )
    expect(saved).toEqual({ theme: 'paper', features: ['races'] })
    expect(await run(client, (api) => api.Settings())).toEqual(saved)
    await run(client, (api) => api.SaveSettings({ theme: 'classic', features: [] }))
  })
})

describe('the site in the answers', () => {
  it("prints the MCP's URL and the Withings callback from the Host the browser named", async () => {
    const [access, connections] = await run(overHttp, (api) =>
      Effect.all([api.Access(), api.Connections()])
    )
    expect(access).toEqual({ mcp: `https://${HOST}/mcp`, grants: [] })
    expect(connections.withings.redirect_uri).toBe(`https://${HOST}/withings/callback`)
  })

  it('takes the Host the render passes on, and localhost as it is', async () => {
    const passed = await run(inProcess, (api) =>
      api.Access().pipe(RpcClient.withHeaders({ host: 'localhost:3000' }))
    )
    expect(passed.mcp).toBe('http://localhost:3000/mcp')
  })
})
