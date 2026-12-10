import { Cause, Effect, Exit, Layer, Schema, Record as Rec, Array as Arr } from 'effect'
import { McpProtocol, McpSchema, McpServer } from 'effect/ai'

import { Settings } from '../settings.ts'

import { refusalOf } from './tool.ts'
import type { AnyTool, Tool } from './tool.ts'

// The MCP (streamable HTTP, at /mcp): the public tools, each with its input's JSON Schema. The
// tools of an optional part of the app that is off (see features.ts) are neither listed nor
// callable. The surrounding router authenticates the request (see server/gate.ts).

const MCP_VERSION = '2.0.0'

// MCP wants an object at the root
const inputSchema = (tool: AnyTool) => {
  if (tool.input === undefined) {
    return { type: 'object', properties: {} }
  }
  const document = Schema.toJsonSchemaDocument(tool.input)
  return Rec.keys(document.definitions).length === 0
    ? document.schema
    : { ...document.schema, $defs: document.definitions }
}

const describe = (tool: AnyTool) =>
  new McpSchema.Tool({
    name: tool.spec.name,
    title: tool.spec.title,
    description: tool.spec.description,
    inputSchema: inputSchema(tool),
    annotations: {
      title: tool.spec.title,
      readOnlyHint: tool.spec.readOnly,
      destructiveHint: tool.spec.destructive ?? false,
      idempotentHint: tool.spec.idempotent ?? tool.spec.readOnly,
      openWorldHint: tool.spec.openWorld,
    },
  })

const text = (value: string, isError = false) =>
  new McpSchema.CallToolResult({
    content: [{ type: 'text', text: value }],
    ...(isError ? { isError: true } : {}),
  })

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

// A tool's answer as the text the MCP carries: a string as it is, anything else as JSON
const answerOf = (value: unknown) =>
  typeof value === 'string' ? Effect.succeed(value) : Effect.orDie(encodeJson(value))

// The tools as the MCP's, over the services they need (taken once, when the layer is built)
const registrations = <R, E>(tools: ReadonlyArray<Tool<R, E>>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const settings = yield* Settings
      const context = yield* Effect.context<R>()
      const byName = new Map(Arr.map(tools, (tool) => [tool.spec.name, tool]))
      const described = new Map(Arr.map(tools, (tool) => [tool.spec.name, describe(tool)]))
      const on = (tool: Tool<R, E>) =>
        tool.spec.feature === undefined ? Effect.succeed(true) : settings.enabled(tool.spec.feature)
      return McpServer.toolSource({
        list: Effect.map(Effect.filter(tools, on), (listed) =>
          Arr.flatMapNullishOr(listed, (tool) => described.get(tool.spec.name))
        ),
        call: (name, payload) =>
          Effect.gen(function* () {
            const tool = byName.get(name)
            if (tool === undefined || !(yield* on(tool))) {
              return yield* new Cause.NoSuchElementError(`Unknown tool: ${name}`)
            }
            const exit = yield* tool.call(payload).pipe(Effect.provideContext(context), Effect.exit)
            if (Exit.isSuccess(exit)) {
              return text(yield* answerOf(exit.value ?? null))
            }
            const refusal = yield* refusalOf(exit.cause)
            return text(refusal.message, true)
          }),
      })
    })
  )

// The MCP's endpoint: every 2025 revision (with sessions) and 2026-07-28 (without)
export const layer = <R, E>(tools: ReadonlyArray<Tool<R, E>>) =>
  McpServer.layerHttp({
    name: 'health',
    version: MCP_VERSION,
    path: '/mcp',
    protocols: [
      McpProtocol.v2026_07_28,
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
      McpProtocol.v2024_11_05,
    ],
    registrations: registrations(tools),
  })
