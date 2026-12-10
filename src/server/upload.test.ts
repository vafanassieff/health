import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Effect, Layer, ManagedRuntime } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { dataDir, testLayer } from '../../test/fixtures.ts'
import { gpxText, syntheticCourse } from '../../test/races.ts'
import { Services } from '../app.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { type Feature, FEATURES } from '../features.ts'
import { MAX_GPX_BYTES } from '../races/race.ts'
import { Races } from '../races/races.ts'
import { Settings } from '../settings.ts'

import * as Gate from './gate.ts'
import * as Upload from './upload.ts'

// Every optional part of the app on, but while a test turns the races off
let features: ReadonlyArray<Feature> = FEATURES
const settings = Layer.succeed(
  Settings,
  Settings.of({
    get: Effect.sync(() => ({ theme: 'classic', features })),
    enabled: (feature) => Effect.sync(() => features.includes(feature)),
    set: (next) => Effect.succeed(next),
  })
)

// The upload over the app's services on a fresh data/ (no HTTP: a GPX has its own altitudes),
// behind the gate
const runtime = ManagedRuntime.make(Layer.merge(testLayer(Services), settings))
const server = HttpRouter.toWebHandler(
  Layer.mergeAll(Gate.layer, Upload.layer).pipe(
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

// A 9 km course: 3 km flat, 3 km up 300 m, 3 km down
const course = syntheticCourse([
  [3000, 0],
  [3000, 300],
  [3000, -300],
])
const gpx = (content = gpxText(course.points), name = 'course.gpx', type = 'application/gpx+xml') =>
  new File([content], name, { type })

// A form's body as a browser sends it: its boundary in the type, its length
const encoded = async (fields: Record<string, string | File>) => {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  const request = new Request(`https://${HOST}/races`, { method: 'POST', body: form })
  return {
    type: request.headers.get('content-type') ?? '',
    body: await request.arrayBuffer(),
  }
}

// The form posted by a logged-in browser, from the races page, unless `headers` says otherwise
const send = (type: string, body: ArrayBuffer | string, headers: Record<string, string> = {}) =>
  server.handler(
    new Request(`https://${HOST}/races`, {
      method: 'POST',
      headers: {
        host: HOST,
        'content-type': type,
        'content-length': String(
          typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength
        ),
        'sec-fetch-site': 'same-origin',
        ...session,
        ...headers,
      },
      body,
    })
  )
const upload = async (
  fields: Record<string, string | File>,
  headers: Record<string, string> = {}
) => {
  const { type, body } = await encoded(fields)
  return send(type, body, headers)
}

// Where the browser is sent after the upload: the race, or the form with why not
const outcome = async (response: Response) => {
  expect(response.status).toBe(303)
  expect(await response.text()).toBe('')
  return response.headers.get('location')
}
const slugs = async () =>
  (await runtime.runPromise(Races.use((races) => races.list))).map((race) => race.slug)

describe('a race’s GPX upload', () => {
  it('adds the race from its name, date and GPX, then goes to its page', async () => {
    const content = gpxText(course.points)
    expect(
      await outcome(
        await upload({ name: '  Trail du Test ', date: '2027-09-25', start_time: '', gpx: gpx() })
      )
    ).toBe('/races/trail-du-test-2027')
    expect(await slugs()).toEqual(['trail-du-test-2027'])
    const directory = join(await runtime.runPromise(dataDir), 'races')
    expect(readFileSync(join(directory, 'trail-du-test-2027.gpx'), 'utf8')).toBe(content)
    expect(
      JSON.parse(readFileSync(join(directory, 'trail-du-test-2027.json'), 'utf8'))
    ).toMatchObject({ name: 'Trail du Test', date: '2027-09-25', elevation: { source: 'gpx' } })

    // With its start time; a file typed as XML whatever its name
    expect(
      await outcome(
        await upload({
          name: 'Montée du soir',
          date: '2027-06-01',
          start_time: '18:30',
          gpx: gpx(content, 'export', 'application/xml'),
        })
      )
    ).toBe('/races/montee-du-soir-2027')
    expect(
      JSON.parse(readFileSync(join(directory, 'montee-du-soir-2027.json'), 'utf8'))
    ).toMatchObject({ start_time: '18:30' })
  })

  it('refuses a name taken this year, and a file that is not a GPX', async () => {
    const taken = await outcome(
      await upload({ name: 'Trail du Test', date: '2027-10-02', gpx: gpx() })
    )
    expect(taken).toMatch(/^\/races\?error=exists&detail=/u)
    expect(decodeURIComponent(taken ?? '')).toMatch(/existe déjà/u)

    expect(
      await outcome(
        await upload({
          name: 'Photo',
          date: '2027-01-01',
          gpx: gpx('not a course', 'photo.jpg', 'image/jpeg'),
        })
      )
    ).toBe('/races?error=gpx')
    // Named .gpx, but not one: with what the reader said, 200 characters of it at most
    const unreadable = await outcome(
      await upload({ name: 'Faux', date: '2027-01-01', gpx: gpx('<html/>') })
    )
    expect(unreadable).toBe(
      `/races?error=gpx&detail=${encodeURIComponent("pas un fichier GPX (pas d'élément <gpx>)")}`
    )
    expect(await slugs()).toEqual(['montee-du-soir-2027', 'trail-du-test-2027'])
  })

  it('refuses a form without its name, its date or its file', async () => {
    const fields = { name: 'Sans rien', date: '2027-01-01', gpx: gpx() }
    for (const incomplete of [
      { ...fields, name: '' },
      { ...fields, name: '   ' },
      // No letter nor digit: no slug
      { ...fields, name: '---' },
      { ...fields, name: 'x'.repeat(121) },
      { ...fields, date: '25/09/2027' },
      { ...fields, start_time: '25h' },
      { date: fields.date, gpx: fields.gpx },
      { name: fields.name, gpx: fields.gpx },
      { name: fields.name, date: fields.date },
      // No file chosen: the browser sends an empty one; a file's name is not a file
      { ...fields, gpx: gpx('', '') },
      { ...fields, gpx: 'course.gpx' },
    ] satisfies ReadonlyArray<Record<string, string | File>>) {
      expect(await outcome(await upload(incomplete)), JSON.stringify(incomplete)).toBe(
        '/races?error=fields'
      )
    }
    // Not the page's form
    expect(
      await outcome(
        await send('application/x-www-form-urlencoded', 'name=Sans+rien&date=2027-01-01')
      )
    ).toBe('/races?error=fields')
    expect(await outcome(await send('multipart/form-data; boundary=x', 'cut short'))).toBe(
      '/races?error=fields'
    )
    expect(await slugs()).not.toContain('sans-rien-2027')
  })

  it('refuses past 20 MB, unread, or without a length', async () => {
    const { type, body } = await encoded({ name: 'Gros', date: '2027-01-01', gpx: gpx() })
    expect(
      await outcome(
        await send(type, body, { 'content-length': String(MAX_GPX_BYTES + 64 * 1024 + 1) })
      )
    ).toBe('/races?error=size')
    expect(await outcome(await send(type, body, { 'content-length': '' }))).toBe(
      '/races?error=size'
    )
    expect(await outcome(await send(type, body, { 'content-length': '0' }))).toBe(
      '/races?error=size'
    )
    // A GPX a little over the cap, in a form under its own
    const big = `${gpxText(course.points)}${' '.repeat(MAX_GPX_BYTES)}`
    expect(await outcome(await upload({ name: 'Gros', date: '2027-01-01', gpx: gpx(big) }))).toBe(
      '/races?error=size'
    )
    expect(await slugs()).not.toContain('gros-2027')
  })

  it('needs the session, from this site', async () => {
    const fields = { name: 'Sans session', date: '2027-01-01', gpx: gpx() }
    expect((await upload(fields, { cookie: '' })).status).toBe(401)
    expect((await upload(fields, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(await slugs()).not.toContain('sans-session-2027')
  })

  it('does not exist while the races are off', async () => {
    features = FEATURES.filter((feature) => feature !== 'races')
    try {
      const off = await upload({ name: 'Éteinte', date: '2027-01-01', gpx: gpx() })
      expect(off.status).toBe(404)
      expect(await off.text()).toBe('Not found\n')
    } finally {
      features = FEATURES
    }
    const directory = join(await runtime.runPromise(dataDir), 'races')
    expect(existsSync(join(directory, 'eteinte-2027.gpx'))).toBe(false)
  })
})
