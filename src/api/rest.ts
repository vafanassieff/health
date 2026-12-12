import {
  Effect,
  Exit,
  Option,
  Predicate,
  Schema,
  pipe,
  Record as Rec,
  Array as Arr,
  String as Str,
} from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

import { publicOrigin } from '../server/request.ts'
import { Settings } from '../settings.ts'

import { refusalOf, toolWithin } from './tool.ts'
import type { AnyTool, Tool } from './tool.ts'

// The public tools as REST operations under /api, with their OpenAPI document at
// /api/openapi.json. A GET or a DELETE takes its input from the path and the query, a POST from
// the path and its JSON body (a DELETE may send one too). The surrounding router authenticates the request (see
// server/gate.ts).

const API_VERSION = '2.0.0'

type JsonSchema = Readonly<Record<string, unknown>>

const schemaOf = (tool: AnyTool): JsonSchema => {
  if (tool.input === undefined) {
    return { type: 'object', properties: {} }
  }
  const document = Schema.toJsonSchemaDocument(tool.input)
  return Rec.keys(document.definitions).length === 0
    ? document.schema
    : { ...document.schema, $defs: document.definitions }
}

const isSchema = (value: unknown): value is JsonSchema => Predicate.isObject(value)

const strings = (value: unknown): ReadonlyArray<string> =>
  Arr.isArray(value) ? Arr.filter(value, (item): item is string => typeof item === 'string') : []

const propertiesOf = (schema: JsonSchema): Record<string, JsonSchema> => {
  const properties = schema['properties']
  return isSchema(properties)
    ? Rec.fromEntries(
        Arr.flatMap(Rec.toEntries(properties), ([key, value]) =>
          isSchema(value) ? [[key, value]] : []
        )
      )
    : {}
}

const requiredOf = (schema: JsonSchema) => strings(schema['required'])

// The keys of the path: /races/{id} has `id`
const pathKeys = (path: string) =>
  Arr.map([...Str.matchAll(path, /\{(\w+)\}/gu)], (match) => match[1] ?? '')

// The JSON types a schema accepts, through its unions
const typesOf = (schema: JsonSchema): ReadonlyArray<string> => {
  const own = schema['type']
  const members = Arr.flatMap([schema['anyOf'], schema['oneOf']], (list) =>
    Arr.isArray(list)
      ? Arr.flatMap(list, (member: unknown) => (isSchema(member) ? typesOf(member) : []))
      : []
  )
  return [...(typeof own === 'string' ? [own] : strings(own)), ...members]
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

// A value of the path or the query (text) as the JSON its schema expects: a number, a boolean,
// a list (a key given once is a list of one), an object as JSON. What does not fit stays text,
// for the schema to refuse.
const coerce = (value: string | ReadonlyArray<string>, schema: JsonSchema | undefined): unknown => {
  if (schema === undefined) {
    return value
  }
  const types = typesOf(schema)
  if (types.includes('array')) {
    const items = isSchema(schema['items']) ? schema['items'] : undefined
    return Arr.map(typeof value === 'string' ? [value] : value, (item) => coerce(item, items))
  }
  const text = typeof value === 'string' ? value : (value.at(-1) ?? '')
  if ((types.includes('number') || types.includes('integer')) && Str.trim(text) !== '') {
    const number = Number(text)
    if (Number.isFinite(number)) {
      return number
    }
  }
  if (types.includes('boolean') && (text === 'true' || text === 'false')) {
    return text === 'true'
  }
  if (types.includes('null') && text === 'null') {
    return null
  }
  if (types.includes('object') && !types.includes('string')) {
    return Option.getOrElse(decodeJson(text), () => text)
  }
  return text
}

const coerced = (
  values: Readonly<Record<string, string | ReadonlyArray<string> | undefined>>,
  properties: Record<string, JsonSchema>
) =>
  Rec.fromEntries(
    Arr.flatMap(Rec.toEntries(values), ([key, value]) =>
      value === undefined ? [] : [[key, coerce(value, properties[key])]]
    )
  )

const codeOf = (status: number) => {
  if (status === 404) {
    return 'NOT_FOUND'
  }
  return status === 400 ? 'BAD_REQUEST' : 'INTERNAL_SERVER_ERROR'
}

const refused = (status: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ code: codeOf(status), status, message }, { status })

// A request's JSON body: an object, or nothing
const bodyOf = (request: HttpServerRequest.HttpServerRequest) =>
  request.text.pipe(
    Effect.map((text): Record<string, unknown> | undefined => {
      if (Str.trim(text) === '') {
        return {}
      }
      return pipe(
        decodeJson(text),
        Option.filter(Predicate.isObject),
        Option.map((body): Record<string, unknown> => ({ ...body })),
        Option.getOrUndefined
      )
    }),
    Effect.orElseSucceed(() => {})
  )

const operationOf = (tool: AnyTool, schema: JsonSchema) => {
  const { spec } = tool
  const inPath = pathKeys(spec.path)
  const properties = propertiesOf(schema)
  const required = requiredOf(schema)
  const parameter = (name: string, where: 'path' | 'query') => ({
    name,
    in: where,
    required: where === 'path' || required.includes(name),
    schema: properties[name] ?? { type: 'string' },
  })
  const rest = Arr.filter(Rec.keys(properties), (name) => !inPath.includes(name))
  const body = {
    type: 'object',
    properties: Rec.fromEntries(Arr.map(rest, (name) => [name, properties[name]])),
    required: Arr.filter(required, (name) => rest.includes(name)),
    ...(schema['$defs'] === undefined ? {} : { $defs: schema['$defs'] }),
  }
  const answer = (description: string) => ({
    description,
    content: { 'application/json': { schema: {} } },
  })
  return {
    operationId: spec.name,
    summary: spec.title,
    description: spec.description,
    tags: [...spec.tags],
    parameters: [
      ...Arr.map(inPath, (name) => parameter(name, 'path')),
      ...(spec.method === 'POST' ? [] : Arr.map(rest, (name) => parameter(name, 'query'))),
    ],
    ...(spec.method === 'POST' && rest.length > 0
      ? {
          requestBody: {
            required: body.required.length > 0,
            content: { 'application/json': { schema: body } },
          },
        }
      : {}),
    responses: {
      200: answer('OK'),
      400: answer('The input was refused, or the call failed with a message'),
      404: answer('Nothing has this id'),
    },
  }
}

// The OpenAPI 3.1 document of the tools given
const openApi = (tools: ReadonlyArray<AnyTool>, origin: string) => {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const tool of tools) {
    const path = paths[tool.spec.path] ?? {}
    paths[tool.spec.path] = path
    path[Str.toLowerCase(tool.spec.method)] = operationOf(tool, schemaOf(tool))
  }
  return {
    openapi: '3.1.1',
    info: {
      title: 'Health',
      version: API_VERSION,
      description:
        "The user's own Garmin data (activities, sleep, HRV, training load), kept in SQLite, and their Garmin Connect calendar. The same operations are the MCP's tools at /mcp.",
    },
    servers: [{ url: `${origin}/api` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', description: 'The password' },
      },
    },
    paths,
  }
}

// The routes of the tools, over the services they need (taken once, when the layer is built)
export const layer = <R, E>(tools: ReadonlyArray<Tool<R, E>>) =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const settings = yield* Settings
      const context = yield* Effect.context<R>()
      yield* router.add('GET', '/api/openapi.json', (request) =>
        Effect.map(settings.get, (current) =>
          HttpServerResponse.jsonUnsafe(
            openApi(
              Arr.flatMapNullishOr(tools, (tool) => toolWithin(tool, current.features)),
              publicOrigin(request)
            )
          )
        )
      )
      for (const tool of tools) {
        const own = propertiesOf(schemaOf(tool))
        const path = `/api${Str.replaceAll(tool.spec.path, /\{(\w+)\}/gu, ':$1')}` as const
        yield* router.add(
          tool.spec.method,
          path,
          Effect.fnUntraced(function* (request) {
            // The tool as served now: none while its part is off
            const served = toolWithin(tool, (yield* settings.get).features)
            if (served === undefined) {
              return refused(404, 'Not found')
            }
            const properties = served === tool ? own : propertiesOf(schemaOf(served))
            const params = yield* HttpRouter.params
            const search = yield* HttpServerRequest.ParsedSearchParams
            const body = tool.spec.method === 'GET' ? {} : yield* bodyOf(request)
            if (body === undefined) {
              return refused(400, 'The body is not a JSON object')
            }
            const exit = yield* served
              .call({
                ...coerced(search, properties),
                ...body,
                ...coerced(params, properties),
              })
              .pipe(Effect.provideContext(context), Effect.exit)
            if (Exit.isSuccess(exit)) {
              return HttpServerResponse.jsonUnsafe(exit.value ?? null)
            }
            const refusal = yield* refusalOf(exit.cause)
            return refused(refusal.status, refusal.message)
          })
        )
      }
    })
  )
