// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Result } from 'effect'
import { HttpClient, HttpClientError, HttpClientResponse } from 'effect/http'
import { AsyncResult } from 'effect/reactivity'
import { Query } from 'effect/ui'

import { over } from '../../test/over.ts'
import type { Catalog } from '../anatomy/catalog.ts'

import { CatalogFailed, catalogState, GetCatalog } from './catalog.ts'

// The anatomy catalog as the pages read it, over a made-up server (in a document: the request's
// path is resolved against the page's address)

const catalog: Catalog = {
  patella_r: {
    latin: 'Patella',
    english: 'Kneecap',
    french: 'rotule',
    french_alt: null,
    kind: 'bone',
    side: 'right',
    region: 'knee',
  },
}

// The query over a server answering every request with `answer`
const read = (answer: (url: string) => Response | Error) => {
  const asked: Array<string> = []
  const client = HttpClient.make((request) => {
    asked.push(request.url)
    const response = answer(request.url)
    return response instanceof Error
      ? Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause: response }),
          })
        )
      : Effect.succeed(HttpClientResponse.fromWeb(request, response))
  })
  return {
    asked,
    result: GetCatalog.get({}).pipe(
      Effect.result,
      over(
        GetCatalog.layerHttp.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
          Layer.merge(Query.layer())
        )
      )
    ),
  }
}

describe('GetCatalog', () => {
  test.effect('reads the server’s structures.json, without what the pages do not use', () =>
    Effect.gen(function* () {
      const server = read(() =>
        Response.json({ patella_r: { ...catalog['patella_r'], source: 'Patella.r' } })
      )
      const result = yield* server.result
      assert.deepStrictEqual(server.asked, ['/anatomy/structures.json'])
      assert.isTrue(result._tag === 'Success')
      if (result._tag === 'Success') {
        assert.deepStrictEqual(result.success, catalog)
      }
    })
  )

  test.effect('reads a server without the model as no catalog', () =>
    Effect.gen(function* () {
      const result = yield* read(() => new Response('Not found\n', { status: 404 })).result
      assert.isTrue(result._tag === 'Success' && result.success === null)
    })
  )

  test.effect('fails with the status of any other answer', () =>
    Effect.gen(function* () {
      const result = yield* read(() => new Response('unreadable', { status: 500 })).result
      assert.deepStrictEqual(
        result._tag === 'Failure' ? result.failure : null,
        new CatalogFailed({ message: 'HTTP 500' })
      )
    })
  )

  test.effect('fails when the network does, or when the answer is not the catalog', () =>
    Effect.gen(function* () {
      const offline = yield* read(() => new Error('offline')).result
      assert.isTrue(Result.isFailure(offline))
      const other = yield* read(() => Response.json({ patella_r: { kind: 'organ' } })).result
      assert.isTrue(Result.isFailure(other))
    })
  )
})

describe('catalogState', () => {
  test.effect('names each state of the read as the pages show it', () =>
    Effect.sync(() => {
      assert.deepStrictEqual(catalogState(AsyncResult.initial()), { tag: 'loading' })
      assert.deepStrictEqual(catalogState(AsyncResult.success(null)), { tag: 'absent' })
      assert.deepStrictEqual(catalogState(AsyncResult.success(catalog)), { tag: 'ready', catalog })
      assert.deepStrictEqual(
        catalogState(AsyncResult.fail(new CatalogFailed({ message: 'HTTP 500' }))),
        { tag: 'failed', message: 'HTTP 500' }
      )
    })
  )
})
