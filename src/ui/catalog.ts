import { Effect, Layer, Schema } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientResponse } from 'effect/http'
import { AsyncResult } from 'effect/reactivity'
import { Query } from 'effect/ui'

import { TISSUES } from '../anatomy/catalog.ts'
import type { Catalog } from '../anatomy/catalog.ts'
import { SIDES } from '../journal/body-terms.ts'

// The anatomy model's catalog for the pages that draw the body map (/body, /renfo): read once,
// in the browser only, from the server's /anatomy/structures.json; absent without the model.
//
// A page lists the query, provides its layer, and reads the state:
//
//   queries: { catalog: { query: GetCatalog, args: () => ({}) } },
//   view: (h) => {
//     const catalog = catalogState(h.queries.catalog)
//     return catalog.tag === 'ready' ? Atlas(h, catalog.catalog) : h.p('Chargement du modèle…')
//   }
//   … .pipe(Component.provide(GetCatalog.layer))
//
// The server never reads it (`server: false`): its render shows the 'loading' state. A test gives
// its own: `GetCatalog.toLayer(() => Effect.succeed(catalog))`.

export const StructureJson = Schema.Struct({
  latin: Schema.String,
  english: Schema.String,
  french: Schema.String,
  french_alt: Schema.NullOr(Schema.String),
  kind: Schema.Literals(TISSUES),
  side: Schema.Literals(SIDES),
  region: Schema.String,
})

// By the model's mesh names: anatomy/catalog.ts's Catalog
export const CatalogJson = Schema.Record(Schema.String, StructureJson)

// The catalog could not be read: the server's answer, or the network's
export class CatalogFailed extends Schema.TaggedError<CatalogFailed>()('CatalogFailed', {
  message: Schema.String,
}) {}

const CATALOG_URL = '/anatomy/structures.json'

// Null: the server has no model (its 404)
export class GetCatalog extends Query.Service<GetCatalog>()('anatomy/GetCatalog', {
  success: Schema.NullOr(CatalogJson),
  error: CatalogFailed,
  // The model does not change under a page
  staleTime: 'Infinity',
  server: false,
}) {
  // Over the HTTP client it is given: a test's
  static readonly layerHttp = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient
      return () =>
        client.get(CATALOG_URL).pipe(
          Effect.flatMap(
            (response): Effect.Effect<Catalog | null, CatalogFailed | Schema.SchemaError> => {
              if (response.status === 404) {
                return Effect.succeed(null)
              }
              if (response.status < 200 || response.status >= 300) {
                return Effect.fail(new CatalogFailed({ message: `HTTP ${response.status}` }))
              }
              return HttpClientResponse.schemaBodyJson(CatalogJson)(response).pipe(
                Effect.catchTag('HttpClientError', (error) =>
                  Effect.fail(new CatalogFailed({ message: error.message }))
                )
              )
            }
          ),
          Effect.catchTag(['HttpClientError', 'SchemaError'], (error) =>
            Effect.fail(new CatalogFailed({ message: error.message }))
          )
        )
    })
  )

  // The pages' own: the shell gives them no HTTP client but the calls'
  static readonly layer = this.layerHttp.pipe(Layer.provide(FetchHttpClient.layer))
}

export type CatalogState =
  | { readonly tag: 'loading' }
  | { readonly tag: 'absent' }
  | { readonly tag: 'failed'; readonly message: string }
  | { readonly tag: 'ready'; readonly catalog: Catalog }

// The query's result as the pages show it
export const catalogState = (
  result: AsyncResult.AsyncResult<Catalog | null, CatalogFailed>
): CatalogState =>
  AsyncResult.matchWithError(result, {
    onInitial: (): CatalogState => ({ tag: 'loading' }),
    onError: (error): CatalogState => ({ tag: 'failed', message: error.message }),
    onDefect: (defect): CatalogState => ({
      tag: 'failed',
      message: defect instanceof Error ? defect.message : String(defect),
    }),
    onSuccess: ({ value }): CatalogState =>
      value === null ? { tag: 'absent' } : { tag: 'ready', catalog: value },
  })
