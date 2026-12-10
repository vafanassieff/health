import { Effect, Layer, ManagedRuntime } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { anatomyCatalog, put, testLayer } from '../../test/fixtures.ts'
import { Services } from '../app.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { type Feature, FEATURES } from '../features.ts'
import { Settings } from '../settings.ts'

import * as Files from './files.ts'
import * as Gate from './gate.ts'

// The files of data/ the pages ask for, over the app's services on a fresh data/ (no HTTP: what
// is not there is not fetched), behind the gate

// Every optional part of the app on, but while a test turns some off
let features: ReadonlyArray<Feature> = FEATURES
const settings = Layer.succeed(
  Settings,
  Settings.of({
    get: Effect.sync(() => ({ theme: 'classic', features })),
    enabled: (feature) => Effect.sync(() => features.includes(feature)),
    set: (next) => Effect.succeed(next),
  })
)

const runtime = ManagedRuntime.make(Layer.merge(testLayer(Services), settings))
const server = HttpRouter.toWebHandler(
  Layer.mergeAll(Gate.layer, Files.layer).pipe(
    Layer.provide(Layer.effectContext(runtime.contextEffect))
  ),
  { disableLogger: true }
)
afterAll(async () => {
  await server.dispose()
  await runtime.dispose()
})

const HOST = 'garmin.test'
let session = { cookie: '' }
beforeAll(async () => {
  const chosen = await runtime.runPromise(Auth.use((auth) => auth.setup('correct horse battery')))
  if (typeof chosen === 'string') throw new TypeError(chosen)
  session = { cookie: `${SESSION_COOKIE}=${chosen.value}` }
})

// A logged-in browser's request, unless `headers` says otherwise
const get = (path: string, headers: Record<string, string> = {}) =>
  server.handler(
    new Request(`https://${HOST}${path}`, { headers: { host: HOST, ...session, ...headers } })
  )
const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer())
const write = (path: string, content: Uint8Array | string | object) =>
  runtime.runPromise(put(path, content))

const notFound = async (path: string) => {
  const response = await get(path)
  expect(response.status, path).toBe(404)
  expect(await response.text(), path).toBe('Not found\n')
}

describe('the files behind the session', () => {
  it('needs the session, each of them', async () => {
    for (const path of [
      '/demo/PUSH_UP/PUSH_UP/0.mp4',
      '/anatomy/runner.glb',
      '/terrain/chamonix/tiles.json',
      '/ortho/chamonix/12/2125/1460.jpg',
    ]) {
      const refused = await get(path, { cookie: '' })
      expect(refused.status, path).toBe(401)
      const page = await get(path, { cookie: '', accept: 'text/html' })
      expect(page.headers.get('location'), path).toBe(`/login?next=${encodeURIComponent(path)}`)
    }
  })
})

describe('an exercise’s animation', () => {
  const clip = Uint8Array.from({ length: 100 }, (_, index) => index)

  beforeAll(async () => {
    // As kept after a first fetch from Garmin's catalog: the clip list, a video and its still
    await write('demos/PUSH_UP/PUSH_UP/detail.json', {
      videos: [
        {
          thumbnail: '/msn-workout/Strength/S_026-C2.jpg',
          video: '/msn-workout/Strength/S_026-C2.mp4',
        },
      ],
    })
    await write('demos/PUSH_UP/PUSH_UP/0.mp4', clip)
    await write('demos/PUSH_UP/PUSH_UP/0.jpg', new Uint8Array([255, 216, 255]))
  })

  it('serves a clip whole, kept a month', async () => {
    const video = await get('/demo/PUSH_UP/PUSH_UP/0.mp4')
    expect(video.status).toBe(200)
    expect(Object.fromEntries(video.headers)).toMatchObject({
      'content-type': 'video/mp4',
      'content-length': '100',
      'cache-control': 'private, max-age=2592000',
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
    })
    expect(await bytesOf(video)).toEqual(clip)
    const still = await get('/demo/PUSH_UP/PUSH_UP/0.jpg')
    expect(still.status).toBe(200)
    expect(still.headers.get('content-type')).toBe('image/jpeg')
    expect(await bytesOf(still)).toEqual(new Uint8Array([255, 216, 255]))
  })

  it('serves the range a video element asks', async () => {
    const partial = await get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=10-19' })
    expect(partial.status).toBe(206)
    expect(Object.fromEntries(partial.headers)).toMatchObject({
      'content-type': 'video/mp4',
      'content-range': 'bytes 10-19/100',
      'content-length': '10',
      'cache-control': 'private, max-age=2592000',
      'accept-ranges': 'bytes',
    })
    expect(await bytesOf(partial)).toEqual(clip.subarray(10, 20))
    // Safari's first: the whole as a range
    const whole = await get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=0-' })
    expect(whole.status).toBe(206)
    expect(whole.headers.get('content-range')).toBe('bytes 0-99/100')
    const tail = await get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=-10' })
    expect(await bytesOf(tail)).toEqual(clip.subarray(90))
    const past = await get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=200-' })
    expect(past.status).toBe(416)
    expect(past.headers.get('content-range')).toBe('bytes */100')
    expect(await past.text()).toBe('')
    // Not a range this server reads: the whole
    expect((await get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=0-1,5-6' })).status).toBe(200)
  })

  it('answers 404 for anything but an animated exercise’s clip', async () => {
    for (const path of [
      // No second clip kept, and none to fetch
      '/demo/PUSH_UP/PUSH_UP/1.mp4',
      '/demo/PUSH_UP/PUSH_UP/detail.json',
      '/demo/PUSH_UP/PUSH_UP/0.exe',
      '/demo/PUSH_UP/PUSH_UP/9.mp4',
      '/demo/NOPE/NOPE/0.mp4',
      '/demo/PUSH_UP/0.mp4',
      '/demo/push_up/push_up/0.mp4',
      '/demo/PUSH_UP/PUSH_UP/..%2f..%2f..%2fgarmin.db',
      '/demo/%2e%2e%2f%2e%2e%2fsession%2fpassword',
    ]) {
      await notFound(path)
    }
  })
})

describe('the body map’s model', () => {
  const model = new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0])

  it('answers 404 without the model, and for any other name', async () => {
    await notFound('/anatomy/runner.glb')
    await notFound('/anatomy/structures.json')
  })

  it('serves the model and its catalog, then 304 for the copy the browser has', async () => {
    await write('anatomy/runner.glb', model)
    await write('anatomy/structures.json', anatomyCatalog)
    const found = await get('/anatomy/runner.glb')
    expect(found.status).toBe(200)
    const etag = found.headers.get('etag') ?? ''
    expect(etag).toMatch(/^"8-\d+"$/u)
    expect(Object.fromEntries(found.headers)).toMatchObject({
      'content-type': 'model/gltf-binary',
      'content-length': '8',
      'cache-control': 'private, no-cache',
    })
    expect(await bytesOf(found)).toEqual(model)

    const same = await get('/anatomy/runner.glb', { 'if-none-match': etag })
    expect(same.status).toBe(304)
    expect(same.headers.get('etag')).toBe(etag)
    expect(same.headers.get('cache-control')).toBe('private, no-cache')
    expect(await same.text()).toBe('')
    // A list of tags, compared weakly
    expect(
      (await get('/anatomy/runner.glb', { 'if-none-match': `"other", W/${etag}` })).status
    ).toBe(304)
    expect((await get('/anatomy/runner.glb', { 'if-none-match': '"other"' })).status).toBe(200)

    const catalog = await get('/anatomy/structures.json')
    expect(catalog.status).toBe(200)
    expect(catalog.headers.get('content-type')).toBe('application/json')
    expect(await catalog.json()).toEqual(anatomyCatalog)
  })

  it('serves only these two files, whatever the name asked', async () => {
    await write('anatomy/notes.txt', 'private')
    for (const path of [
      '/anatomy/notes.txt',
      '/anatomy/RUNNER.GLB.bak',
      '/anatomy/%2e%2e%2fgarmin.db',
      '/anatomy/..%2f..%2fsession%2fpassword',
      '/anatomy/__proto__',
      '/anatomy/constructor',
    ]) {
      await notFound(path)
    }
  })

  it('never hands over a catalog it cannot read', async () => {
    await write('anatomy/structures.json', { linea_alba: { kind: 'bone' } })
    const broken = await get('/anatomy/structures.json')
    expect(broken.status).toBe(500)
    expect(await broken.text()).toMatch(/^The anatomy catalog is unreadable: /u)
    expect(broken.headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('the maps’ tiles', () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const jpeg = new Uint8Array([255, 216, 255, 224])
  const area = { attribution: 'IGN', minzoom: 10, maxzoom: 15 }

  beforeAll(async () => {
    await write('terrain/chamonix/tiles.json', area)
    await write('terrain/chamonix/12/2125/1460.png', png)
    await write('terrain/chamonix/notes.txt', 'private')
    await write('ortho/chamonix/tiles.json', area)
    await write('ortho/chamonix/12/2125/1460.jpg', jpeg)
  })

  it('serves an area’s elevation tiles and its tiles.json, cached a day', async () => {
    const tile = await get('/terrain/chamonix/12/2125/1460.png')
    expect(tile.status).toBe(200)
    expect(Object.fromEntries(tile.headers)).toMatchObject({
      'content-type': 'image/png',
      'content-length': '8',
      'cache-control': 'private, max-age=86400',
    })
    expect(await bytesOf(tile)).toEqual(png)
    const tiles = await get('/terrain/chamonix/tiles.json')
    expect(tiles.status).toBe(200)
    expect(tiles.headers.get('content-type')).toBe('application/json')
    expect(tiles.headers.get('cache-control')).toBe('private, max-age=86400')
    expect(await tiles.json()).toEqual(area)
  })

  it('serves an area’s aerial photos', async () => {
    const photo = await get('/ortho/chamonix/12/2125/1460.jpg')
    expect(photo.status).toBe(200)
    expect(photo.headers.get('content-type')).toBe('image/jpeg')
    expect(photo.headers.get('cache-control')).toBe('private, max-age=86400')
    expect(await bytesOf(photo)).toEqual(jpeg)
    expect((await get('/ortho/chamonix/tiles.json')).status).toBe(200)
  })

  it('answers 404 for a tile that is not there, and for any other path', async () => {
    for (const path of [
      '/terrain/chamonix/12/2125/1461.png',
      '/terrain/elsewhere/tiles.json',
      // Each folder its own extension
      '/terrain/chamonix/12/2125/1460.jpg',
      '/ortho/chamonix/12/2125/1460.png',
      // Only the two shapes served
      '/terrain/chamonix/notes.txt',
      '/terrain/chamonix',
      '/terrain/chamonix/12/2125',
      '/terrain/Chamonix/tiles.json',
      '/terrain/chamonix/..%2f..%2fgarmin.db',
      '/terrain/%2e%2e%2f%2e%2e%2fsession%2fpassword',
      '/ortho/..%2fterrain%2fchamonix%2ftiles.json',
      '/terrain/chamonix%5c..%5c..%5cgarmin.db',
    ]) {
      await notFound(path)
    }
  })
})

describe('the files of a part that is off', () => {
  const only = async (on: ReadonlyArray<Feature>, use: () => Promise<void>) => {
    features = on
    try {
      await use()
    } finally {
      features = FEATURES
    }
  }

  it('do not exist: the animations with strength, the maps with races', async () => {
    await write('anatomy/structures.json', anatomyCatalog)
    await only([], async () => {
      await notFound('/demo/PUSH_UP/PUSH_UP/0.mp4')
      await notFound('/anatomy/structures.json')
      await notFound('/terrain/chamonix/tiles.json')
      await notFound('/ortho/chamonix/tiles.json')
    })
  })

  it('serves the model to the body map or to the strength page', async () => {
    await write('anatomy/structures.json', anatomyCatalog)
    for (const part of ['body', 'strength'] as const) {
      await only([part], async () => {
        expect((await get('/anatomy/structures.json')).status, part).toBe(200)
      })
    }
    await only(['races'], async () => {
      await notFound('/anatomy/structures.json')
    })
  })
})
