import { Cause, Effect, Option, Predicate, Schema } from 'effect'
import { SqlError } from 'effect/sql'

import type { Feature } from '../features.ts'

// The public API: one list of tools over the Effect services, served as MCP tools (/mcp, see
// mcp.ts) and as REST operations with their OpenAPI document (/api, see rest.ts). A tool is its
// spec, the Effect schema of its input (used to validate and as JSON Schema) and its handler.

export const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
  description: 'YYYY-MM-DD',
})

export interface ToolSpec {
  // The MCP tool's name, the OpenAPI operationId
  readonly name: string
  readonly title: string
  readonly description: string
  readonly method: 'GET' | 'POST' | 'DELETE'
  // Under /api; {key} is the input's key
  readonly path: `/${string}`
  readonly tags: ReadonlyArray<string>
  readonly readOnly: boolean
  // What it changes cannot be undone
  readonly destructive?: boolean
  readonly idempotent?: boolean
  // It reaches Garmin Connect, beyond the app's data
  readonly openWorld: boolean
  // The optional part of the app it belongs to (see features.ts): neither listed nor callable
  // while that part is off
  readonly feature?: Feature
}

// Refusals the caller can act on, with a readable message: 400 and 404 on /api, an error result
// on the MCP
export class BadRequest extends Schema.TaggedError<BadRequest>()('BadRequest', {
  message: Schema.String,
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()('NotFound', {
  message: Schema.String,
}) {}

// The input's schema: a struct, so /api can tell its path and query keys apart
export type InputSchema = Schema.Decoder<unknown>

// A tool over the services R, failing with E
export interface Tool<out R = never, out E = never> {
  readonly spec: ToolSpec
  // The input's schema, for its JSON Schema
  readonly input: Schema.Top | undefined
  // The input as JSON clients send it (the MCP's arguments, a POST's body), decoded and handled
  readonly call: (input: unknown) => Effect.Effect<unknown, E, R>
  // The tool as it is while only the parts `on` are on, for one whose spec or input follows them
  // (the guide lists and answers the topics of the parts on); without it, the same tool
  readonly within?: (on: ReadonlyArray<Feature>) => Tool<R, E>
}

// A tool as served while only the parts `on` are on: none while its own part is off
export const toolWithin = <R, E>(
  tool: Tool<R, E>,
  on: ReadonlyArray<Feature>
): Tool<R, E> | undefined => {
  if (tool.spec.feature !== undefined && !on.includes(tool.spec.feature)) {
    return undefined
  }
  return tool.within === undefined ? tool : tool.within(on)
}

// Any tool, for what reads its spec and its input's schema only
export type AnyTool = Tool<unknown, unknown>

interface WithInput<S extends InputSchema, X> {
  readonly input: S
  readonly handler: (input: S['Type']) => X
}

interface WithoutInput<X> {
  readonly input?: undefined
  readonly handler: () => X
}

const takesInput = <S extends InputSchema, X>(
  options: WithInput<S, X> | WithoutInput<X>
): options is WithInput<S, X> => options.input !== undefined

// A tool with an input: its handler gets the decoded value
export function tool<S extends InputSchema, X extends Effect.Effect<unknown, unknown, unknown>>(
  spec: ToolSpec,
  options: WithInput<S, X>
): Tool<Effect.Services<X>, Effect.Error<X> | BadRequest>
// A tool without input
export function tool<X extends Effect.Effect<unknown, unknown, unknown>>(
  spec: ToolSpec,
  options: { readonly handler: () => X }
): Tool<Effect.Services<X>, Effect.Error<X>>
export function tool<S extends InputSchema, A, E, R>(
  spec: ToolSpec,
  options: WithInput<S, Effect.Effect<A, E, R>> | WithoutInput<Effect.Effect<A, E, R>>
): Tool<R, E | BadRequest> {
  if (!takesInput(options)) {
    const { handler } = options
    return { spec, input: undefined, call: () => handler() }
  }
  const { handler, input } = options
  const decode = Schema.decodeUnknownEffect(Schema.toCodecJson(input))
  return {
    spec,
    input,
    call: (given) =>
      decode(given ?? {}).pipe(
        Effect.mapError((error) => new BadRequest({ message: error.message })),
        Effect.flatMap(handler)
      ),
  }
}

// The services a list of tools needs, and what they fail with
export type ToolServices<T> = T extends ReadonlyArray<Tool<infer R, unknown>> ? R : never
export type ToolFailures<T> = T extends ReadonlyArray<Tool<unknown, infer E>> ? E : never

export interface Refusal {
  readonly status: 400 | 404 | 500
  readonly message: string
}

const isNotFound = Schema.is(NotFound)

const said = (error: unknown) =>
  Predicate.hasProperty(error, 'message') &&
  typeof error.message === 'string' &&
  error.message !== '' &&
  // What SQLite said is not for the caller
  !SqlError.isSqlError(error)
    ? error.message
    : undefined

// What to tell the caller of a failed call: a failure it can act on (a refused input, a Garmin
// error) with its message, as 400 (404 for a NotFound); anything else is logged and answered
// without detail
export const refusalOf = (cause: Cause.Cause<unknown>): Effect.Effect<Refusal> => {
  const failure = Option.getOrUndefined(Cause.findErrorOption(cause))
  const message = said(failure)
  if (message !== undefined) {
    return Effect.succeed({ status: isNotFound(failure) ? 404 : 400, message })
  }
  return Effect.as(Effect.logError('API call failed', cause), {
    status: 500,
    message: 'The server could not answer.',
  })
}
