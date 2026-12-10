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
export type InputSchema = Schema.Codec<any, any, never, never> & {
  readonly fields?: Schema.Struct.Fields
}

export interface Tool<R = never> {
  readonly spec: ToolSpec
  readonly input: InputSchema | undefined
  // The handler on a decoded input
  readonly handle: (input: any) => Effect.Effect<unknown, unknown, R>
}

// A tool with an input: its handler gets the decoded value
export function tool<S extends InputSchema, X extends Effect.Effect<unknown, unknown, any>>(
  spec: ToolSpec,
  options: { readonly input: S; readonly handler: (input: S['Type']) => X }
): Tool<Effect.Services<X>>
// A tool without input
export function tool<X extends Effect.Effect<unknown, unknown, any>>(
  spec: ToolSpec,
  options: { readonly handler: () => X }
): Tool<Effect.Services<X>>
export function tool(
  spec: ToolSpec,
  options: {
    readonly input?: InputSchema
    readonly handler: (input: any) => Effect.Effect<unknown, unknown, any>
  }
): Tool<any> {
  return { spec, input: options.input, handle: options.handler }
}

// The services a list of tools needs
export type ToolServices<T> = T extends ReadonlyArray<Tool<infer R>> ? R : never

export interface Refusal {
  readonly status: 400 | 404 | 500
  readonly message: string
}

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
    return Effect.succeed({ status: failure instanceof NotFound ? 404 : 400, message })
  }
  return Effect.as(Effect.logError('API call failed', cause), {
    status: 500,
    message: 'The server could not answer.',
  })
}

// The input as JSON clients send it (the MCP's arguments, a POST's body), decoded and handled
export const callJson = <R>(self: Tool<R>, input: unknown): Effect.Effect<unknown, unknown, R> =>
  self.input === undefined
    ? self.handle(undefined)
    : Schema.decodeUnknownEffect(Schema.toCodecJson(self.input))(input ?? {}).pipe(
        Effect.mapError((error) => new BadRequest({ message: error.message })),
        Effect.flatMap(self.handle)
      )
