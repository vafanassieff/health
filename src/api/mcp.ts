import { Cause, Effect, Exit, Layer, Schema, Record as Rec, Array as Arr } from 'effect'
import { McpProtocol, McpSchema, McpServer } from 'effect/ai'

import { Settings } from '../settings.ts'

import { refusalOf, toolWithin } from './tool.ts'
import type { AnyTool, Tool } from './tool.ts'

// The MCP (streamable HTTP, at /mcp): the public tools, each with its input's JSON Schema, and the
// server's instructions to every client. The tools of an optional part of the app that is off
// (see features.ts) are neither listed nor callable. The surrounding router authenticates the
// request (see server/gate.ts).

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
      // Described once, but a tool that follows the parts on (Tool.within) at each listing
      const described = new Map(Arr.map(tools, (tool) => [tool, describe(tool)]))
      // A tool as listed and called now: none while its part is off
      const served = (tool: Tool<R, E>) =>
        Effect.map(settings.get, (current) => toolWithin(tool, current.features))
      return McpServer.toolSource({
        list: Effect.map(settings.get, (current) =>
          Arr.map(
            Arr.flatMapNullishOr(tools, (tool) => toolWithin(tool, current.features)),
            (tool) => described.get(tool) ?? describe(tool)
          )
        ),
        call: (name, payload) =>
          Effect.gen(function* () {
            const named = byName.get(name)
            const tool = named === undefined ? undefined : yield* served(named)
            if (tool === undefined) {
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

// The MCP's endpoint: every 2025 revision (with sessions) and 2026-07-28 (without); instructions:
// what every client is told first (initialize's, or server/discover's)
export const layer = <R, E>(
  tools: ReadonlyArray<Tool<R, E>>,
  options: { readonly instructions?: string } = {}
) =>
  McpServer.layerHttp({
    name: 'health',
    version: MCP_VERSION,
    path: '/mcp',
    instructions: options.instructions,
    protocols: [
      McpProtocol.v2026_07_28,
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
      McpProtocol.v2024_11_05,
    ],
    registrations: registrations(tools),
  })
