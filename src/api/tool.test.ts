import { describe, expect, it as test } from '@effect/vitest'
import { Effect, Layer, Option, Schema, String as Str, Array as Arr, Record as Rec } from 'effect'
import { HttpRouter } from 'effect/http'

import type { Feature, SettingsJson } from '../features.ts'
import { Settings } from '../settings.ts'

import * as Mcp from './mcp.ts'
import * as Rest from './rest.ts'
import { BadRequest, NotFound, tool } from './tool.ts'

// The tools' two faces (the MCP, /api) on tools of this test: what is listed, how an input
// reaches its handler, how a failure is told

const echo = tool(
  {
    name: 'echo',
    title: 'Echo',
    description: 'The input, back',
    method: 'GET',
    path: '/echo/{id}',
    tags: ['test'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      id: Schema.Int,
      limit: Schema.optionalKey(Schema.Int),
      deep: Schema.optionalKey(Schema.Boolean),
      tags: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
    handler: (input) => Effect.succeed(input),
  }
)

const write = tool(
  {
    name: 'write',
    title: 'Write',
    description: 'A write that fails as asked',
    method: 'POST',
    path: '/things/{id}',
    tags: ['test'],
    readOnly: false,
    destructive: true,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      id: Schema.Int,
      fail: Schema.optionalKey(Schema.Literals(['refused', 'missing', 'defect'])),
    }),
    handler: ({ fail, id }) => {
      if (fail === 'refused') {
        return Effect.fail(new BadRequest({ message: 'Refused.' }))
      }
      if (fail === 'missing') {
        return Effect.fail(new NotFound({ message: `No thing ${id}.` }))
      }
      return fail === 'defect'
        ? Effect.die(new Error('a secret detail'))
        : Effect.succeed({ written: id })
    },
  }
)

const coffee = tool(
  {
    name: 'coffee',
    title: 'Coffee',
    description: 'Only with the caffeine tracker',
    method: 'GET',
    path: '/coffee',
    tags: ['test'],
    readOnly: true,
    openWorld: false,
    feature: 'caffeine',
  },
  { handler: () => Effect.succeed({ cups: 2 }) }
)

// A tool whose spec and input follow the parts on, as the guide's topics do
const menuOf = (on: ReadonlyArray<Feature>) => {
  const items: ReadonlyArray<string> = on.includes('caffeine') ? ['water', 'coffee'] : ['water']
  return tool(
    {
      name: 'menu',
      title: 'Menu',
      description: `One of: ${Arr.join(items, ', ')}`,
      method: 'GET',
      path: '/menu/{item}',
      tags: ['test'],
      readOnly: true,
      openWorld: false,
    },
    {
      input: Schema.Struct({ item: Schema.Literals(items) }),
      handler: ({ item }) => Effect.succeed({ item }),
    }
  )
}

const menu = { ...menuOf(['caffeine']), within: menuOf }

const tools = [echo, write, coffee, menu]

const serve = (features: SettingsJson['features']) => {
  let current: SettingsJson = { theme: 'classic', features }
  const settings = Layer.succeed(
    Settings,
    Settings.of({
      get: Effect.sync(() => current),
      enabled: (feature) => Effect.sync(() => current.features.includes(feature)),
      set: (next) => Effect.sync(() => (current = next)),
    })
  )
  return HttpRouter.toWebHandler(
    Layer.mergeAll(Mcp.layer(tools), Rest.layer(tools)).pipe(Layer.provide(settings)),
    { disableLogger: true }
  )
}

const Json = Schema.fromJsonString(Schema.Unknown)
const encodeJson = Schema.encodeEffect(Json)
const decodeJson = Schema.decodeEffect(Json)

// A request's method, headers and body: as text, or a value sent as JSON
interface Init {
  readonly method?: string
  readonly headers?: Record<string, string>
  readonly body?: string
  readonly json?: unknown
}

type Fetch = (path: string, init?: Init) => Effect.Effect<Response>

const withServer = <A, E, R>(
  features: SettingsJson['features'],
  use: (fetch: Fetch) => Effect.Effect<A, E, R>
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => serve(features)),
    ({ handler }) =>
      use(
        Effect.fnUntraced(function* (path: string, { json, ...init }: Init = {}) {
          const body = json === undefined ? {} : { body: yield* encodeJson(json) }
          const request = new Request(`http://localhost${path}`, { ...init, ...body })
          return yield* Effect.promise(() => handler(request))
        }, Effect.orDie)
      ),
    ({ dispose }) => Effect.promise(dispose)
  )

const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

// A call of the 2026-07-28 revision: no session, each request says who asks, and its headers
// repeat what it calls
const rpc = (
  method: string,
  params: { readonly name?: string; readonly arguments?: object },
  id = 1
): Init => ({
  method: 'POST',
  headers: {
    ...HEADERS,
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
    ...(params.name === undefined ? {} : { 'mcp-name': params.name }),
  },
  json: {
    jsonrpc: '2.0',
    id,
    method,
    params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  },
})

interface Listed {
  readonly name: string
  readonly description: string
  readonly inputSchema: { readonly type: string; readonly required?: ReadonlyArray<string> }
  readonly annotations: Record<string, boolean | string>
}

interface Answer {
  readonly error?: unknown
  readonly result: {
    readonly tools: ReadonlyArray<Listed>
    readonly content: ReadonlyArray<{ readonly text: string }>
    readonly isError?: boolean
    readonly serverInfo: { readonly name: string }
    readonly protocolVersion: string
  }
}

// A JSON-RPC answer, as JSON or as the first event of an SSE stream
const answer = Effect.fnUntraced(function* (response: Response) {
  const text = yield* Effect.promise(() => response.text())
  const json = Str.includes(response.headers.get('content-type') ?? '', 'text/event-stream')
    ? (/^data: (.+)$/mu.exec(text)?.[1] ?? 'null')
    : text
  return (yield* decodeJson(json)) as Answer
})

const textOf = (called: Answer) => called.result.content[0]?.text ?? ''

const json = <A = Record<string, unknown>>(response: Response) =>
  Effect.promise(() => response.json() as Promise<A>)

interface Document {
  readonly paths: Record<
    string,
    Record<
      string,
      {
        readonly operationId: string
        readonly parameters: ReadonlyArray<{ readonly name: string; readonly in: string }>
        readonly requestBody?: unknown
      }
    >
  >
}

describe('the MCP', () => {
  test.effect('lists the tools of the parts that are on, with their input schemas', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        const { result } = yield* answer(yield* fetch('/mcp', rpc('tools/list', {})))
        expect(Arr.map(result.tools, (listed) => listed.name)).toStrictEqual([
          'echo',
          'write',
          'menu',
        ])
        const [first, second] = result.tools
        expect(first?.inputSchema.type).toBe('object')
        expect(first?.inputSchema.required).toStrictEqual(['id'])
        expect(first?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true })
        expect(second?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
      })
    )
  )

  test.effect('lists and calls an optional tool once its part is on', () =>
    withServer(
      ['caffeine'],
      Effect.fnUntraced(function* (fetch) {
        const { result } = yield* answer(yield* fetch('/mcp', rpc('tools/list', {})))
        expect(Arr.map(result.tools, (listed) => listed.name)).toContain('coffee')
        const called = yield* answer(
          yield* fetch('/mcp', rpc('tools/call', { name: 'coffee', arguments: {} }))
        )
        expect(yield* decodeJson(textOf(called))).toStrictEqual({ cups: 2 })
      })
    )
  )

  test.effect('calls a tool, and tells a refusal as an error result', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        const called = yield* answer(
          yield* fetch('/mcp', rpc('tools/call', { name: 'echo', arguments: { id: 3, limit: 2 } }))
        )
        expect(yield* decodeJson(textOf(called))).toStrictEqual({ id: 3, limit: 2 })
        const invalid = yield* answer(
          yield* fetch('/mcp', rpc('tools/call', { name: 'echo', arguments: { id: 'three' } }))
        )
        expect(invalid.result.isError).toBe(true)
        const refused = yield* answer(
          yield* fetch(
            '/mcp',
            rpc('tools/call', { name: 'write', arguments: { id: 1, fail: 'refused' } })
          )
        )
        expect(refused.result).toMatchObject({ isError: true, content: [{ text: 'Refused.' }] })
        const defect = yield* answer(
          yield* fetch(
            '/mcp',
            rpc('tools/call', { name: 'write', arguments: { id: 1, fail: 'defect' } })
          )
        )
        expect(defect.result.isError).toBe(true)
        expect(textOf(defect)).not.toContain('secret')
        const off = yield* answer(
          yield* fetch('/mcp', rpc('tools/call', { name: 'coffee', arguments: {} }))
        )
        expect(off.error ?? off.result.isError).toBeTruthy()
      })
    )
  )

  test.effect('lists and calls a tool as the parts on make it', () =>
    Effect.gen(function* () {
      const menuWith = (features: SettingsJson['features']) =>
        withServer(
          features,
          Effect.fnUntraced(function* (fetch) {
            const { result } = yield* answer(yield* fetch('/mcp', rpc('tools/list', {})))
            const listed = Arr.findFirst(result.tools, (one) => one.name === 'menu')
            const order = Effect.fnUntraced(function* (item: string) {
              const called = yield* answer(
                yield* fetch('/mcp', rpc('tools/call', { name: 'menu', arguments: { item } }))
              )
              return called.result.isError === true
            })
            return {
              description: Option.getOrUndefined(listed)?.description,
              water: yield* order('water'),
              coffee: yield* order('coffee'),
            }
          })
        )
      expect(yield* menuWith([])).toStrictEqual({
        description: 'One of: water',
        water: false,
        coffee: true,
      })
      expect(yield* menuWith(['caffeine'])).toStrictEqual({
        description: 'One of: water, coffee',
        water: false,
        coffee: false,
      })
    })
  )

  test.effect('answers a 2025 client in the session its initialize opens', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        const post = (body: object, headers: Record<string, string> = {}) =>
          fetch('/mcp', {
            method: 'POST',
            headers: { ...HEADERS, ...headers },
            json: { jsonrpc: '2.0', ...body },
          })
        const opened = yield* post({
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'test', version: '1' },
          },
        })
        const { result } = yield* answer(opened)
        expect(result.serverInfo.name).toBe('health')
        expect(result.protocolVersion).toBe('2025-06-18')
        const session = {
          'mcp-session-id': opened.headers.get('mcp-session-id') ?? '',
          'mcp-protocol-version': '2025-06-18',
        }
        yield* post({ method: 'notifications/initialized' }, session)
        const listed = yield* answer(
          yield* post({ id: 2, method: 'tools/list', params: {} }, session)
        )
        expect(listed.result.tools).toHaveLength(3)
        // Without the session: refused
        expect((yield* post({ id: 3, method: 'tools/list', params: {} })).status).toBe(400)
      })
    )
  )
})

describe('/api', () => {
  test.effect('reads a GET input from the path and the query, as its schema types it', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        const response = yield* fetch('/api/echo/7?limit=5&deep=true&tags=a&tags=b')
        expect(response.status).toBe(200)
        expect(yield* json(response)).toStrictEqual({
          id: 7,
          limit: 5,
          deep: true,
          tags: ['a', 'b'],
        })
        expect((yield* json(yield* fetch('/api/echo/7?tags=a')))['tags']).toStrictEqual(['a'])
        expect((yield* fetch('/api/echo/seven')).status).toBe(400)
      })
    )
  )

  test.effect('reads a POST input from its JSON body, and tells failures by status', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        const post = (body: unknown) => fetch('/api/things/4', { method: 'POST', json: body })
        expect(yield* json(yield* post({}))).toStrictEqual({ written: 4 })
        expect((yield* post({ fail: 'refused' })).status).toBe(400)
        const missing = yield* post({ fail: 'missing' })
        expect(missing.status).toBe(404)
        expect(yield* json(missing)).toMatchObject({
          code: 'NOT_FOUND',
          message: 'No thing 4.',
        })
        const defect = yield* post({ fail: 'defect' })
        expect(defect.status).toBe(500)
        expect(yield* encodeJson(yield* json(defect))).not.toContain('secret')
        expect((yield* fetch('/api/things/4', { method: 'POST', body: '[1]' })).status).toBe(400)
      })
    )
  )

  test.effect('hides the tools of a part that is off, from the routes and the document', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        expect((yield* fetch('/api/coffee')).status).toBe(404)
        const document = yield* json<Document>(yield* fetch('/api/openapi.json'))
        expect(Rec.keys(document.paths)).toStrictEqual([
          '/echo/{id}',
          '/things/{id}',
          '/menu/{item}',
        ])
        const operation = document.paths['/echo/{id}']?.['get']
        expect(operation?.operationId).toBe('echo')
        expect(
          Arr.map(operation?.parameters ?? [], (parameter) => [parameter.name, parameter.in])
        ).toStrictEqual([
          ['id', 'path'],
          ['limit', 'query'],
          ['deep', 'query'],
          ['tags', 'query'],
        ])
        expect(document.paths['/things/{id}']?.['post']?.requestBody).toBeDefined()
      })
    )
  )

  test.effect('serves the tools of a part that is on', () =>
    withServer(
      ['caffeine'],
      Effect.fnUntraced(function* (fetch) {
        expect(yield* json(yield* fetch('/api/coffee'))).toStrictEqual({ cups: 2 })
      })
    )
  )

  test.effect('serves a tool as the parts on make it, in its routes and the document', () =>
    withServer(
      [],
      Effect.fnUntraced(function* (fetch) {
        expect(yield* json(yield* fetch('/api/menu/water'))).toStrictEqual({ item: 'water' })
        expect((yield* fetch('/api/menu/coffee')).status).toBe(400)
        const document = yield* json<{
          paths: Record<string, Record<string, { description: string }>>
        }>(yield* fetch('/api/openapi.json'))
        expect(document.paths['/menu/{item}']?.['get']?.description).toBe('One of: water')
      })
    )
  )
})
