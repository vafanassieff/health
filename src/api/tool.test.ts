import { describe, expect, it } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter } from 'effect/http'

import type { SettingsJson } from '../features.ts'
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
    handler: ({ fail, id }) =>
      fail === 'refused'
        ? Effect.fail(new BadRequest({ message: 'Refused.' }))
        : fail === 'missing'
          ? Effect.fail(new NotFound({ message: `No thing ${id}.` }))
          : fail === 'defect'
            ? Effect.die(new Error('a secret detail'))
            : Effect.succeed({ written: id }),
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

const tools = [echo, write, coffee]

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

const withServer = <A>(
  features: SettingsJson['features'],
  use: (fetch: (path: string, init?: RequestInit) => Promise<Response>) => Promise<A>
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => serve(features)),
    ({ handler }) =>
      Effect.promise(() =>
        use((path, init) => handler(new Request(`http://localhost${path}`, init)))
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
): RequestInit => ({
  method: 'POST',
  headers: {
    ...HEADERS,
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
    ...(params.name === undefined ? {} : { 'mcp-name': params.name }),
  },
  body: JSON.stringify({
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
  }),
})

interface Listed {
  readonly name: string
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
const answer = async (response: Response) => {
  const text = await response.text()
  const json = (response.headers.get('content-type') ?? '').includes('text/event-stream')
    ? (/^data: (.+)$/mu.exec(text)?.[1] ?? 'null')
    : text
  return JSON.parse(json) as Answer
}

const textOf = (called: Answer) => called.result.content[0]?.text ?? ''

const json = async <A = Record<string, unknown>>(response: Response) => (await response.json()) as A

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
  it.effect('lists the tools of the parts that are on, with their input schemas', () =>
    withServer([], async (fetch) => {
      const { result } = await answer(await fetch('/mcp', rpc('tools/list', {})))
      expect(result.tools.map((listed) => listed.name)).toEqual(['echo', 'write'])
      const [first, second] = result.tools
      expect(first?.inputSchema.type).toBe('object')
      expect(first?.inputSchema.required).toEqual(['id'])
      expect(first?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true })
      expect(second?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    })
  )

  it.effect('lists and calls an optional tool once its part is on', () =>
    withServer(['caffeine'], async (fetch) => {
      const { result } = await answer(await fetch('/mcp', rpc('tools/list', {})))
      expect(result.tools.map((listed) => listed.name)).toContain('coffee')
      const called = await answer(
        await fetch('/mcp', rpc('tools/call', { name: 'coffee', arguments: {} }))
      )
      expect(JSON.parse(textOf(called))).toEqual({ cups: 2 })
    })
  )

  it.effect('calls a tool, and tells a refusal as an error result', () =>
    withServer([], async (fetch) => {
      const called = await answer(
        await fetch('/mcp', rpc('tools/call', { name: 'echo', arguments: { id: 3, limit: 2 } }))
      )
      expect(JSON.parse(textOf(called))).toEqual({ id: 3, limit: 2 })
      const invalid = await answer(
        await fetch('/mcp', rpc('tools/call', { name: 'echo', arguments: { id: 'three' } }))
      )
      expect(invalid.result.isError).toBe(true)
      const refused = await answer(
        await fetch(
          '/mcp',
          rpc('tools/call', { name: 'write', arguments: { id: 1, fail: 'refused' } })
        )
      )
      expect(refused.result).toMatchObject({ isError: true, content: [{ text: 'Refused.' }] })
      const defect = await answer(
        await fetch(
          '/mcp',
          rpc('tools/call', { name: 'write', arguments: { id: 1, fail: 'defect' } })
        )
      )
      expect(defect.result.isError).toBe(true)
      expect(textOf(defect)).not.toContain('secret')
      const off = await answer(
        await fetch('/mcp', rpc('tools/call', { name: 'coffee', arguments: {} }))
      )
      expect(off.error ?? off.result.isError).toBeTruthy()
    })
  )

  it.effect('answers a 2025 client in the session its initialize opens', () =>
    withServer([], async (fetch) => {
      const post = (body: object, headers: Record<string, string> = {}) =>
        fetch('/mcp', {
          method: 'POST',
          headers: { ...HEADERS, ...headers },
          body: JSON.stringify({ jsonrpc: '2.0', ...body }),
        })
      const opened = await post({
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1' },
        },
      })
      const { result } = await answer(opened)
      expect(result.serverInfo.name).toBe('health')
      expect(result.protocolVersion).toBe('2025-06-18')
      const session = {
        'mcp-session-id': opened.headers.get('mcp-session-id') ?? '',
        'mcp-protocol-version': '2025-06-18',
      }
      await post({ method: 'notifications/initialized' }, session)
      const listed = await answer(await post({ id: 2, method: 'tools/list', params: {} }, session))
      expect(listed.result.tools).toHaveLength(2)
      // Without the session: refused
      expect((await post({ id: 3, method: 'tools/list', params: {} })).status).toBe(400)
    })
  )
})

describe('/api', () => {
  it.effect('reads a GET input from the path and the query, as its schema types it', () =>
    withServer([], async (fetch) => {
      const response = await fetch('/api/echo/7?limit=5&deep=true&tags=a&tags=b')
      expect(response.status).toBe(200)
      expect(await json(response)).toEqual({ id: 7, limit: 5, deep: true, tags: ['a', 'b'] })
      expect((await json(await fetch('/api/echo/7?tags=a')))['tags']).toEqual(['a'])
      expect((await fetch('/api/echo/seven')).status).toBe(400)
    })
  )

  it.effect('reads a POST input from its JSON body, and tells failures by status', () =>
    withServer([], async (fetch) => {
      const post = (body: unknown) =>
        fetch('/api/things/4', { method: 'POST', body: JSON.stringify(body) })
      expect(await json(await post({}))).toEqual({ written: 4 })
      expect((await post({ fail: 'refused' })).status).toBe(400)
      const missing = await post({ fail: 'missing' })
      expect(missing.status).toBe(404)
      expect(await json(missing)).toMatchObject({ code: 'NOT_FOUND', message: 'No thing 4.' })
      const defect = await post({ fail: 'defect' })
      expect(defect.status).toBe(500)
      expect(JSON.stringify(await json(defect))).not.toContain('secret')
      expect((await fetch('/api/things/4', { method: 'POST', body: '[1]' })).status).toBe(400)
    })
  )

  it.effect('hides the tools of a part that is off, from the routes and the document', () =>
    withServer([], async (fetch) => {
      expect((await fetch('/api/coffee')).status).toBe(404)
      const document = await json<Document>(await fetch('/api/openapi.json'))
      expect(Object.keys(document.paths)).toEqual(['/echo/{id}', '/things/{id}'])
      const operation = document.paths['/echo/{id}']?.['get']
      expect(operation?.operationId).toBe('echo')
      expect(
        operation?.parameters.map((parameter: { name: string; in: string }) => [
          parameter.name,
          parameter.in,
        ])
      ).toEqual([
        ['id', 'path'],
        ['limit', 'query'],
        ['deep', 'query'],
        ['tags', 'query'],
      ])
      expect(document.paths['/things/{id}']?.['post']?.requestBody).toBeDefined()
    })
  )

  it.effect('serves the tools of a part that is on', () =>
    withServer(['caffeine'], async (fetch) => {
      expect(await json(await fetch('/api/coffee'))).toEqual({ cups: 2 })
    })
  )
})
